// Sound tab: instrument, one-tap presets and effects for the selected track.
import { store, on, selection, checkpoint, changed, markDirty, change, emit } from '../state.js';
import { app } from '../app.js';
import { INSTRUMENT_LIST, CATEGORIES, KIT_LIST, kitOf } from '../audio/instruments.js';
import { ensure, isLoaded } from '../audio/sampler.js';
import { FX_DEFAULTS, FX_PRESETS } from '../audio/mixer.js';
import { esc } from './dom.js';
import * as C from '../controller.js';
import { icon } from './icons.js';

const host = document.getElementById('panel-track');
const ICONS = { synth: icon('piano'), drums: icon('drum'), audio: icon('mic') };
let cat = null; // category shown in the instrument browser

// [key, label, min, max, step, format]
const KNOBS = [
  ['volume', 'Volume', 0, 1, 0.01, (v) => Math.round(v * 100) + '%'],
  ['pan', 'Pan', -1, 1, 0.01, (v) => (Math.abs(v) < 0.02 ? 'Centre' : (v < 0 ? 'L ' : 'R ') + Math.round(Math.abs(v) * 100))],
  ['fx.eqLow', 'Bass', -12, 12, 0.5, (v) => (v > 0 ? '+' : '') + v + ' dB'],
  ['fx.eqMid', 'Mids', -12, 12, 0.5, (v) => (v > 0 ? '+' : '') + v + ' dB'],
  ['fx.eqHigh', 'Treble', -12, 12, 0.5, (v) => (v > 0 ? '+' : '') + v + ' dB'],
  ['fx.comp', 'Punch (compressor)', 0, 1, 0.01, (v) => Math.round(v * 100) + '%'],
  ['fx.drive', 'Drive', 0, 1, 0.01, (v) => Math.round(v * 100) + '%'],
  ['fx.echo', 'Echo', 0, 1, 0.01, (v) => Math.round(v * 100) + '%'],
  ['send', 'Reverb', 0, 1, 0.01, (v) => Math.round(v * 100) + '%'],
];

const getv = (t, k) => (k.startsWith('fx.') ? (t.fx?.[k.slice(3)] ?? FX_DEFAULTS[k.slice(3)]) : t[k] ?? 0);
function setv(t, k, v) {
  if (k.startsWith('fx.')) (t.fx ||= { ...FX_DEFAULTS })[k.slice(3)] = v;
  else t[k] = v;
}

let shown = null;

export function initSound() {
  on('select', () => render());
  on('project', () => {
    const { track } = selection();
    if ((track?.id || null) !== shown || !host.contains(document.activeElement)) render();
  });
  host.addEventListener('input', onInput);
  host.addEventListener('change', onChange);
  host.addEventListener('click', onClick);
  render();
}

