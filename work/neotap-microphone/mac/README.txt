NeoTap Mac app 0.11.0 — microphone-only, experimental

This package BUILDS the native Mac app on your Neo. It is not a precompiled app.
This Codex session is on Windows and cannot run the macOS compiler or your Mac.
Xcode or Apple's Xcode Command Line Tools must finish installing first.
No Homebrew, Python, npm, motion sensor, or extra hardware is required on the Mac.
No paid Apple developer account is needed for this local build.
An internet connection is needed on the first build to download the verified
Sparkle framework (about 16 MB). Later builds reuse the checked local cache.

AUTOMATIC UPDATES
This version adds Sparkle update checks, prebuilt app downloads and an Updates
panel. Updates replace only NeoTap.app. Chosen apps, tap actions, training,
ignored sounds and startup preferences remain in their current locations.
Before an update, NeoTap saves Profile.json and Preferences.plist in
~/Library/Application Support/NeoTap/UpdateBackups/. Open this folder with the
Open update backups button under Updates.

The configured release repository is totallyrealn-dev/NeoTap. Its first
Mac release must be published before the feed can serve updates. The app
reports a failed check if the feed is unavailable; it does not claim you are
up to date without checking the real feed.
The release pipeline builds new apps on a Mac runner. Once published, future
updates do not require rebuilding on your Neo. The current older app needs
one initial installation of the updater-enabled app.
Automatic updates can be turned off under Updates. The menu bar also has
Check for Updates. macOS may ask for microphone or Accessibility approval again
after replacing an ad hoc signed app.

BUILD AND OPEN
1. Unzip NeoTap-Mac.zip on the Neo.
2. Open Xcode once and finish any first-launch setup it requests.
3. Double-click Build NeoTap.command inside the unzipped folder.
   If Finder does not run the script, open Terminal, type "bash " (with a space),
   drag Build NeoTap.command into Terminal, then press Return.
4. The script compiles the ARM64 app, verifies its local signature, runs its
   native resource smoke check, installs it to ~/Applications/NeoTap.app,
   then opens it. It does not change Gatekeeper or privacy settings.
   This release requests Open at login on the first installed launch and starts
   listening automatically. Approve its normal microphone request yourself.
   If macOS requires Login Items approval, use the button under Startup.
5. If the build fails, copy the error into this chat. No app is installed unless
   compilation and the native smoke check pass.

WHAT THE APP DOES
- Runs as a Mac menu bar app with a hand icon.
- Analyzes the microphone in a native background engine, even when its settings
  window is closed. A web browser tab is not required.
- Saves confirmed training and action mappings locally.
- Maps recognized corners to Previous desktop, Next desktop, Mission Control,
  Play/Pause media, Volume up/down, or Mute/unmute.
- Sends actual macOS shortcut/media-key events after Accessibility is granted.
- Has a Test selected action button that does not require microphone training.
- Mac actions are off by default; your saved choice is restored on later starts.
- Requests Open at login once through macOS Login Items. If macOS requires
  approval, the Startup panel says so and opens the normal Login Items settings.
  A later decision to disable the app there is not silently reversed.
- Starts the microphone automatically on launch, measures the room for three
  seconds, and enters live listening with saved corner training or Anywhere.
  An untrained Corners profile measures the room and waits for training.
- After the first setup, launches quietly with its hand icon in the menu bar.
  Click that icon and Open NeoTap to see settings.
- Two matching taps about 0.3–1.5 seconds apart are required by default.
  This setting belongs to Corners mode. Anywhere has separate single, double,
  triple and quadruple actions, with 0.2–0.5 seconds between taps.
- No camera access is requested. The settings page cannot open a camera.
- Pauses microphone capture when the Mac sleeps, locks, or its audio input
  changes. Quit releases the microphone.

