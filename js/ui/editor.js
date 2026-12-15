// Bottom panel: edits the selected clip (piano roll / step sequencer / audio clip settings).
import { store, on, emit, selection, change, checkpoint, changed, contentLen, effBpm, mod } from '../state.js';
import { INSTRUMENT_LIST } from '../audio/instruments.js';
import { DRUM_PRESETS, presetNotes } from '../compose.js';
import { detectKey, snapToScale } from '../analysis/pitch.js';
import { getPeaks } from '../audio/peaks.js';
import { PianoRoll } from './pianoroll.js';
import { StepSeq } from './stepseq.js';
import { el, esc, setupCanvas, toast } from './dom.js';
import * as C from '../controller.js';

const host = document.getElementById('editor');
let key = null;
let view = null;

export function initEditor() {
  on('select', () => render());
  on('project', () => (keyOf() !== key ? render() : refresh()));
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('input', onInput);
  render();
}

function keyOf() {
  const { track, clip } = selection();
  return clip ? `${clip.id}:${track.id}` : `none:${track?.id || ''}:${track?.kind || ''}`;
}

const lenOpts = (beats, cur) => {
  const label = (b) => (b < 4 ? `${b} beat${b > 1 ? 's' : ''}` : `${b / 4} bar${b > 4 ? 's' : ''}`);
  const list = [...new Set([...beats, cur])].sort((a, b) => a - b);
  return list.map((b) => `<option value="${b}"${b === cur ? ' selected' : ''}>${label(b)}</option>`).join('');
};

function propsHtml(track, clip) {
  if (track.kind === 'synth') {
    return `<label>Pattern <select data-prop="loopLen" title="Length of the repeating pattern">${lenOpts([1, 2, 4, 8, 16, 32], clip.loopLen)}</select></label>
      <div class="row"><button data-ed="quant" title="Snap all notes to the grid">Quantize</button><button data-ed="scale" title="Move off-key notes into the detected key">Fix to key</button></div>
      <div class="row"><button data-ed="tr" data-v="-12" title="Down an octave">−Oct</button><button data-ed="tr" data-v="-1">−1</button><button data-ed="tr" data-v="1">+1</button><button data-ed="tr" data-v="12" title="Up an octave">+Oct</button></div>
      <div class="row"><button data-ed="clear">Clear notes</button>${clip.source ? '<button data-ed="redetect" title="Run hum detection again (uses the current Snap grid)">↻ Re-detect</button>' : ''}</div>`;
  }
  if (track.kind === 'drums') {
    return `<label>Pattern <select data-prop="loopLen">${lenOpts([4, 8, 16], clip.loopLen)}</select></label>
      <label>Preset <select data-preset><option value="">Choose a beat…</option>${Object.keys(DRUM_PRESETS).map((k) => `<option>${k}</option>`).join('')}</select></label>
      <div class="row"><button data-ed="quant">Quantize</button><button data-ed="clear">Clear</button></div>`;
  }
  const p = store.project;
  return `<label title="Clip volume">Gain <input type="range" min="0" max="4" step="0.01" value="${clip.gain ?? 1}" data-prop="gain"></label>
    <label class="chk" title="Speed the clip up or down so it plays in time with the project tempo"><input type="checkbox" data-prop="stretch" ${clip.stretch !== false ? 'checked' : ''}> Sync to project tempo</label>
    <label>Clip tempo <input type="number" step="0.1" min="30" max="300" value="${clip.srcBpm}" data-prop="srcBpm"> BPM</label>
    <div class="row"><button data-ed="detect" title="Find the clip's tempo automatically">Detect BPM</button></div>
    <div class="row"><button data-ed="fit" title="Stretch so the clip lasts exactly this many bars">Fit to</button><select data-fit>${[1, 2, 4, 8, 16].map((b) => `<option value="${b}"${b === Math.max(1, Math.round(contentLen(clip, p.bpm) / p.beatsPerBar)) ? ' selected' : ''}>${b} bar${b > 1 ? 's' : ''}</option>`).join('')}</select></div>
    <div class="sep">Turn this recording into…</div>
    <div class="row"><select data-conv>${INSTRUMENT_LIST.map((i) => `<option value="${i.id}">${i.name}</option>`).join('')}</select><button data-ed="hum2inst" title="Detect the melody and play it with this instrument">🎵 Notes</button></div>
    <button data-ed="bb2drums" title="Detect beatbox hits and play them on the drum kit">🥁 Drum beat (beatbox)</button>`;
}

