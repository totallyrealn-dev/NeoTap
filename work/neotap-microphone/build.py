"""Assemble a dependency-free HTML file; never captures audio or changes settings."""
from pathlib import Path

source = Path(__file__).resolve().parent
version = '0.11.1'
output = source.parents[1] / 'outputs' / 'NeoTap' / 'NeoTap.html'
page = (source / 'index.template.html').read_text(encoding='utf-8')
actions = [('none', 'Do nothing'), ('desktopLeft', 'Previous desktop'),
           ('desktopRight', 'Next desktop'), ('missionControl', 'Mission Control'),
           ('playPause', 'Play / pause media'), ('volumeUp', 'Volume up'),
           ('volumeDown', 'Volume down'), ('mute', 'Mute / unmute'),
           ('chooseApp', 'Open an app…')]
page = page.replace('<!-- ACTION_OPTIONS -->', ''.join(
    f'<option value="{key}">{label}</option>' for key, label in actions))
for marker, name in [('CORE_CODE', 'core.js'), ('APP_CODE', 'app.js')]:
    js = (source / name).read_text(encoding='utf-8')
    assert '</script' not in js.lower()
    page = page.replace('/* ' + marker + ' */', js)
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(page, encoding='utf-8', newline='\n')
output.with_name('NeoTap-' + version + '.html').write_text(page, encoding='utf-8', newline='\n')
print(f'{output} ({len(page.encode("utf-8")):,} bytes)')
