// Arrangement view: track headers (the mixer strip), lanes with clips, ruler and loop region.
import {
  store, on, emit, checkpoint, changed, markDirty, change, findClip, findTrack, select, snapBeat, totalBeats,
  contentLen, clipNotes, effBpm, mod, cloneClip, makeMidiClip,
} from '../state.js';
import { app } from '../app.js';
import { INSTRUMENT_LIST, DRUM_NAMES, KIT_LIST, kitOf } from '../audio/instruments.js';
import { getPeaks } from '../audio/peaks.js';
import { el, esc, setupCanvas, setMeter, Glide } from './dom.js';
import * as C from '../controller.js';
import { icon } from './icons.js';
import { haptic } from './haptics.js';

const cssPx = (name, d) => parseInt(getComputedStyle(document.documentElement).getPropertyValue(name)) || d;
const rowH = () => cssPx('--row-h', 76);
let HEADER_W = 200;
let RULER_H = 28;
const ICONS = { synth: icon('piano'), drums: icon('drum'), audio: icon('mic') };
const MAGIC = icon('magic');

const scroller = document.getElementById('arrange');
const inner = document.getElementById('arrange-inner');
let playheadEl, headEl, loopEl, shadeEl, rulerCanvas;
const meters = new Map();

const ppb = () => store.ui.ppb;

export function initTimeline() {
  on('project', render);
  on('clip', redrawClip);
  on('select', updateSelection);
  on('ui', () => inner.querySelectorAll('.lane').forEach((l) => l.classList.toggle('cut-tool', store.ui.tool === 'cut')));
  inner.addEventListener('pointerdown', onDown);
  inner.addEventListener('dblclick', onDbl);
  inner.addEventListener('click', onClick);
  scroller.addEventListener('wheel', onWheel, { passive: false });
  // layout metrics come from CSS (they change between desktop and phone)
  let lastKey = '';
  window.addEventListener('resize', () => {
    const k = cssPx('--header-w', 200) + ':' + rowH() + ':' + cssPx('--ruler-h', 28);
    if (k !== lastKey) { lastKey = k; render(); }
  });
  render();
}

// ---------------- rendering ----------------

function render() {
  const p = store.project;
  HEADER_W = cssPx('--header-w', 200);
  RULER_H = cssPx('--ruler-h', 28);
  const beats = totalBeats(p);
  const w = Math.max(beats * ppb(), scroller.clientWidth - HEADER_W);
  inner.style.width = HEADER_W + w + 'px';
  inner.style.setProperty('--ppb', ppb() + 'px');
  inner.style.setProperty('--bar', ppb() * p.beatsPerBar + 'px');
  inner.innerHTML = '';
  meters.clear();

  const rr = el('div', 'row ruler-row');
  rr.append(el('div', 'corner', `<span>${p.tracks.length} track${p.tracks.length === 1 ? '' : 's'}</span><span><button data-zoom="0.8" title="Zoom out" aria-label="Zoom out">${icon('zoomout', 'i-sm')}</button><button data-zoom="1.25" title="Zoom in" aria-label="Zoom in">${icon('zoomin', 'i-sm')}</button></span>`));
  const ruler = el('div', 'ruler');
  ruler.style.width = w + 'px';
  rulerCanvas = el('canvas');
  loopEl = el('div', 'loop-region');
  loopEl.title = 'Loop region: drag to move, drag the edges to resize';
  headEl = el('div', 'playhead-head');
  ruler.append(rulerCanvas, loopEl, headEl);
  rr.append(ruler);
  inner.append(rr);

  for (const t of p.tracks) inner.append(trackRow(t, w));
  const add = el('div', 'row add-row');
  add.append(el('div', 'th', `<button data-add="synth" title="Add an instrument track" aria-label="Add an instrument track">${icon('plus', 'i-sm')}${icon('piano')}</button><button data-add="drums" title="Add a drum track" aria-label="Add a drum track">${icon('plus', 'i-sm')}${icon('drum')}</button><button data-add="audio" title="Add an audio track for voice or real instruments" aria-label="Add an audio track">${icon('plus', 'i-sm')}${icon('mic')}</button>`));
  inner.append(add);

  shadeEl = el('div', 'loop-shade');
  playheadEl = el('div', 'playhead');
  glide = new Glide(playheadEl, headEl);
  inner.append(shadeEl, playheadEl);
  drawRuler(beats);
  updateLoop();
}

