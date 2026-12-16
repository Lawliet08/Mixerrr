// Themes: the colours of the whole app. Each theme is a block of colours in css/style.css; this
// module picks one, remembers it, follows the phone's dark mode when asked to, and gives the
// drawing code (the canvases) the colours of the theme on screen.
// index.html sets the saved theme before the first paint, so the app never flashes another one.
import { emit } from '../state.js';

const KEY = 'mixerrr.theme';
export const THEMES = [
  { id: 'auto', name: 'Match my phone', note: 'Dark or light, like your phone' },
  { id: 'midnight', name: 'Midnight', note: 'Deep blue with violet', tone: 'dark' },
  { id: 'daylight', name: 'Daylight', note: 'Bright and clean', tone: 'light' },
  { id: 'black', name: 'Black', note: 'True black, easy on the battery', tone: 'dark' },
  { id: 'ocean', name: 'Ocean', note: 'Deep sea blue with aqua', tone: 'dark' },
  { id: 'forest', name: 'Forest', note: 'Dark green with mint', tone: 'dark' },
  { id: 'sunset', name: 'Sunset', note: 'Warm plum with coral', tone: 'dark' },
  { id: 'neon', name: 'Neon', note: 'Glowing cyan and pink', tone: 'dark' },
  { id: 'studio', name: 'Studio', note: 'Graphite and amber, like studio gear', tone: 'dark' },
  { id: 'paper', name: 'Paper', note: 'Warm cream with terracotta', tone: 'light' },
];
const byId = new Map(THEMES.map((t) => [t.id, t]));

// The colours the canvases draw with, for the theme on screen. Filled in by apply().
export const paint = { light: false };

// '#rgb' or '#rrggbb' -> [r, g, b]
const rgb = (hex) => {
  let h = String(hex).trim().replace('#', '');
  if (h.length === 3) h = h.replace(/./g, '$&$&');
  const n = parseInt(h.slice(0, 6), 16) || 0;
  return [n >> 16, (n >> 8) & 255, n & 255];
};
// a mixed with b: k = how much of a (0..1), as '#rrggbb'
export function mix(a, b, k) {
  const x = rgb(a), y = rgb(b);
  return '#' + x.map((v, i) => Math.round(v * k + y[i] * (1 - k)).toString(16).padStart(2, '0')).join('');
}
// a colour with transparency, as rgba()
export const alpha = (hex, a) => `rgba(${rgb(hex).join(', ')}, ${a})`;

export function savedTheme() {
  let t = null;
  try {
    t = localStorage.getItem(KEY);
  } catch {}
  return byId.has(t) ? t : 'midnight';
}

let phoneDark = null; // the phone's dark mode as the Android app last reported it (see initTheme)
function systemDark() {
  if (phoneDark !== null) return phoneDark;
  try {
    const a = window.MixerrrAndroid;
    if (a?.systemDark) return !!a.systemDark();
  } catch {}
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

// the theme actually shown for a choice ("Match my phone" is Midnight or Daylight)
export const shownTheme = (id = savedTheme()) => (id === 'auto' ? (systemDark() ? 'midnight' : 'daylight') : byId.has(id) ? id : 'midnight');

function apply(id) {
  const shown = shownTheme(id);
  const light = byId.get(shown).tone === 'light';
  const root = document.documentElement;
  root.dataset.theme = shown;
  root.dataset.tone = light ? 'light' : 'dark';
  readPaint(light);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', paint.surface);
  // the Android app colours its own window and system bars to match
  try {
    window.MixerrrAndroid?.themeColors?.(paint.bg, light);
  } catch {}
  emit('theme', shown);
}

function readPaint(light) {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  const c = {
    bg: v('--bg'), surface: v('--surface'), surface2: v('--surface2'), line2: v('--line2'),
    text: v('--text'), muted: v('--muted'), accent: v('--accent'), accent2: v('--accent2'), accent3: v('--accent3'), ink: v('--ink'),
  };
  Object.assign(paint, c, {
    light,
    gridBar: mix(c.muted, c.surface, 0.55), // bar lines
    gridBeat: mix(c.muted, c.surface, light ? 0.22 : 0.25), // beat lines
    gridSub: mix(c.muted, c.surface, 0.1), // finer lines
    label: mix(c.text, c.muted, 0.35), // numbers and small text on canvases
    rollBlack: light ? c.surface2 : c.surface, // piano-roll rows of the black keys
    rollWhite: light ? c.surface : c.surface2, // and of the white keys
    octave: mix(c.accent, '#14121f', 0.55), // the "C4" labels, on the white keys
  });
}

// A track colour made lighter on dark themes, or deeper on light ones, so waves and notes stand
// out on their block (k = how far, 0..1).
export function lift(hex, k, a = 1) {
  return alpha(paint.light ? mix(paint.ink, hex, k * 0.45) : mix('#ffffff', hex, k), a);
}

let anim = null;
export function setTheme(id, animate = true) {
  if (!byId.has(id)) return;
  try {
    localStorage.setItem(KEY, id);
  } catch {}
  const swap = () => apply(id);
  // a soft cross-fade from the old colours to the new ones, where the browser can do it
  if (animate && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    try {
      anim?.skipTransition?.();
      anim = document.startViewTransition(swap);
      return;
    } catch {}
  }
  swap();
}

export function initTheme() {
  apply(savedTheme());
  // "Match my phone" follows the phone when it switches between dark and light
  const follow = (dark) => {
    if (typeof dark === 'boolean') phoneDark = dark; // from the Android app; a browser sends an event
    if (savedTheme() === 'auto' && document.documentElement.dataset.theme !== shownTheme()) setTheme('auto');
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', follow);
  window.mixerrrSystemTheme = follow; // the Android app calls this with true/false when the phone's dark mode changes
}

export const themeName = (id = savedTheme()) => byId.get(id)?.name || 'Midnight';