function emptyHtml(track) {
  const t = track ? `<b>${esc(track.name)}</b> is selected. ` : '';
  return `<div class="ed-empty"><h3>Let's make something 🎶</h3>${t}Click a clip to edit it here.
  <div class="steps">
    <div class="step"><span class="n">1</span><b>Hum a melody</b><br>Press <b>🎤 Hum a melody</b>, wait for the 4 clicks, then hum. It turns into notes you can play on any instrument.</div>
    <div class="step"><span class="n">2</span><b>Play an instrument</b><br>Select an instrument track and play with keys <b>A W S E D F T G Y H U J K</b> or the keyboard below.</div>
    <div class="step"><span class="n">3</span><b>Add matching parts</b><br><b>✨ Add matching instruments</b> writes chords, bass and drums in your melody's key and tempo.</div>
    <div class="step"><span class="n">4</span><b>Cut, loop &amp; mix</b><br>Drag a clip's right edge to loop it, use ✂ to cut, set the loop on the ruler, mix with Vol / Pan / Verb.</div>
  </div></div>`;
}

function render() {
  view?.destroy?.();
  view = null;
  key = keyOf();
  const { track, clip } = selection();
  if (!clip) {
    host.innerHTML = emptyHtml(track);
    return;
  }
  host.innerHTML = `<div class="ed-side">
      <div class="ed-head"><span class="dot" style="background:${track.color}"></span><input class="ed-name" data-prop="name" value="${esc(clip.name || '')}" placeholder="Clip name"></div>
      <div class="ed-actions">
        <button data-ed="split" title="Split at the playhead (Ctrl+E)">✂ Split</button>
        <button data-ed="dup" title="Copy after this clip (Ctrl+D)">⧉ Duplicate</button>
        <button data-ed="x2" title="Double the clip length; the content loops">⟲ Repeat ×2</button>
        <button data-ed="loop" title="Set the loop region to this clip">↔ Loop this</button>
        <button data-ed="del" class="danger" title="Delete (Del)">🗑 Delete</button>
      </div>
      <div class="ed-props">${propsHtml(track, clip)}</div>
    </div><div class="ed-main"></div>`;
  const main = host.querySelector('.ed-main');
  if (track.kind === 'synth') view = new PianoRoll(main);
  else if (track.kind === 'drums') view = new StepSeq(main);
  else view = new AudioView(main);
}

function refresh() {
  const { clip } = selection();
  if (!clip) return;
  const name = host.querySelector('.ed-name');
  if (name && document.activeElement !== name) name.value = clip.name || '';
  if (view?.refresh) view.refresh();
  else view?.draw?.();
}

export function frame(beat, playing) {
  view?.setPlayhead?.(beat, playing);
}

