// Drum step sequencer (16th-note grid).
import { selection, checkpoint, changed, emit } from '../state.js';
import { DRUM_NAMES } from '../audio/instruments.js';
import { el } from './dom.js';
import * as C from '../controller.js';
import { haptic } from './haptics.js';

export class StepSeq {
  constructor(host) {
    this.root = el('div', 'seq');
    host.append(this.root, el('div', 'ed-hint', 'Click or drag across steps to paint a beat • Shift-click for an accent'));
    this.now = -1;
    this.root.addEventListener('pointerdown', (e) => this.down(e));
    this.root.addEventListener('pointerover', (e) => this.over(e));
    this.build();
  }

  destroy() {}

  sel() {
    const s = selection();
    return s.clip && s.track?.kind === 'drums' ? s : null;
  }

  build() {
    const s = this.sel();
    if (!s) return;
    const { track, clip } = s;
    const steps = Math.min(128, Math.round(clip.loopLen * 4));
    const on = new Map();
    for (const n of clip.notes) on.set(`${n.p}:${Math.round(n.t * 4)}`, n);
    this.root.style.setProperty('--c', track.color);
    let html = '';
    for (let r = 0; r < DRUM_NAMES.length; r++) {
      html += `<div class="seq-row"><button class="seq-name" data-row="${r}" title="Preview">${DRUM_NAMES[r]}</button><div class="seq-cells" style="--steps:${steps}">`;
      for (let st = 0; st < steps; st++) {
        const n = on.get(`${r}:${st}`);
        const cls = [n ? 'on' : '', n && n.v >= 0.95 ? 'acc' : '', st % 4 === 0 ? 'beat' : '', st % 16 === 0 && st ? 'bar' : ''].join(' ');
        html += `<i data-r="${r}" data-s="${st}" class="${cls}"></i>`;
      }
      html += '</div></div>';
    }
    this.root.innerHTML = html;
    this.now = -1;
  }

  refresh() {
    this.build();
  }

  apply(cell, on, accent) {
    const { track, clip } = this.sel();
    const r = +cell.dataset.r, st = +cell.dataset.s;
    const t = st / 4;
    const i = clip.notes.findIndex((n) => n.p === r && Math.abs(n.t - t) < 1e-3);
    if (on && i < 0) {
      clip.notes.push({ t, d: 0.25, p: r, v: accent ? 1 : 0.85 });
      C.preview(track, r);
    }
    if (!on && i >= 0) clip.notes.splice(i, 1);
    cell.classList.toggle('on', on);
    cell.classList.toggle('acc', on && accent);
    emit('clip', clip.id);
  }

  down(e) {
    const name = e.target.closest('.seq-name');
    if (name) return C.preview(this.sel()?.track, +name.dataset.row);
    const cell = e.target.closest('i[data-s]');
    if (!cell || !this.sel()) return;
    e.preventDefault();
    checkpoint();
    this.paint = !cell.classList.contains('on');
    this.accent = e.shiftKey;
    this.apply(cell, this.paint, this.accent);
    haptic('tick');
    const up = () => {
      window.removeEventListener('pointerup', up);
      this.paint = null;
      changed();
    };
    window.addEventListener('pointerup', up);
  }

  over(e) {
    if (this.paint == null) return;
    const cell = e.target.closest('i[data-s]');
    if (cell && cell.classList.contains('on') !== this.paint) {
      this.apply(cell, this.paint, this.accent);
      haptic('tick');
    }
  }

  setPlayhead(beat, playing) {
    const s = this.sel();
    let st = -1;
    if (s && playing && beat >= s.clip.start && beat < s.clip.start + s.clip.length) {
      const L = s.clip.loopLen;
      st = Math.floor(((((beat - s.clip.start + (s.clip.offset || 0)) % L) + L) % L) * 4);
    }
    if (st === this.now) return;
    this.root.querySelectorAll('i.now').forEach((c) => c.classList.remove('now'));
    if (st >= 0) this.root.querySelectorAll(`i[data-s="${st}"]`).forEach((c) => c.classList.add('now'));
    this.now = st;
  }
}
