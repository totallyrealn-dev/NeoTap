# NeoTap releases

The app updater downloads prebuilt Mac apps. It never invokes Xcode on the user's
Mac. The included GitHub Actions workflow compiles the ARM64 app, runs its native
self-test, signs the update archive, and publishes the appcast and app ZIP.

The configured release repository is totallyrealn-dev/NeoTap. The app uses
https://github.com/totallyrealn-dev/NeoTap/releases/latest/download/appcast.xml
and retains its existing verification key. Repository creation and the first
published Mac release must finish before this feed can serve updates.

## First release

1. Use the public totallyrealn-dev/NeoTap repository for NeoTap's releases.
2. On the development computer, in `work/neotap-microphone`, run
   `python release_tools.py configure --repository OWNER/REPOSITORY`.
   This keeps the existing signing key and sets the real HTTPS update feed.
3. Create the source export with `python package_release_source.py`, then put
   the exported contents in that repository. Its root contains `.github` and
   `work`; keep this layout.
   Alternatively, upload NeoTap-Release-Source.zip at the root and create the
   included .github/workflows/neotap-mac.yml through GitHub's file editor. Its
   first run expands and commits the public source, then removes the bootstrap
   ZIP. The workflow file is not changed by that automated commit.
4. In the repository's Actions secrets, add `NEOTAP_UPDATE_PRIVATE_KEY` using
   the contents of `.local-signing/NeoTapUpdates.pem` from the development
   computer. Keep this same key for subsequent releases. It is deliberately
   excluded from the source export, app and builder ZIPs.
5. Run **Build NeoTap Mac** with **Publish** enabled, or push a tag matching the
   app version (for example `v0.11.1`). A normal manual build leaves Publish off.
6. Download `NeoTap-0.11.1.app.zip`, quit the existing NeoTap, unzip and replace
   `~/Applications/NeoTap.app`, then open it. Keep its exact name and location.
   The new Updates panel must show the configured feed as connected.

The app and workflow retain `org.neotap.microphone` as the bundle identifier.
Settings stay in `~/Library/Application Support/NeoTap/Profile.json`; preferences
stay in `org.neotap.microphone`. Updates create backups under the same support
directory's `UpdateBackups`. Permissions might need approval again because the
current build uses local ad hoc code signing.

## Subsequent releases

Keep the feed URL, verification key and bundle identifier unchanged. Increase
`CFBundleVersion` in `mac/Info.plist` and bump the displayed version and release
notes. Commit the changes, then push the matching version tag. The workflow builds
on a Mac runner and publishes both assets. It refuses an older/repeated appcast
build. Users receive the compiled app; they do not rebuild it.

## Signing and platform checks

Sparkle 2.11.1 is downloaded from its official release and checked against the
pinned SHA-256 in `mac/Sparkle.lock.json`. Its framework signature is verified.
`ditto` preserves the framework's symlinks and executable permissions.

Update archives use standard Ed25519 signatures, generated through Node's built-in
crypto API and verified by Sparkle using the public key pinned in the installed
app. Private keys are passed through stdin/environment, never command arguments.

The current Windows development session cannot compile or run macOS code. The
workflow's Mac compilation and `--self-test` must succeed before a release is
published. An actual upgrade, microphone permissions and action delivery still
need checking on a Mac. Developer ID signing/notarization is not configured.

References: [Sparkle documentation](https://sparkle-project.org/documentation/)
and [GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
