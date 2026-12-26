NeoTap microphone experiment 0.11.1

This is a microphone-only calibration test for a Windows or Mac laptop.
It recognizes acoustic patterns, not physical touch coordinates.
This browser page provides feedback; it does not control other apps.
The separate NeoTap Mac package builds a native Mac app with shortcut actions.

TWO MODES
Corners is still the default. It uses your corner calibration and fresh test.
Anywhere uses the acoustic noise filter, then recognizes single, double, triple
and quadruple taps regardless of their location. It needs no corner calibration.
Switching modes pauses live feedback and preserves corner training within the
current page. A different HTML file or a newly opened tab starts a fresh browser
session; browser calibration is not automatically transferred between versions.
The native Mac app saves both mode settings and corner training locally.
The Mac app now requests opening at login and starts listening on launch.
Its Startup settings can turn either option off. These features belong to the
native Mac app, not the browser page.

TRY ANYWHERE
1. Choose Anywhere in Tap controls.
2. Start the microphone and let the three-second room measurement finish.
3. Click Start live feedback, wait one second, and tap gently anywhere.
4. Tap gently 1-4 times, with about 0.2-0.5 seconds between taps.
   One, two or three taps finish after a half-second pause. Four taps finish
   immediately. Each sequence produces only its final result.
5. Switch back to Corners whenever you want to resume corner training or testing.

START THIS VERSION
1. Stop the microphone in any old NeoTap tab and close that tab.
2. Open NeoTap-0.11.1.html in your normal desktop browser. On Windows, use your
   installed Chrome or Edge. On Mac, use a current browser that permits local
   microphone access.
3. Check that the heading begins "Version 0.11.1" and says Corners + Anywhere.
4. Click Start microphone and approve its normal microphone request yourself.
5. Stay quiet for the three-second room measurement. Leave your fan running at
   its normal level; the detector needs to learn the real background.

TEST ACTUAL NOISE REJECTION FIRST
Click Record for a corner, then leave the laptop alone for ten seconds.
Ordinary fan noise should leave that corner's saved counter at zero.
The sound-level bar can move; that is the filtered microphone level, not taps.
The noise-guard status reports what it rejected. If noise still produces a
saved example, use Undo last, click Copy results, and share the numeric diagnostics.
Those diagnostics contain filter decisions and noise levels, not audio.

CHECK SAVING BEFORE YOU TRAIN
- The sound-level bar moves with ALL microphone sound. It is not a tap counter.
- The room-measurement seconds advance automatically. They are not saved taps.
- Click Record once for a corner. Filtered impacts count automatically.
- Leave one second between taps. A 900 ms guard prevents rapid duplicate saves.
- Recording pauses at eight examples. Click Record for the next corner.
- Cancel pauses recording before eight. Undo last removes the latest example
  and pauses so you can correct an unwanted capture.
- There is no Keep/Discard dialog. Noise rejection happens before saving.

TRAIN AND TEST
1. Select a corner, click Record, wait one second, then gently tap near that
   corner of the actual display eight times, one second apart.
2. Repeat for each corner. The accepted examples are saved automatically.
3. Teach eight Other sounds: ordinary typing, brief speech, and desk noises.
4. Click Check my training, then Start fresh test. Follow the twenty prompts.
5. Click Copy results. On Windows use Ctrl+C/Ctrl+V; on Mac use Command+C/Command+V
   if the browser asks you to copy the selected text manually.

WHAT CHANGED IN 0.11.1
The native app package includes the updater library's license notices.

WHAT CHANGED IN 0.11.0
The Mac app now has an updater and backups of existing actions/settings before
updates. Its configured GitHub feed still needs the first published Mac release.
The browser experiment keeps the updater controls hidden and cannot update the
Mac app. Tap detection and the learned non-tap fixes below are retained.