function trackRow(t, w) {
  const row = el('div', 'row track-row' + (t.id === store.ui.selectedTrackId ? ' selected' : ''));
  row.dataset.track = t.id;
  row.style.setProperty('--c', t.color);
  const th = el('div', 'th', headerHtml(t));
  meters.set(t.id, th.querySelector('.th-meter i'));
  const lane = el('div', 'lane' + (store.ui.tool === 'cut' ? ' cut-tool' : ''));
  lane.dataset.track = t.id;
  lane.style.width = w + 'px';
  if (!t.clips.length) {
    const hint = { synth: 'Press ● and hum, or double-tap to draw notes', drums: 'Press ● and beatbox, or double-tap to add a beat', audio: 'Press ● to record, or double-tap to import audio' }[t.kind];
    lane.append(el('div', 'lane-hint', hint));
  }
  for (const c of t.clips) lane.append(clipEl(t, c));
  row.append(th, lane);
  return row;
}

function headerHtml(t) {
  const sub = t.kind === 'synth' ? (INSTRUMENT_LIST.find((i) => i.id === t.instrument)?.name || 'Instrument')
    : t.kind === 'drums' ? KIT_LIST.find((k) => k.id === kitOf(t))?.name || 'Drum kit' : 'Audio';
  return `<div class="th-ico"${t.auto ? ' title="Made for you by Auto band"' : ''}>${t.auto ? MAGIC : ICONS[t.kind]}</div><div class="th-name" title="${esc(t.name)}">${esc(t.name)}</div>
  <div class="th-btns"><button class="tb mute${t.mute ? ' on' : ''}" data-act="mute" title="Mute">M</button><button class="tb solo${t.solo ? ' on' : ''}" data-act="solo" title="Solo">S</button></div>
  <div class="th-sub">${esc(sub)}</div><div class="th-meter"><i></i></div>`;
}

function clipEl(t, c) {
  const d = el('div', 'clip' + (c.id === store.ui.selectedClipId ? ' selected' : ''), `<canvas></canvas><span class="clip-name">${esc(c.name || '')}</span><i class="h l"></i><i class="h r"></i>`);
  d.dataset.clip = c.id;
  d.style.setProperty('--c', t.color);
  d.title = 'Drag to move • drag right edge to loop/extend • left edge to trim • Alt+drag to copy';
  positionClip(d, c);
  drawClip(d, t, c);
  return d;
}

function positionClip(d, c) {
  d.style.left = c.start * ppb() + 'px';
  d.style.width = Math.max(4, c.length * ppb()) + 'px';
}

function redrawClip(id) {
  const f = findClip(id);
  const d = inner.querySelector(`.clip[data-clip="${id}"]`);
  if (f && d) {
    positionClip(d, f.clip);
    drawClip(d, f.track, f.clip);
  }
}

