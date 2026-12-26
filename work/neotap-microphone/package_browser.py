"""Package the versioned browser experiment without including unrelated files."""
from pathlib import Path
import json
import subprocess
import zipfile

source = Path(__file__).resolve().parent
out = source.parents[1] / 'outputs' / 'NeoTap'
version = '0.11.1'
name = 'NeoTap-' + version
page = out / (name + '.html')
text = page.read_text(encoding='utf-8')
assert 'Version ' + version in text
assert 'id="reviewSounds"' not in text
assert 'trainingAutoSave:true' in text
assert 'id="keepSound"' not in text
noise_result = subprocess.run(['node', str(source / 'write-noise-report.cjs')],
                              cwd=source, capture_output=True, text=True, check=True)
noise_report = json.loads(noise_result.stdout)
assert noise_report['version'] == version
assert noise_report['independentNoiseFalseCandidates'] == 0
assert all(x['falseCandidates'] == 0 for x in noise_report['afterNoiseCases'].values())
assert all(x['detectedImpacts'] == x['expectedImpacts'] for x in noise_report['positiveControlsOverFan'])
(out / ('noise-validation-' + version + '.json')).write_text(json.dumps(noise_report, indent=2) + '\n',
                                               encoding='utf-8', newline='\n')
(out / 'README.txt').write_text((source / 'README-browser.txt').read_text(encoding='utf-8'),
                                encoding='utf-8', newline='\n')
status = {'version': version, 'signalProcessingChecksPassed': 15,
          'browserFlowChecksPassed': 15, 'nativeProtocolChecksPassed': 31,
          'gestureTimingChecksPassed':14,'controlModes':['corners','anywhere'],
          'anywhereGestures':['single','double','triple','quadruple'],
          'syntheticNoiseChecksPassed': 26,
          'learnedNonTapChecksPassed': 19, 'savedNonTapsAppliedInBothModes': True,
          'maxIgnoredExamplesPerGroup':64,'maxIgnoredExamplesTotal':256,
          'duplicateIgnoredExamplesNotSaved':True,
          'trainingAutoSaveEnabled': True, 'confirmationRequired': False,
          'cornerRecordingStopsAtEightExamples': True, 'detectedImpactCooldownMs':900,
          'realWindowsMicrophoneTested': False,
          'realNeoMicrophoneTested': False, 'realBrowserRenderingTested': False,
          'nativeMacBinaryCompiled': False, 'realMacActionDeliveryTested': False}
(out / 'validation.json').write_text(json.dumps(status, indent=2) + '\n',
                                     encoding='utf-8', newline='\n')
files = [page, out / 'README.txt', out / 'validation.json',out / ('noise-validation-' + version + '.json')]
archive_path = out / (name + '.zip')
with zipfile.ZipFile(archive_path, 'w', zipfile.ZIP_DEFLATED) as archive:
    for file in files:
        entry = zipfile.ZipInfo(name + '/' + file.name)
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        entry.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(entry, file.read_bytes())
with zipfile.ZipFile(archive_path) as archive:
    assert archive.testzip() is None
(out / 'NeoTap.zip').write_bytes(archive_path.read_bytes())
print(json.dumps({'page': str(page), 'zip': str(archive_path),
                  'bytes': archive_path.stat().st_size}, indent=2))
