"""Export only NeoTap's publishable source; never export the signing key."""
from pathlib import Path
import json
import zipfile

source = Path(__file__).resolve().parent
project = source.parents[1]
out = project / "outputs" / "NeoTap-Release-Source"
out.mkdir(parents=True, exist_ok=True)
files = {}
for pattern in ("*.py", "*.js", "*.cjs"):
    for path in source.glob(pattern):
        files["work/neotap-microphone/" + path.name] = path
for name in ("index.template.html", ".gitignore", "README-browser.txt", "README-project.md", "PUBLISHING.md", "RELEASE_NOTES.md", "LICENSE"):
    files["work/neotap-microphone/" + name] = source / name
for path in (source / "mac").iterdir():
    if path.is_file() and (path.suffix in (".swift", ".js", ".plist", ".json", ".command", ".icns") or path.name in ("README.txt", "Sparkle-LICENSE.txt")):
        files["work/neotap-microphone/mac/" + path.name] = path
files[".github/workflows/neotap-mac.yml"] = project / ".github/workflows/neotap-mac.yml"
files["outputs/NeoTap/NeoTap-0.3.0.html"] = project / "outputs/NeoTap/NeoTap-0.3.0.html"
files["README.md"] = source / "README-project.md"
files["LICENSE"] = source / "LICENSE"
destination = out / "NeoTap-Release-Source.zip"
with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
    for name, path in sorted(files.items()):
        assert ".local-signing" not in name and path.suffix.lower() not in (".pem", ".key")
        entry = zipfile.ZipInfo(name)
        entry.create_system = 3
        entry.external_attr = (0o100755 if path.suffix == ".command" else 0o100644) << 16
        entry.compress_type = zipfile.ZIP_DEFLATED
        data = path.read_bytes()
        if path.suffix != ".icns":
            data = data.replace(b"\r\n", b"\n")
        archive.writestr(entry, data)
with zipfile.ZipFile(destination) as archive:
    assert archive.testzip() is None
    assert all(".local-signing" not in name for name in archive.namelist())
print(json.dumps({"sourceArchive": str(destination), "files": len(files), "privateKeyIncluded": False}))