function drawClip(d, t, c) {
  const p = store.project;
  const P = ppb();
  const w = Math.min(16000, Math.max(1, Math.round(c.length * P)));
  const h = rowH() - 12;
  const g = setupCanvas(d.querySelector('canvas'), w, h);
  const L = contentLen(c, p.bpm);
  if (!(L > 0)) return;
  const o = mod(c.offset || 0, L);
  // loop boundaries
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.setLineDash([3, 3]);
  for (let x = L - o; x < c.length - 1e-6; x += L) {
    if (x < 1e-6) continue;
    g.beginPath();
    g.moveTo(Math.round(x * P) + 0.5, 15);
    g.lineTo(Math.round(x * P) + 0.5, h);
    g.stroke();
  }
  g.setLineDash([]);
  const top = 17, H = h - top - 3;
  const pill = (x, y, w, hh) => {
    if (!g.roundRect) return g.fillRect(x, y, w, hh);
    g.beginPath();
    g.roundRect(x, y, w, hh, Math.min(2.5, w / 2, hh / 2));
    g.fill();
  };
  if (t.kind === 'audio') {
    const pk = getPeaks(c.bufferId);
    if (!pk) {
      g.fillStyle = 'rgba(255,255,255,.5)';
      g.fillText('audio missing', 6, top + 12);
      return;
    }
    const eb = effBpm(c, p.bpm);
    const mid = top + H / 2;
    const span = Math.max(1, Math.ceil(((60 / eb / P) * pk.sr) / pk.per));
    const gain = c.gain ?? 1;
    // the wave in a light shade of the track's colour, brightest in the middle
    const fill = g.createLinearGradient(0, top, 0, top + H);
    fill.addColorStop(0, tint(t.color, 0.55, 0.7));
    fill.addColorStop(0.5, tint(t.color, 0.85, 0.95));
    fill.addColorStop(1, tint(t.color, 0.55, 0.7));
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(0, Math.round(mid), w, 1);
    g.fillStyle = fill;
    for (let x = 0; x < w; x++) {
      const cb = mod(o + x / P, L);
      const i0 = Math.floor(((cb * 60) / eb) * pk.sr / pk.per);
      let m = 0;
      for (let k = 0; k < span; k++) m = Math.max(m, pk.data[i0 + k] || 0);
      const a = Math.min(1, m * gain) * (H / 2);
      g.fillRect(x, mid - a, 1, Math.max(1, a * 2));
    }
    return;
  }
  const notes = clipNotes(c, 0, c.length);
  // notes as small rounded bars in a light shade of the track's colour; softer notes are fainter
  g.fillStyle = tint(t.color, 0.8, 1);
  if (t.kind === 'drums') {
    const rh = H / DRUM_NAMES.length;
    for (const n of notes) {
      g.globalAlpha = 0.45 + 0.55 * Math.min(1, n.v);
      pill(n.x * P, top + n.p * rh, Math.max(2, Math.min(n.d, 0.2) * P), Math.max(1, rh - 1));
    }
  } else {
    if (!c.notes.length) return;
    let lo = Math.min(...c.notes.map((n) => n.p)), hi = Math.max(...c.notes.map((n) => n.p));
    if (hi - lo < 12) {
      const pad = (12 - (hi - lo)) / 2;
      lo -= pad;
      hi += pad;
    }
    const rh = H / (hi - lo + 1);
    for (const n of notes) {
      g.globalAlpha = 0.45 + 0.55 * Math.min(1, n.v);
      pill(n.x * P, top + (hi - n.p) * rh, Math.max(2, n.d * P - 1), Math.max(2, rh - 1));
    }
  }
  g.globalAlpha = 1;
}

// '#rrggbb' mixed with white (k = how much white), as an rgba() colour
function tint(hex, k, a) {
  const n = parseInt(String(hex).slice(1, 7), 16) || 0xffffff;
  const m = (v) => Math.round(v + (255 - v) * k);
  return `rgba(${m(n >> 16)}, ${m((n >> 8) & 255)}, ${m(n & 255)}, ${a})`;
}

function drawRuler(beats) {
  const p = store.project, P = ppb(), bpb = p.beatsPerBar;
  const w = beats * P;
  const g = setupCanvas(rulerCanvas, w, RULER_H);
  const barPx = P * bpb;
  const step = barPx >= 40 ? 1 : barPx >= 20 ? 2 : barPx >= 10 ? 4 : 8;
  g.font = '11px Inter, system-ui, sans-serif';
  g.textBaseline = 'bottom';
  for (let b = 0; b <= beats; b++) {
    const x = Math.round(b * P) + 0.5;
    const isBar = b % bpb === 0;
    if (!isBar && P < 10) continue;
    g.strokeStyle = isBar ? '#5a607a' : '#33374a';
    g.beginPath();
    g.moveTo(x, isBar ? 14 : 22);
    g.lineTo(x, RULER_H);
    g.stroke();
    if (isBar && (b / bpb) % step === 0) {
      g.fillStyle = '#aab0c8';
      g.fillText(String(b / bpb + 1), x + 4, RULER_H - 2);
    }
  }
}

function updateLoop() {
  const L = store.project.loop;
  const P = ppb();
  for (const [e, off] of [[loopEl, 0], [shadeEl, HEADER_W]]) {
    if (!e) continue;
    e.style.left = off + L.start * P + 'px';
    e.style.width = Math.max(2, (L.end - L.start) * P) + 'px';
    e.classList.toggle('off', !L.on);
  }
  emit('loop');
}