SETUP
Choose Corners or Anywhere in Tap controls. Corners is still the default.
Anywhere needs only the room measurement, then Start live feedback. Tap gently
1–4 times, with 0.2–0.5 seconds between taps. One, two or three taps finish after
a half-second pause; four finish immediately. Only the final gesture fires.
The default actions are single: Play/Pause, double: Mission Control, triple:
Volume down, quadruple: Volume up. Each can be changed or set to Do nothing.
Mac actions remain off until you enable them. Keyboard/media controls need
Accessibility; opening a chosen app uses normal macOS application launching.
Switching modes pauses live recognition and preserves the corner samples/model.
Each mode has its own action mappings, saved in the same local profile.

TEACH WHAT IS NOT A TAP
The new Teach sounds to ignore panel stays visible in both modes. The previous
Anywhere path ignored the saved negative examples; this release fixes that
regression. Non-tap matches are now rejected before gesture counting. A known
non-tap also clears an unfinished tap sequence.
1. Start the microphone and finish its three-second room measurement.
2. Select Fan / background, click Teach sounds and let it hear the fan.
3. Click Done teaching. Select Keyboard / mouse, then teach typing and clicks.
4. Use Mouth pops / speech for pops or talking that trigger actions. Use Other
   noises for any other recurring sound. Leave one second between examples.
5. Click Done teaching and start live feedback to test the learned rejections.
Do not tap the display while teaching non-taps. Use Undo last ignored sound or
Clear this group if you teach the wrong sound.
There are 64 different-example slots per group, 256 overall. Similar examples
do not advance the saved counter repeatedly. A steady fan can be sampled even
when it was already running during room measurement, without filling every
group. Saved Other sounds from the old corner training also remain active.
This expanded bank is independent of the eight-example corner-calibration
steps. Training corner positions is not needed for the Anywhere noise bank.
Non-tap examples and the selected group are saved in your existing profile,
alongside corner calibration, chosen apps and gesture actions.
Matching uses normalized spectrum and decay; loudness changes alone do not
make a known sound a new tap. New noises may still need examples. A single mic
cannot guarantee separation of acoustically indistinguishable sounds.

OPEN APPS WITH TAPS
1. In any corner or Anywhere gesture action menu, choose Open an app….
2. Pick an installed .app in the normal Mac file picker. Listening pauses while
   the picker is open; cancelling keeps the previous action.
3. The selected app is assigned to that corner/gesture and appears as Open
   [app name] in every action menu. You can choose different apps for each tap.
4. Use Test selected action to open it immediately, or enable Mac actions and
   start listening again. A running app is brought forward without requesting
   an extra instance.
Selections are saved by bundle identifier and resolved through macOS on use.
Up to 32 selected apps are saved. Choosing the same app again refreshes its name.
If an app is removed or cannot be found, NeoTap shows an error and lets you
choose another installed app. No shell command, app arguments, or web URL is
used for app launching. Only apps selected through the native picker are added.

STARTUP CONTROLS
Both requested defaults are on in this release. Open NeoTap at login uses
SMAppService.mainApp, not a custom background daemon or hidden launch script.
The app must stay at ~/Applications/NeoTap.app after the builder installs it.
In Startup, or the hand-icon menu, you can independently turn off:
- Open NeoTap when I log in.
- Start listening automatically when NeoTap opens.
Changing automatic listening affects future launches. Pause microphone stops
capture now; Quit stops the app for this session. Login launching remains
enabled until you turn it off. Closing the settings window keeps live listening.
Sleep, screen locking, input-device changes, or audio errors still pause capture.
These events do not automatically restart the microphone.
Microphone and Accessibility permissions still use normal macOS prompts.
Automatic startup does not enable Mac actions if your saved setting is off.

CORNER SETUP
1. Click Start microphone and approve NeoTap's microphone request yourself.
2. Stay quiet for the room measurement. The moving level bar shows ALL sound;
   it is not a tap count.
   Leave the fan running normally. The noise floor and room sound pattern
   continue adapting after the initial measurement. Before teaching taps,
   click Record and wait ten seconds without tapping: fan noise should leave
   the counter at zero. Check the noise-guard status for rejected sounds.
3. Click Record once for a corner, then make eight gentle taps about one second
   apart. Filtered impacts save automatically; there is no Keep step. Recording
   pauses at eight, then you click Record for the next corner. During Other
   sounds, make ordinary sounds instead of display taps. Undo last removes an
   unwanted capture and pauses recording. Cancel pauses a recording early.
