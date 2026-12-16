#!/usr/bin/env python3
"""Inline the app's line icons into index.html as one SVG sprite.

Icons come from Lucide (https://lucide.dev, ISC licence; see js/vendor/LICENSES.txt).
Get them with `npm pack lucide-static` and point this script at the package's icons folder:

    python3 tools/build_icons.py path/to/lucide-static/package/icons

The sprite goes between the <!-- icons --> markers in index.html, so icons are there on first
paint. Use one in HTML as <svg class="i"><use href="#i-play"/></svg>, or icon('play') in JS.
"""
import re
import sys
from pathlib import Path

# app name -> Lucide name
ICONS = {
    'menu': 'menu', 'back': 'skip-back', 'play': 'play', 'pause': 'pause', 'loop': 'repeat',
    'metronome': 'metronome', 'cut': 'scissors', 'undo': 'undo-2', 'redo': 'redo-2',
    'export': 'download', 'down': 'chevron-down', 'help': 'circle-help', 'edit': 'square-pen',
    'sound': 'sliders-horizontal', 'mix': 'sliders-vertical', 'keys': 'keyboard-music',
    'piano': 'piano', 'drum': 'drum', 'mic': 'mic', 'sing': 'mic-vocal', 'plus': 'plus',
    'minus': 'minus', 'close': 'x', 'trash': 'trash-2', 'copy': 'copy', 'double': 'copy-plus',
    'magic': 'sparkles', 'wand': 'wand-sparkles', 'folder': 'folder-open', 'backup': 'archive',
    'restore': 'archive-restore', 'songs': 'list-music', 'new': 'file-plus', 'tour': 'graduation-cap',
    'wave': 'hand', 'settings': 'settings', 'note': 'music', 'grid': 'grid-3x3', 'band': 'guitar',
    'zoomin': 'zoom-in', 'zoomout': 'zoom-out', 'share': 'share-2', 'loud': 'volume-2',
    'fade': 'audio-waveform', 'reverse': 'arrow-left-right', 'up': 'arrow-up', 'arrowdown': 'arrow-down',
    'timer': 'timer', 'check': 'check', 'search': 'search', 'save': 'save', 'palette': 'palette',
    'micoff': 'mic-off', 'alert': 'circle-alert', 'again': 'rotate-cw',
}


def main(src):
    src = Path(src)
    symbols = []
    for name, lucide in ICONS.items():
        svg = (src / f'{lucide}.svg').read_text()
        body = re.search(r'<svg[^>]*>(.*)</svg>', svg, re.S).group(1)
        body = re.sub(r'\s*\n\s*', '', body).replace(' />', '/>')
        symbols.append(f'<symbol id="i-{name}" viewBox="0 0 24 24">{body}</symbol>')
    sprite = (
        # stroke and fill are styled by CSS on svg.i (a <use> inherits from where it's used)
        '<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0" aria-hidden="true">'
        + ''.join(symbols) + '</svg>'
    )
    page = Path(__file__).resolve().parent.parent / 'index.html'
    html = page.read_text()
    html, n = re.subn(r'<!-- icons -->.*?<!-- /icons -->', f'<!-- icons -->{sprite}<!-- /icons -->', html, flags=re.S)
    if not n:
        sys.exit('index.html has no <!-- icons --><!-- /icons --> markers')
    page.write_text(html)
    print(f'{len(symbols)} icons, {len(sprite) // 1024} KB')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'node_modules/lucide-static/icons')