function updateSelection() {
  const ui = store.ui;
  inner.querySelectorAll('.track-row').forEach((r) => r.classList.toggle('selected', r.dataset.track === ui.selectedTrackId));
  inner.querySelectorAll('.clip').forEach((c) => c.classList.toggle('selected', c.dataset.clip === ui.selectedClipId));
}

// Called every animation frame by main.js
let glide = null;
export function frame(beat, playing, live = true) {
  if (!playheadEl) return;
  const x = HEADER_W + Math.max(0, beat) * ppb();
  if (playing && beat >= 0) {
    const p = store.project, L = p.loop;
    const loop = L.on && !app.engine.noLoop && L.end > L.start + 0.01 ? [HEADER_W + L.start * ppb(), HEADER_W + L.end * ppb()] : null;
    glide.move(x, (ppb() * p.bpm) / 60000, loop);
  } else glide.place(Math.round(x * 2) / 2);
  if (playing) {
    const view = scroller.scrollLeft;
    const vw = scroller.clientWidth;
    if (x > view + vw - 40 || x < view + HEADER_W) scroller.scrollLeft = Math.max(0, x - HEADER_W - 60);
  }
  if (live && app.mixer) for (const [id, m] of meters) setMeter(m, app.mixer.level(id) * 1.1);
}

export function resetMeters() {
  for (const m of meters.values()) setMeter(m, 0);
}

export function zoom(factor, clientX = null) {
  const old = ppb();
  const nw = Math.max(6, Math.min(240, old * factor));
  if (nw === old) return;
  const rect = scroller.getBoundingClientRect();
  const px = clientX == null ? rect.width / 2 : clientX - rect.left;
  const beatAt = (scroller.scrollLeft + px - HEADER_W) / old;
  store.ui.ppb = nw;
  render();
  scroller.scrollLeft = Math.max(0, beatAt * nw + HEADER_W - px);
}

function onWheel(e) {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX);
}

// ---------------- header controls ----------------

function onClick(e) {
  const z = e.target.closest('[data-zoom]');
  if (z) return zoom(+z.dataset.zoom);
  const add = e.target.closest('[data-add]');
  if (add) return C.addTrack(add.dataset.add);
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const t = findTrack(b.closest('[data-track]')?.dataset.track);
  if (!t) return;
  if (b.dataset.act === 'mute') change(() => (t.mute = !t.mute));
  else if (b.dataset.act === 'solo') change(() => (t.solo = !t.solo));
}

// ---------------- pointer interactions ----------------

const beatIn = (e, elem) => (e.clientX - elem.getBoundingClientRect().left) / ppb();

function onDown(e) {
  if (e.button !== 0) return;
  if (e.target.closest('.ruler')) return rulerDown(e);
  if (e.target.closest('button')) return;
  const th = e.target.closest('.track-row .th');
  if (th) {
    const id = th.parentElement.dataset.track;
    if (store.ui.selectedTrackId !== id || store.ui.selectedClipId) select(id, null);
    return;
  }
  const lane = e.target.closest('.lane');
  if (!lane) return;
  const ce = e.target.closest('.clip');
  const beat = beatIn(e, lane);
  if (!ce) {
    select(lane.dataset.track, null);
    C.seek(snapBeat(beat, e));
    return;
  }
  const { track, clip } = findClip(ce.dataset.clip);
  select(track.id, clip.id);
  emit('clipclick');
  if (store.ui.tool === 'cut') {
    C.splitAt(track, clip, snapBeat(beat, e));
    return;
  }
  e.preventDefault();
  const r = ce.getBoundingClientRect();
  const px = e.clientX - r.left;
  const mode = px < 7 ? 'l' : px > r.width - 7 ? 'r' : 'move';
  dragClip(e, track, clip, ce, mode, beat);
}