function render() {
  const { track: t } = selection();
  shown = t?.id || null;
  if (!t) {
    host.innerHTML = '<div class="kb-msg">Select a track to change how it sounds.</div>';
    return;
  }
  let inst = '';
  if (t.kind === 'synth') {
    const curCat = INSTRUMENT_LIST.find((i) => i.id === t.instrument)?.cat || 'Pianos';
    const c = cat && CATEGORIES.includes(cat) ? cat : curCat;
    const cats = CATEGORIES.filter((k) => INSTRUMENT_LIST.some((i) => i.cat === k));
    inst = `<div><div class="group-title">Instrument</div>
      <div class="chips cats">${cats.map((k) => `<button data-cat="${k}" class="${k === c ? 'on' : ''}${k === curCat ? ' cur' : ''}">${k}</button>`).join('')}</div>
      <div class="inst-grid">${INSTRUMENT_LIST.filter((i) => i.cat === c).map((i) => `<button data-inst="${i.id}" class="${i.id === t.instrument ? 'on' : ''}">${esc(i.name)}${i.sampled ? '' : '<small>synth</small>'}</button>`).join('')}</div></div>`;
  } else if (t.kind === 'drums') {
    const k = kitOf(t);
    inst = `<div><div class="group-title">Drum kit</div><div class="inst-grid">${KIT_LIST.map((x) => `<button data-kit="${x.id}" class="${x.id === k ? 'on' : ''}">${esc(x.name)}</button>`).join('')}</div></div>`;
  }
  const fx = { ...FX_DEFAULTS, ...(t.fx || {}) };
  const cur = Object.entries(FX_PRESETS).find(([, v]) => Object.keys(v).every((k) => Math.abs((k === 'send' ? t.send : fx[k]) - v[k]) < 1e-6))?.[0];
  host.innerHTML = `<div class="sound">
    <div class="sound-head" style="--c:${t.color}"><div class="th-ico">${ICONS[t.kind]}</div><input data-name value="${esc(t.name)}" spellcheck="false" title="Rename track">
      <span class="spacer"></span><button data-act="dup" title="Duplicate this track" aria-label="Duplicate this track">${icon('copy')}<span>Duplicate</span></button><button data-act="del" class="danger" title="Delete this track" aria-label="Delete this track">${icon('trash')}<span>Delete</span></button></div>
    ${inst}
    <div><div class="group-title">Sound presets</div><div class="chips">${Object.keys(FX_PRESETS).map((k) => `<button data-preset="${esc(k)}" class="${k === cur ? 'ai' : ''}">${esc(k)}</button>`).join('')}</div></div>
    <details class="fx-more"${fxOpen ? ' open' : ''}><summary class="group-title">Fine-tune <small>volume, tone, echo, reverb…</small></summary><div class="knobs">${KNOBS.map(([k, label, min, max, step, fmt]) => {
      const v = getv(t, k);
      return `<label class="knob"><span>${label}<b data-out="${k}">${fmt(v)}</b></span><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}"></label>`;
    }).join('')}</div></details>
  </div>`;
  // remember whether the sliders are folded open
  host.querySelector('.fx-more').addEventListener('toggle', (e) => {
    fxOpen = e.target.open;
    localStorage.setItem('mixerrr.fx-open', fxOpen ? '1' : '');
  });
}

let fxOpen = !!localStorage.getItem('mixerrr.fx-open');

function onInput(e) {
  const k = e.target.dataset.k;
  const { track: t } = selection();
  if (!k || !t) return;
  if (!e.target.dataset.cp) {
    checkpoint();
    e.target.dataset.cp = '1';
  }
  setv(t, k, +e.target.value);
  const fmt = KNOBS.find((x) => x[0] === k)[5];
  host.querySelector(`[data-out="${k}"]`).textContent = fmt(+e.target.value);
  app.mixer.sync(store.project);
  markDirty();
}

function onChange(e) {
  const { track: t } = selection();
  if (!t) return;
  if (e.target.dataset.k) {
    delete e.target.dataset.cp;
    emit('mixer');
    return;
  }
  if (e.target.dataset.name !== undefined) change(() => (t.name = e.target.value.trim() || t.name));
}

// Load the samples first (shows "loading" on the button) so the preview is the real sound.
function previewWhenLoaded(t, id, fn) {
  if (isLoaded(id)) return fn();
  const btn = host.querySelector(`[data-inst="${id}"],[data-kit="${id}"]`);
  btn?.classList.add('loading');
  ensure(app.ctx, id).then(() => {
    host.querySelector(`[data-inst="${id}"],[data-kit="${id}"]`)?.classList.remove('loading');
    fn();
  });
}

function onClick(e) {
  const { track: t } = selection();
  if (!t) return;
  const cb = e.target.closest('[data-cat]');
  if (cb) {
    cat = cb.dataset.cat;
    return render();
  }
  const ib = e.target.closest('[data-inst]');
  if (ib) {
    const id = ib.dataset.inst;
    change(() => (t.instrument = id));
    previewWhenLoaded(t, id, () => C.preview(t, 60, 0.9));
    return;
  }
  const kb = e.target.closest('[data-kit]');
  if (kb) {
    const id = kb.dataset.kit;
    change(() => (t.kit = id));
    previewWhenLoaded(t, id, () => {
      C.preview(t, 0);
      setTimeout(() => C.preview(t, 3), 220);
      setTimeout(() => C.preview(t, 1), 440);
    });
    return;
  }
  const pb = e.target.closest('[data-preset]');
  if (pb) {
    const v = FX_PRESETS[pb.dataset.preset];
    change(() => {
      t.fx = { ...FX_DEFAULTS };
      for (const [k, x] of Object.entries(v)) k === 'send' ? (t.send = x) : (t.fx[k] = x);
    });
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'del') {
    if (t.clips.length && !confirm(`Delete track "${t.name}" and its ${t.clips.length} clip(s)?`)) return;
    change((p) => p.tracks.splice(p.tracks.indexOf(t), 1));
    store.ui.selectedTrackId = store.project.tracks[0]?.id || null;
    store.ui.selectedClipId = null;
    emit('select');
  } else if (act === 'dup') C.duplicateTrack(t.id);
}