4. Check training and test fresh sounds. A fresh-test score still matters:
   creating a native app cannot make acoustically identical corners distinct.
5. Click Allow Mac control, then enable NeoTap in macOS System Settings →
   Privacy & Security → Accessibility. The app cannot grant itself permission.
6. Test a chosen Mac action with its Test button.
7. Enable Mac actions, then Start live feedback. The menu bar Start listening
   command also resumes live recognition when a trained model is available.
8. Closing the settings window leaves the menu bar app running. Live listening
   continues; training pauses when its window closes. To stop all listening,
   select Pause microphone or Quit NeoTap from the hand icon.

LIMITS AND PRIVACY
Sound-based corner recognition is experimental. Speech, desk noises, and other
impacts can resemble taps. Adaptive noise floors, rumble rejection, onset/decay
filtering, learned room-spectrum rejection, trained Other sounds,
the automatic-calibration cooldown, and optional live double taps reduce false detections;
they cannot guarantee that every recognized sound was a physical screen tap.
Recent keyboard/mouse activity is checked using idle times only; key contents
are not collected. The same acoustic filter is used for corner training and
live listening. Explicit Other sounds training intentionally accepts negatives.
Desktop switching uses standard Control+arrow shortcuts. Change those system
shortcuts back if you previously customized them, or choose a different action.
You need at least two desktop Spaces to switch between desktops. Mission Control
is a useful first action to test because it also works with one desktop.
Volume/media events depend on the current output device and media app.
The app can report that it sent an event, not prove how another app handled it.
Only short audio buffers are processed in memory; no audio file is saved or
uploaded. Numeric training measurements and settings are saved in
~/Library/Application Support/NeoTap/Profile.json. Startup preferences are kept
in this app's macOS preferences. Open at login uses the system's Login Items
registration; no daemon is installed and other apps are not modified.
Tap gently near the bezel. Lower the threshold rather than tapping harder.
To uninstall, turn off Open at login, quit NeoTap, and move
~/Applications/NeoTap.app to Trash. The saved
training folder can be removed separately if you want to erase your calibration.

BUILD STATUS
142 Windows-side checks cover update UI/settings continuity, signed release
publishing, synthesized noise/impacts, learned noise matches,
duplicate examples, per-group capacity, classifier behavior,
permission-flow mocks, native-bridge protocol, and action gating. The noise
comparison report is included. Real recordings were not tested. This package has
not yet been compiled or exercised on the Neo. The builder's --self-test checks
resource loading, startup readiness/cancellation, application-action validation, profile validation, and the
synthetic audio bridge. It does not register a login item or use the microphone.
Actual macOS login launching and the new native startup policy self-tests have
not run in this Windows session. The self-tests run during the Mac build before
installation. Real login, tap, permission, and action-delivery tests need the Neo.
The new app picker and NSWorkspace app-opening code have not run on the Neo yet.
The learned rejection tests include independently generated keyboard bursts,
varied mouth-pop bursts, genuine-impact controls, repeated-fan teaching and
legacy-profile restoration. They are synthesized signals, not recordings from
your Neo. The new Swift non-tap profile and update backup self-tests run during
the Mac build. No end-to-end Mac update installation was tested in this session.

LICENSE
MIT. Copyright (c) 2026 NeoTap contributors.
Permission is granted to use, copy, modify, publish, distribute, sublicense, and
sell copies of this software with this notice. The software is provided AS IS,
without warranty of any kind; authors are not liable for claims or damages.

References:
https://developer.apple.com/documentation/avfoundation/avaudioengine
https://developer.apple.com/documentation/javascriptcore/jscontext
https://developer.apple.com/documentation/servicemanagement/smappservice/mainapp
https://developer.apple.com/documentation/servicemanagement/smappservice/register()
https://developer.apple.com/documentation/appkit/nsworkspace/openapplication(at:configuration:completionhandler:)
https://developer.apple.com/documentation/coregraphics/cgevent
https://sparkle-project.org/documentation/