function dragClip(e0, track, clip, ce, mode, beat0) {
  const orig = { start: clip.start, length: clip.length, offset: clip.offset || 0 };
  const minLen = Math.min(store.ui.snap || 0.25, 1) || 0.25;
  let moved = false;
  let cur = track;
  let felt = `${clip.start}:${clip.length}`; // a tick each time the clip snaps to a new spot
  const compatible = (a, b) => a.kind === b.kind;

  const onMove = (ev) => {
    if (!moved) {
      if (Math.abs(ev.clientX - e0.clientX) < 3 && Math.abs(ev.clientY - e0.clientY) < 3) return;
      moved = true;
      checkpoint();
      if (e0.altKey && mode === 'move') {
        // leave a copy behind
        const copy = cloneClip(clip);
        track.clips.push(copy);
        ce.parentElement.append(clipEl(track, copy));
      }
    }
    const lane = ce.parentElement;
    const db = (ev.clientX - lane.getBoundingClientRect().left) / ppb() - beat0;
    if (mode === 'move') {
      clip.start = Math.max(0, snapBeat(orig.start + db, ev));
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.lane');
      const nt = over && findTrack(over.dataset.track);
      if (nt && nt !== cur && compatible(cur, nt)) {
        cur.clips.splice(cur.clips.indexOf(clip), 1);
        nt.clips.push(clip);
        cur = nt;
        over.append(ce);
        ce.style.setProperty('--c', nt.color);
        store.ui.selectedTrackId = nt.id;
      }
    } else if (mode === 'r') {
      const end = Math.max(orig.start + minLen, snapBeat(orig.start + orig.length + db, ev));
      clip.length = end - orig.start;
    } else {
      let ns = snapBeat(orig.start + db, ev);
      ns = Math.max(0, Math.min(ns, orig.start + orig.length - minLen));
      const delta = ns - orig.start;
      clip.start = ns;
      clip.length = orig.length - delta;
      clip.offset = orig.offset + delta;
    }
    positionClip(ce, clip);
    if (mode !== 'move') drawClip(ce, cur, clip);
    const now = `${clip.start}:${clip.length}`;
    if (now !== felt) { felt = now; haptic('tick'); }
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (moved) {
      changed();
      emit('select');
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function onDbl(e) {
  const lane = e.target.closest('.lane');
  if (!lane || e.target.closest('.clip')) return;
  const t = findTrack(lane.dataset.track);
  const bpb = store.project.beatsPerBar;
  const start = Math.floor(beatIn(e, lane) / bpb) * bpb;
  if (t.kind === 'audio') {
    document.getElementById('file-input').dataset.target = JSON.stringify({ trackId: t.id, at: start });
    document.getElementById('file-input').click();
    return;
  }
  checkpoint();
  const c = makeMidiClip(start, bpb, bpb, [], t.kind === 'drums' ? 'Beat' : 'Pattern');
  t.clips.push(c);
  store.ui.selectedTrackId = t.id;
  store.ui.selectedClipId = c.id;
  changed();
  emit('select');
}

function rulerDown(e) {
  const ruler = e.target.closest('.ruler');
  const b = beatIn(e, ruler);
  const y = e.clientY - ruler.getBoundingClientRect().top;
  const p = store.project;
  if (y >= 14 && !e.target.closest('.loop-region')) {
    C.seek(snapBeat(b, e));
    const mv = (ev) => C.seek(snapBeat(Math.max(0, beatIn(ev, ruler)), ev));
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    return;
  }
  // loop region editing
  e.preventDefault();
  const L = p.loop;
  const px = b * ppb();
  const near = (v) => Math.abs(px - v * ppb()) < 7;
  const mode = near(L.start) ? 's' : near(L.end) ? 'e' : b > L.start && b < L.end ? 'move' : 'new';
  const orig = { ...L };
  const b0 = snapBeat(b, e);
  const minLen = store.ui.snap || 0.25;
  checkpoint();
  const mv = (ev) => {
    const nb = Math.max(0, snapBeat(beatIn(ev, ruler), ev));
    if (mode === 's') L.start = Math.min(nb, L.end - minLen);
    else if (mode === 'e') L.end = Math.max(nb, L.start + minLen);
    else if (mode === 'move') {
      const d = Math.max(-orig.start, nb - b0);
      L.start = orig.start + d;
      L.end = orig.end + d;
    } else {
      L.start = Math.min(b0, nb);
      L.end = Math.max(b0 + minLen, nb, L.start + minLen);
      L.on = true;
    }
    updateLoop();
  };
  const up = () => {
    window.removeEventListener('pointermove', mv);
    window.removeEventListener('pointerup', up);
    changed();
  };
  window.addEventListener('pointermove', mv);
  window.addEventListener('pointerup', up);
  if (mode === 'new') mv(e);
}
