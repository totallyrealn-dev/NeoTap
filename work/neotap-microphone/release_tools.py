"""Prepare authenticated, prebuilt NeoTap updates. No private keys enter app ZIPs."""
import argparse
import base64
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
import subprocess
from urllib.parse import urlparse
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parent
CONFIG = ROOT / "mac" / "UpdateConfiguration.json"
PRIVATE_KEY = ROOT / ".local-signing" / "NeoTapUpdates.pem"
BUNDLE_ID = "org.neotap.microphone"
SPARKLE = "http://www.andymatuschak.org/xml-namespaces/sparkle"
NODE_CRYPTO = r"""
const fs=require('node:fs'),crypto=require('node:crypto');
const r=JSON.parse(fs.readFileSync(0,'utf8'));
const publicRaw=key=>crypto.createPublicKey(key).export({type:'spki',format:'der'}).subarray(-32).toString('base64');
if(r.operation==='generate'){
  const pair=crypto.generateKeyPairSync('ed25519');
  const privateKey=pair.privateKey.export({type:'pkcs8',format:'pem'});
  process.stdout.write(JSON.stringify({privateKey,publicKey:publicRaw(privateKey)}));
} else if(r.operation==='public'){
  process.stdout.write(JSON.stringify({publicKey:publicRaw(r.privateKey)}));
} else if(r.operation==='sign'){
  const signature=crypto.sign(null,fs.readFileSync(r.archive),r.privateKey);
  process.stdout.write(JSON.stringify({signature:signature.toString('base64'),publicKey:publicRaw(r.privateKey)}));
} else if(r.operation==='verify'){
  const der=Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(r.publicKey,'base64')]);
  const publicKey=crypto.createPublicKey({key:der,type:'spki',format:'der'});
  process.stdout.write(JSON.stringify({valid:crypto.verify(null,fs.readFileSync(r.archive),publicKey,Buffer.from(r.signature,'base64'))}));
} else throw new Error('Unknown operation');
"""


def crypto_operation(request):
    # Private keys go through stdin, never command-line arguments or console logs.
    result = subprocess.run(["node", "-e", NODE_CRYPTO], input=json.dumps(request),
                            text=True, capture_output=True, check=True)
    return json.loads(result.stdout)


def valid_feed_url(value):
    if not isinstance(value, str):
        return False
    parsed = urlparse(value)
    return (parsed.scheme == "https" and bool(parsed.hostname) and
            parsed.username is None and parsed.password is None and not parsed.fragment)


def configure(repository=None, config_path=CONFIG, key_path=PRIVATE_KEY):
    config_path, key_path = Path(config_path), Path(key_path)
    config = json.loads(config_path.read_text()) if config_path.exists() else {"schema": 1, "feedURL": "", "publicEDKey": ""}
    if repository and not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError("Use a repository name in OWNER/REPOSITORY form.")
    if key_path.exists():
        key = key_path.read_text()
        public = crypto_operation({"operation": "public", "privateKey": key})["publicKey"]
    else:
        if config.get("publicEDKey"):
            raise ValueError("The existing public key has no matching private key. Restore it; do not silently rotate update keys.")
        generated = crypto_operation({"operation": "generate"})
        key_path.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(key_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, "w", newline="\n") as stream:
            stream.write(generated["privateKey"])
        public = generated["publicKey"]
    if config.get("publicEDKey") not in ("", None, public):
        raise ValueError("Signing key differs from the public key already pinned in this app.")
    config["publicEDKey"] = public
    if repository:
        config["feedURL"] = f"https://github.com/{repository}/releases/latest/download/appcast.xml"
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text(json.dumps(config, indent=2) + "\n", newline="\n")
    return config


def check_configuration(repository, tag=None, config_path=CONFIG, info_path=ROOT / "mac" / "Info.plist"):
    configuration = json.loads(Path(config_path).read_text())
    expected = f"https://github.com/{repository}/releases/latest/download/appcast.xml"
    if not valid_feed_url(configuration.get("feedURL")) or configuration["feedURL"] != expected:
        raise ValueError("Connect this repository's public release feed before building a release.")
    if len(base64.b64decode(configuration.get("publicEDKey", ""), validate=True)) != 32:
        raise ValueError("A pinned Ed25519 public key is required.")
    info = plistlib.loads(Path(info_path).read_bytes())
    if tag and tag != "v" + info["CFBundleShortVersionString"]:
        raise ValueError("The release tag must match the app version.")
    return info


