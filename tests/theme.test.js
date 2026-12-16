import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { THEMES, mix, alpha } from '../js/ui/theme.js';

const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// the colours each theme must set itself; everything else is mixed from these
const BASE = ['bg', 'surface', 'surface2', 'raise', 'line', 'line2', 'line3', 'text', 'text2', 'muted', 'faint', 'accent', 'accent-hover', 'accent2', 'accent3', 'on-accent', 'lcd'];

// the variables a theme's own block sets, by theme id
function themeVars(id) {
  // the block whose selector is this theme alone (the light themes also share one block)
  const sel = '\n' + (id === 'midnight' ? ':root, [data-theme="midnight"] {' : `[data-theme="${id}"] {`);
  const i = css.indexOf(sel);
  assert.ok(i >= 0, `no CSS block for the ${id} theme`);
  const body = css.slice(i + sel.length, css.indexOf('}', i));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex) => {
  const [r, g, b] = mix(hex, hex, 1).slice(1).match(/../g).map((x) => parseInt(x, 16));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const real = THEMES.filter((t) => t.id !== 'auto');

test('every theme sets all of its base colours, as plain hex', () => {
  for (const t of real) {
    const v = themeVars(t.id);
    for (const k of BASE) {
      assert.ok(k in v, `${t.id} is missing --${k}`);
      assert.match(v[k], /^#([0-9a-f]{3}|[0-9a-f]{6})$/i, `${t.id} --${k} is not plain hex (the canvases read it)`);
    }
  }
});

test('light themes are listed the same way everywhere', () => {
  const light = real.filter((t) => t.tone === 'light').map((t) => t.id).sort();
  const group = css.match(/\/\* things every light theme shares \*\/\n([^{]+)\{/)[1];
  assert.deepEqual([...group.matchAll(/data-theme="(\w+)"/g)].map((m) => m[1]).sort(), light);
  // the early script in index.html (it runs before the modules load)
  for (const id of light) assert.ok(html.includes(`t === '${id}'`), `index.html does not treat ${id} as light`);
  assert.equal(light.length, (html.match(/t === '\w+'/g) || []).filter((s) => !s.includes('auto')).length);
});

test('every theme is easy to read', () => {
  for (const t of real) {
    const v = themeVars(t.id);
    const need = (a, b, min) => {
      const r = contrast(v[a], v[b]);
      assert.ok(r >= min, `${t.id}: --${a} on --${b} is ${r.toFixed(2)}:1, needs ${min}:1`);
    };
    need('text', 'bg', 7);
    need('text', 'surface', 7);
    need('text2', 'surface', 4.5);
    need('muted', 'surface', 4.5);
    need('muted', 'surface2', 4.2);
    need('accent2', 'surface', 4.5);
    need('lcd', 'surface', 4.5);
    need('on-accent', 'accent', 4.3); // Midnight's brand violet is 4.35:1 with white
  }
});

test('colour mixing', () => {
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mix('#fff', '#000', 1), '#ffffff');
  assert.equal(mix('#7c5cff', '#7c5cff', 0.3), '#7c5cff');
  assert.equal(alpha('#ff0000', 0.5), 'rgba(255, 0, 0, 0.5)');
  assert.equal(alpha('#fff', 1), 'rgba(255, 255, 255, 1)');
});
