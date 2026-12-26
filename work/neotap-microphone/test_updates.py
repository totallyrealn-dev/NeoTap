"""Release format, key continuity and settings exclusion; no real Mac install."""
import json
import os
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET
import zipfile
import release_tools as release


class UpdateReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="neotap-release-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.config = self.root / "UpdateConfiguration.json"
        self.key = self.root / "private" / "updates.pem"
        with patch.dict(os.environ, {}, clear=False):
            self.configuration = release.configure("example/neotap", self.config, self.key)
        self.archive = self.root / "NeoTap.app.zip"
        self.output = self.root / "appcast.xml"
        self.info = {"CFBundleIdentifier": release.BUNDLE_ID, "CFBundleVersion": "11",
                     "CFBundleShortVersionString": "0.11.0", "LSMinimumSystemVersion": "14.0",
                     "SUFeedURL": self.configuration["feedURL"],
                     "SUPublicEDKey": self.configuration["publicEDKey"]}
        self.write_archive()

    def write_archive(self, changes=None, header=b"\xcf\xfa\xed\xfe", extra=None):
        info = {**self.info, **(changes or {})}
        with zipfile.ZipFile(self.archive, "w") as package:
            package.writestr("NeoTap.app/Contents/Info.plist", plistlib.dumps(info))
            package.writestr("NeoTap.app/Contents/MacOS/NeoTap", header + b"test fixture, not a runnable app")
            for name, data in (extra or {}).items():
                package.writestr(name, data)

    def publish(self):
        with patch.dict(os.environ, {"NEOTAP_UPDATE_PRIVATE_KEY": ""}):
            return release.create_appcast(self.archive, "https://example.org/NeoTap.app.zip",
                                          self.output, self.config, self.key)

    def test_existing_key_and_settings_are_not_replaced_by_configuration(self):
        original = self.key.read_bytes()
        repeated = release.configure("example/neotap", self.config, self.key)
        self.assertEqual(self.key.read_bytes(), original)
        self.assertEqual(repeated, self.configuration)
        self.assertNotIn("privateKey", self.config.read_text())

    def test_missing_private_key_does_not_rotate_the_pinned_identity(self):
        self.key.unlink()
        with self.assertRaisesRegex(ValueError, "Restore"):
            release.configure("example/neotap", self.config, self.key)

    def test_different_private_key_cannot_replace_the_existing_key(self):
        self.key.write_text(release.crypto_operation({"operation": "generate"})["privateKey"])
        with self.assertRaisesRegex(ValueError, "differs"):
            release.configure("example/neotap", self.config, self.key)

    def test_bad_repository_is_rejected(self):
        for name in ["../outside/path", "not-a-repository", "a/b?token=1", "a/b\nx"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                release.configure(name, self.config, self.key)

    def test_only_real_https_urls_are_accepted(self):
        self.assertTrue(release.valid_feed_url("https://example.org/appcast.xml"))
        for url in ["", None, "http://example.org/a", "file:///tmp/a", "https:///missing",
                    "https://user:pass@example.org/a", "https://example.org/a#fragment"]:
            with self.subTest(url=url):
                self.assertFalse(release.valid_feed_url(url))

    def test_appcast_signature_roundtrips_using_the_pinned_public_key(self):
        self.publish()
        item = ET.parse(self.output).find(".//enclosure")
        signature = item.attrib[f"{{{release.SPARKLE}}}edSignature"]
        request = {"operation": "verify", "archive": str(self.archive),
                   "publicKey": self.configuration["publicEDKey"], "signature": signature}
        self.assertTrue(release.crypto_operation(request)["valid"])
        self.assertEqual(int(item.attrib["length"]), self.archive.stat().st_size)
        self.assertNotIn(self.key.read_text(), self.output.read_text())
        self.write_archive({"CFBundleVersion": "12"})
        self.assertFalse(release.crypto_operation(request)["valid"])

    def test_publishing_with_a_different_key_is_refused(self):
        self.key.write_text(release.crypto_operation({"operation": "generate"})["privateKey"])
        with self.assertRaisesRegex(ValueError, "does not match"):
            self.publish()
        self.assertFalse(self.output.exists())

    def test_older_or_repeated_builds_cannot_replace_the_feed(self):
        self.publish()
        for build in ["11", "10"]:
            self.write_archive({"CFBundleVersion": build})
            with self.subTest(build=build), self.assertRaisesRegex(ValueError, "older"):
                self.publish()
        self.write_archive({"CFBundleVersion": "12"})
        self.assertEqual(self.publish()["CFBundleVersion"], "12")

    def test_source_code_cannot_be_published_as_a_prebuilt_app(self):
        self.write_archive(header=b"// swift source")
        with self.assertRaisesRegex(ValueError, "not a prebuilt"):
            self.publish()

    def test_a_different_app_key_feed_or_invalid_build_is_refused(self):
        for changes in [{"CFBundleIdentifier": "different.app"},
                        {"SUPublicEDKey": "wrong"}, {"SUFeedURL": "https://other.example/a"},
                        {"CFBundleVersion": "0"}, {"CFBundleVersion": "11.0"}]:
            self.write_archive(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.publish()

    def test_updates_exclude_personal_settings_secrets_and_unsafe_paths(self):
        for path in ["NeoTap.app/Contents/Resources/Profile.json",
                     "NeoTap.app/Contents/Resources/Preferences.plist",
                     "NeoTap.app/Contents/Resources/private.pem", "../Profile.json",
                     "NeoTap.app/../Profile.json", "NeoTap.app\\Contents\\Profile.json",
                     "Other.app/Contents/Info.plist"]:
            self.write_archive(extra={path: b"should not be included"})
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.publish()

    def test_ci_requires_the_right_repository_and_version_tag(self):
        info_path = self.root / "Info.plist"
        info_path.write_bytes(plistlib.dumps(self.info))
        self.assertEqual(release.check_configuration("example/neotap", "v0.11.0",
                         self.config, info_path)["CFBundleVersion"], "11")
        for repository, tag in [("different/repo", "v0.11.0"), ("example/neotap", "v0.10.0")]:
            with self.subTest(repository=repository, tag=tag), self.assertRaises(ValueError):
                release.check_configuration(repository, tag, self.config, info_path)


if __name__ == "__main__":
    unittest.main()