def validate_app_archive(archive, configuration):
    with zipfile.ZipFile(archive) as package:
        for item in package.infolist():
            path = PurePosixPath(item.filename)
            if path.is_absolute() or ".." in path.parts or "\\" in item.filename:
                raise ValueError("Unsafe archive path.")
            if not path.parts or path.parts[0] not in ("NeoTap.app", "__MACOSX"):
                raise ValueError("An update archive must contain only the prebuilt NeoTap.app.")
            if path.name in ("Profile.json", "Preferences.plist") or path.suffix.lower() in (".pem", ".key"):
                raise ValueError("User settings and signing keys must not be shipped in app updates.")
        info = plistlib.loads(package.read("NeoTap.app/Contents/Info.plist"))
        if info.get("CFBundleIdentifier") != BUNDLE_ID:
            raise ValueError("This archive belongs to a different app.")
        if info.get("SUPublicEDKey") != configuration.get("publicEDKey"):
            raise ValueError("Update archive has a different trusted update key.")
        if info.get("SUFeedURL") != configuration.get("feedURL"):
            raise ValueError("Update archive has a different update feed.")
        if not re.fullmatch(r"[1-9][0-9]*", str(info.get("CFBundleVersion", ""))):
            raise ValueError("The app build must be a positive increasing integer.")
        header = package.read("NeoTap.app/Contents/MacOS/NeoTap")[:4]
        if header not in (b"\xcf\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xca\xfe\xba\xbe", b"\xbe\xba\xfe\xca"):
            raise ValueError("This is source code, not a prebuilt Mac executable.")
        return info


def create_appcast(archive, download_url, destination, config_path=CONFIG, key_path=PRIVATE_KEY):
    configuration = json.loads(Path(config_path).read_text())
    if not valid_feed_url(configuration.get("feedURL", "")) or not valid_feed_url(download_url):
        raise ValueError("Configure real HTTPS feed and archive download addresses first.")
    if len(base64.b64decode(configuration.get("publicEDKey", ""), validate=True)) != 32:
        raise ValueError("A pinned Ed25519 public key is required.")
    info = validate_app_archive(archive, configuration)
    destination = Path(destination)
    if destination.exists():
        previous = ET.parse(destination).find(f".//{{{SPARKLE}}}version")
        if previous is not None and int(previous.text) >= int(info["CFBundleVersion"]):
            raise ValueError("Refusing to publish a repeated or older build.")
    private = os.environ.get("NEOTAP_UPDATE_PRIVATE_KEY") or Path(key_path).read_text()
    signature = crypto_operation({"operation": "sign", "archive": str(Path(archive).resolve()), "privateKey": private})
    if signature["publicKey"] != configuration["publicEDKey"]:
        raise ValueError("The publisher signing key does not match this app.")
    ET.register_namespace("sparkle", SPARKLE)
    rss = ET.Element("rss", version="2.0")
    channel = ET.SubElement(rss, "channel")
    ET.SubElement(channel, "title").text = "NeoTap updates"
    ET.SubElement(channel, f"{{{SPARKLE}}}bundleIdentifier").text = BUNDLE_ID
    item = ET.SubElement(channel, "item")
    ET.SubElement(item, "title").text = "NeoTap " + info["CFBundleShortVersionString"]
    ET.SubElement(item, f"{{{SPARKLE}}}version").text = str(info["CFBundleVersion"])
    ET.SubElement(item, f"{{{SPARKLE}}}shortVersionString").text = info["CFBundleShortVersionString"]
    ET.SubElement(item, f"{{{SPARKLE}}}minimumSystemVersion").text = str(info.get("LSMinimumSystemVersion", "14.0"))
    ET.SubElement(item, "enclosure", {"url": download_url, "length": str(Path(archive).stat().st_size),
        "type": "application/octet-stream", f"{{{SPARKLE}}}edSignature": signature["signature"]})
    destination.parent.mkdir(parents=True, exist_ok=True)
    ET.ElementTree(rss).write(destination, encoding="utf-8", xml_declaration=True)
    return info


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    setup = commands.add_parser("configure")
    setup.add_argument("--repository")
    preflight = commands.add_parser("check")
    preflight.add_argument("--repository", required=True)
    preflight.add_argument("--tag")
    publish = commands.add_parser("appcast")
    publish.add_argument("--archive", required=True, type=Path)
    publish.add_argument("--download-url", required=True)
    publish.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.command == "configure":
        config = configure(args.repository)
        print(json.dumps({"feedConfigured": bool(config["feedURL"]), "signingKeyPrepared": True,
                          "privateKeyPackaged": False}))
    elif args.command == "check":
        info = check_configuration(args.repository, args.tag)
        print(json.dumps({"configurationReady": True, "version": info["CFBundleShortVersionString"]}))
    else:
        info = create_appcast(args.archive, args.download_url, args.output)
        print(json.dumps({"version": info["CFBundleShortVersionString"], "build": info["CFBundleVersion"],
                          "appcast": str(args.output), "signed": True}))