function onClick(e) {
  const b = e.target.closest('[data-ed]');
  if (!b) return;
  const { track, clip } = selection();
  if (!clip) return;
  const p = store.project;
  const grid = store.ui.snap && store.ui.snap <= 1 ? store.ui.snap : 0.25;
  switch (b.dataset.ed) {
    case 'split': return C.splitSelectedAt();
    case 'dup': return C.duplicateSelected();
    case 'x2': return C.repeatSelected();
    case 'loop': return C.loopSelected();
    case 'del': return C.deleteSelected();
    case 'quant':
      return change(() => clip.notes.forEach((n) => {
        n.t = Math.round(n.t / grid) * grid;
        n.d = Math.max(grid, Math.round(n.d / grid) * grid);
      }));
    case 'tr': {
      const d = +b.dataset.v;
      change(() => clip.notes.forEach((n) => (n.p = Math.max(0, Math.min(127, n.p + d)))));
      return C.preview(track, Math.round(clip.notes.reduce((s, n) => s + n.p, 0) / Math.max(1, clip.notes.length)) || 60);
    }
    case 'scale': {
      const k = p.key || detectKey(clip.notes);
      if (!k) return toast('Add a few notes first');
      change(() => clip.notes.forEach((n) => (n.p = snapToScale(n.p, k))));
      return toast(`Notes fitted to ${k.name || `${['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][k.tonic]} ${k.mode}`}`);
    }
    case 'clear': return change(() => (clip.notes = []));
    case 'redetect': return C.redetectHum(clip.id);
    case 'detect': return C.detectClipBpm(clip.id);
    case 'fit': {
      const bars = +host.querySelector('[data-fit]').value;
      const beats = bars * p.beatsPerBar;
      C.setClipTempo(clip, Math.round(((beats * 60) / clip.duration) * 100) / 100, true);
      return toast(`Clip stretched to ${bars} bar${bars > 1 ? 's' : ''}`);
    }
    case 'hum2inst': return C.convertAudioClip(clip.id, 'melody', host.querySelector('[data-conv]').value);
    case 'bb2drums': return C.convertAudioClip(clip.id, 'drums');
  }
}

function onInput(e) {
  const i = e.target;
  if (i.dataset.prop !== 'gain') return;
  const { clip } = selection();
  clip.gain = +i.value;
  emit('clip', clip.id);
  view?.draw?.();
}

function onChange(e) {
  const i = e.target;
  const { clip } = selection();
  if (!clip) return;
  if (i.dataset.preset !== undefined && i.value) {
    change(() => (clip.notes = presetNotes(i.value, clip.loopLen)));
    i.value = '';
    return;
  }
  const prop = i.dataset.prop;
  if (!prop) return;
  if (prop === 'name') return change(() => (clip.name = i.value));
  if (prop === 'loopLen') {
    const v = +i.value;
    return change(() => {
      if (Math.abs(clip.length - clip.loopLen) < 1e-6) clip.length = v;
      clip.loopLen = v;
    });
  }
  if (prop === 'gain') {
    checkpoint();
    clip.gain = +i.value;
    return changed();
  }
  if (prop === 'stretch') return C.setClipTempo(clip, clip.srcBpm, i.checked);
  if (prop === 'srcBpm' && +i.value > 0) return C.setClipTempo(clip, +i.value, clip.stretch !== false);
}

class AudioView {
  constructor(hostEl) {
    this.box = el('div', 'audio-view');
    this.cv = el('canvas');
    this.box.append(this.cv);
    hostEl.append(this.box, el('div', 'ed-hint', 'Shaded part = what this clip plays. Trim and loop it by dragging the clip edges above.'));
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.box);
  }
  destroy() {
    this.ro.disconnect();
  }
  draw() {
    const { track, clip } = selection();
    if (!clip?.bufferId) return;
    const w = this.box.clientWidth, h = this.box.clientHeight;
    if (!w || !h) return;
    const g = setupCanvas(this.cv, w, h);
    const pk = getPeaks(clip.bufferId);
    if (!pk) return;
    const p = store.project;
    const L = contentLen(clip, p.bpm);
    const total = pk.data.length;
    // highlight the part of the source the clip starts in
    const o = mod(clip.offset || 0, L) / L;
    const used = Math.min(1, clip.length / L);
    g.fillStyle = 'rgba(124,92,255,0.12)';
    g.fillRect(o * w, 0, Math.min(w - o * w, used * w), h);
    if (o + used > 1) g.fillRect(0, 0, (o + used - 1) * w, h);
    // beat grid
    const beatsPerPx = L / w;
    g.strokeStyle = '#2c3041';
    for (let b = 0; b <= L; b++) {
      const x = Math.round(b / beatsPerPx) + 0.5;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.strokeStyle = b % p.beatsPerBar === 0 ? '#4a4f68' : '#2a2d3c';
      g.stroke();
    }
    g.fillStyle = track.color;
    const mid = h / 2;
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((x / w) * total), i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * total));
      let m = 0;
      for (let i = i0; i < i1; i++) m = Math.max(m, pk.data[i]);
      const a = Math.min(1, m * (clip.gain ?? 1)) * (h / 2 - 6);
      g.fillRect(x, mid - a, 1, Math.max(1, a * 2));
    }
    g.fillStyle = '#aab0c8';
    g.font = '11px system-ui';
    g.fillText(`${clip.duration.toFixed(2)} s • ${effBpm(clip, p.bpm)} BPM • ${L.toFixed(2)} beats`, 8, 14);
  }
}