WHAT CHANGED IN 0.10.0
Restored non-tap teaching in both modes and fixed Anywhere skipping saved
non-tap examples. Matching sounds are rejected before gesture counting, and a
known non-tap cancels an unfinished sequence. App actions, startup and Corners
remain available.

TEACH SOUNDS TO IGNORE
1. Start the microphone and finish the room measurement.
2. Under Teach sounds to ignore, select Fan / background and click Teach sounds.
   Leave the fan running normally. Click Done teaching when finished.
3. Select Keyboard / mouse. Click Teach sounds, then type, click, or tap keys.
   Leave one second between examples and click Done teaching when finished.
4. Select Mouth pops / speech and teach the sounds that accidentally trigger
   actions. Use Other noises for anything else. Do not tap the display during
   these steps: a learned display tap could then be rejected too.
5. Start live feedback. Try the same non-taps and then real display taps.
Each group holds 64 different examples, 256 overall. Similar examples are not
saved repeatedly, so a steady fan cannot consume the whole bank. Old Other
sounds from corner training are also used, including in Anywhere. The eight-
example corner training remains separate from these expanded non-tap groups.
Undo last ignored sound and Clear this group let you correct teaching without
erasing corner training. The browser holds these examples in this tab; the
native Mac app saves them with your other settings.
The match uses normalized frequency and decay patterns. An unseen or different
sound can still get through; teach that sound too. Sounds that are acoustically
indistinguishable to one microphone cannot reliably be separated.
The browser shows gesture feedback only; it does not control Windows or Mac apps.

AUTOMATIC CALIBRATION FROM 0.5
The Keep requirement is removed. Recording collects up to eight filtered
examples automatically, with a 900 ms guard between saved examples. It pauses
at eight rather than silently beginning the next corner. Undo last is available
for an unwanted capture. This is automatic calibration, not unfiltered counting.

NOISE FILTER FROM 0.4
The actual sound detector now tracks the noise floor continuously, rejects low
rumble, checks for a sharp onset and quick decay, and compares the sound pattern
with the learned room background. Corner training and live listening use this
filter. Explicit Other sounds training allows ordinary sounds so the classifier
can learn to reject them. Known keyboard/mouse activity is also suppressed.
The learned corner boundaries are now separate from the varied noise examples,
and impacts are aligned to their sample onset to reduce timing-related misses.
The acoustic filter is retained when automatically saving training examples.

LIMITS AND PRIVACY
These filters have been tested with synthesized signals, not recordings from
your particular laptop. Sharp unknown impacts can still resemble taps.
A fresh test can show that the corners
sound too similar or that ordinary sounds are mistaken for taps. In that case,
microphone-only corner detection is not reliable enough for that setup.
Changing the laptop, microphone, desk, display angle, or room requires retraining.
Tap gently near the bezel; hitting the display harder is not a solution.
No camera is requested. Audio is processed in short memory buffers and is not
saved or uploaded. Browser training is held in this tab's memory only.
The microphone stops when stopped, the page closes, or the tab becomes hidden.

VALIDATION STATUS
15 signal/classifier checks, 26 synthetic-noise checks, 15 browser-flow checks,
31 native-protocol checks, 14 gesture-timing checks and 19 learned-non-tap checks passed using software
fixtures. Those are not real microphone, rendering, or Mac action-delivery tests.
The noise comparison report is included. Real hardware reliability remains
unverified until you run the quiet-room/fan test and fresh-tap test.

SOURCE
work/neotap-microphone in the Codex workspace.
Rebuild the page: python work/neotap-microphone/build.py
Package the page: python work/neotap-microphone/package_browser.py
Noise regression: node work/neotap-microphone/test-noise.cjs
Learned non-tap regression: node work/neotap-microphone/test-non-taps.cjs

LICENSE
MIT. Copyright (c) 2026 NeoTap contributors.
Permission is granted to use, copy, modify, publish, distribute, sublicense, and
sell copies of this software with this notice. The software is provided AS IS,
without warranty of any kind; authors are not liable for claims or damages.
