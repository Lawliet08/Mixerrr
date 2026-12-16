// The theme picker: one card per theme, each with a small preview of the app in its colours.
// Tapping a card switches the whole app straight away, so you see the real thing behind it.
import { on } from '../state.js';
import { THEMES, savedTheme, setTheme, themeName } from './theme.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
// the preview's blocks: track colour, row, start and length (in % of the lane)
const CLIPS = [['#4dabf7', 0, 2, 46], ['#9775fa', 1, 20, 50], ['#ff6b6b', 2, 6, 30], ['#38d9a9', 3, 38, 58]];

function mockParts() {
  return `<span class="tp-top"></span><span class="tp-exp"></span><span class="tp-side"></span>${CLIPS.map(([c, r, l, w]) => `<span class="tp-stripe" style="--c:${c};--r:${r}"></span><span class="tp-clip" style="--c:${c};--r:${r};--l:${l};--w:${w}"></span>`).join('')}<span class="tp-fab"></span><span class="tp-panel"></span>`;
}
const mock = (id) => (id === 'auto'
  ? `<span class="tp-mock tp-split" aria-hidden="true"><span class="tp-half" data-theme="midnight">${mockParts()}</span><span class="tp-half" data-theme="daylight">${mockParts()}</span></span>`
  : `<span class="tp-mock" data-theme="${id}" aria-hidden="true">${mockParts()}</span>`);

function build() {
  document.body.insertAdjacentHTML('beforeend', `
  <dialog id="dlg-theme" class="themes">
    <form method="dialog">
      <header><h2>Theme</h2><button value="cancel" class="icon ghost" aria-label="Close">${icon('close')}</button></header>
      <p class="tp-lead">Pick the colours you like. The app changes straight away, and you can switch any time.</p>
      <div class="tp-grid" role="radiogroup" aria-label="Theme">${THEMES.map((t) => `
        <button type="button" class="tp-card" role="radio" aria-checked="false" data-pick="${t.id}">${mock(t.id)}<span class="tp-label"><b>${t.name}</b><small>${t.note}</small></span><span class="tp-check">${icon('check')}</span></button>`).join('')}
      </div>
      <menu><button value="ok" class="primary">Done</button></menu>
    </form>
  </dialog>`);
  $('dlg-theme').querySelector('.tp-grid').addEventListener('click', (e) => {
    const id = e.target.closest('[data-pick]')?.dataset.pick;
    if (!id || id === savedTheme()) return;
    setTheme(id);
    mark();
  });
}

function mark() {
  const cur = savedTheme();
  for (const b of document.querySelectorAll('#dlg-theme [data-pick]')) {
    const on = b.dataset.pick === cur;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on);
  }
}

export function openThemes() {
  if (!$('dlg-theme')) build();
  mark();
  $('dlg-theme').showModal();
  $('dlg-theme').querySelector('.tp-card.on')?.focus({ preventScroll: true });
}

// the menu shows which theme is on
export function initThemePicker() {
  const label = () => $('dr-theme') && ($('dr-theme').textContent = `Colours: ${themeName()}`);
  on('theme', label);
  label();
}
