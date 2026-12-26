"""Package a local macOS builder. Does not pretend to compile on Windows."""
from pathlib import Path
import json
import plistlib
import zipfile

source = Path(__file__).resolve().parent
project = source.parents[1]
out = project / 'outputs' / 'NeoTap-Mac'
out.mkdir(parents=True, exist_ok=True)
html = (project / 'outputs' / 'NeoTap' / 'NeoTap.html').read_text(encoding='utf-8')
assert 'window.NeoTapNativeReceive' in html
assert '/* APP_CODE */' not in html
files = {name: source / 'mac' / name for name in [
    'main.swift', 'StartupPolicy.swift', 'ApplicationActions.swift', 'UpdateSupport.swift',
    'NeoTapUpdater.swift', 'native-engine.js', 'Info.plist', 'UpdateConfiguration.json',
    'Sparkle.lock.json', 'Sparkle-LICENSE.txt', 'Fetch Sparkle.command', 'Build NeoTap.command', 'README.txt']}
files['core.js'] = source / 'core.js'
for name, path in files.items():
    (out / name).write_text(path.read_text(encoding='utf-8'), encoding='utf-8', newline='\n')
(out / 'AppIcon.icns').write_bytes((source / 'mac' / 'AppIcon.icns').read_bytes())
(out / 'NeoTap.html').write_text(html, encoding='utf-8', newline='\n')
info = plistlib.loads((out / 'Info.plist').read_bytes())
assert info['CFBundleExecutable'] == 'NeoTap'
assert info['LSUIElement'] is True
assert info['NSMicrophoneUsageDescription']
status = {'version': '0.11.1', 'packageType': 'macOS native source and local builder',
          'signalProcessingChecksPassed': 15, 'browserFlowChecksPassed': 15, 'nativeProtocolChecksPassed': 31,
          'gestureTimingChecksPassed':14,'controlModes':['corners','anywhere'],
          'anywhereGestures':['single','double','triple','quadruple'],
          'syntheticNoiseChecksPassed': 26,
          'learnedNonTapChecksPassed': 19, 'savedNonTapsAppliedInBothModes': True,
          'maxIgnoredExamplesPerGroup':64,'maxIgnoredExamplesTotal':256,
          'duplicateIgnoredExamplesNotSaved':True,
          'nativeBinaryCompiled': False, 'nativeMacSmokeTestRun': False,
          'loginRegistrationImplemented': 'SMAppService.mainApp; first installed launch only by default',
          'automaticListeningDefault': True, 'actualMacLoginLaunchTested': False,
          'nativeStartupOrderingSelfTestsRun': False,
          'chooseApplicationsImplemented': True, 'actualMacApplicationPickerTested': False,
          'applicationActions': 'native .app picker; saved bundle IDs; NSWorkspace app launch',
          'actualNeoMicrophoneTested': False, 'actualMacActionsTested': False,
          'cameraCaptureRequested': False,
          'settingsWebViewMediaCapture': 'denied; microphone uses native AVAudioEngine',
          'counterRequiresManualConfirmation': False, 'trainingAutoSaveEnabled': True,
          'cornerRecordingStopsAtEightExamples': True, 'detectedImpactCooldownMs':900,
          'backgroundAudioImplementation': 'AVAudioEngine + serial JavaScriptCore classifier',
          'buildRequires': 'Xcode or Apple Command Line Tools on the Mac'}
configuration = json.loads((source / 'mac' / 'UpdateConfiguration.json').read_text())
status.update({'updater': 'Sparkle 2.11.1; authenticated prebuilt app downloads',
               'updateFeedConfigured': bool(configuration.get('feedURL')),
               'settingsBackupBeforeUpdates': True, 'actualMacUpdateInstallTested': False,
               'updateUIProtocolChecksPassed': 10, 'releasePublisherChecksPassed': 12,
               'privateSigningKeyPackaged': False})
(out / 'validation.json').write_text(json.dumps(status, indent=2) + '\n', encoding='utf-8', newline='\n')
(out / 'noise-validation.json').write_bytes((project / 'outputs' / 'NeoTap' / 'noise-validation-0.11.1.json').read_bytes())
with zipfile.ZipFile(out / 'NeoTap-Mac.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    payload_names = sorted([*files, 'AppIcon.icns', 'NeoTap.html', 'validation.json','noise-validation.json'])
    for name in payload_names:
        file = out / name
        entry = zipfile.ZipInfo('NeoTap-Mac/' + file.name)
        entry.create_system = 3
        entry.external_attr = ((0o100755 if file.suffix == '.command' else 0o100644) << 16)
        entry.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(entry, file.read_bytes())
with zipfile.ZipFile(out / 'NeoTap-Mac.zip') as archive:
    assert archive.testzip() is None
(out / ('NeoTap-Mac-' + status['version'] + '.zip')).write_bytes((out / 'NeoTap-Mac.zip').read_bytes())
print(json.dumps({'zip': str((out / 'NeoTap-Mac.zip').resolve()), 'zipBytes': (out / 'NeoTap-Mac.zip').stat().st_size,
                  'nativeBinaryCompiled': False}, indent=2))
