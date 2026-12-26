# NeoTap

A microphone-based Mac menu bar app for gentle tap shortcuts. Choose screen
corners or single, double, triple and quadruple taps anywhere. Assign each action
to an app, desktop shortcut or media control.

Teach NeoTap fan noise, keyboard sounds and mouth sounds to ignore. Audio is
processed locally. Saved profiles contain numeric measurements and settings.
Microphone-only recognition is experimental; unfamiliar sounds can resemble taps.

## Installation and updates

The first updater-enabled release is 0.11.0. Download the prebuilt app from this
repository's Releases once its Mac build succeeds and the release is published.
Quit your existing NeoTap and replace ~/Applications/NeoTap.app with the new app.
After that, NeoTap can download prebuilt releases through automatic updates or
the menu bar's **Check for Updates…** command. Xcode is not needed for those updates.

Your chosen apps, actions, corner training, learned ignored sounds and startup
preferences stay in their existing files. NeoTap makes a backup before updates.
Settings live in ~/Library/Application Support/NeoTap/Profile.json; the app keeps
the org.neotap.microphone bundle identifier and preference domain.

The app runs on Apple Silicon with macOS 14 or newer. Current builds use ad hoc
code signing; macOS permissions may need approval after replacing the app.

## Development

Source and tests are in work/neotap-microphone. See
[publishing instructions](work/neotap-microphone/PUBLISHING.md) for the release
workflow. The private update-signing key is excluded from this repository.

The GitHub workflow builds and checks the ARM64 app on a Mac runner, then signs
and publishes its appcast and prebuilt ZIP. Software checks cover detection,
gestures, saved profiles, updater controls and update signing. A real microphone
and an actual upgrade still require testing on a Mac.

Independent project; not an official LidTap release.
