// Piano-roll note editor for instrument clips.
import { store, selection, checkpoint, changed, emit } from '../state.js';
import { midiName } from '../analysis/pitch.js';
import { setupCanvas, el, Glide } from './dom.js';
import * as C from '../controller.js';
import { paint } from './theme.js';

const BLACK = new Set([1, 3, 6, 8, 10]);

export class PianoRoll {
  constructor(host) {
    this.lo = 24;
    this.hi = 108;
    this.rowH = 12;
    this.kw = 46;
    this.lastLen = 1;
    this.sc = el('div', 'roll-scroll');
    this.cv = el('canvas', 'roll');
    this.ph = el('div', 'roll-ph');
    this.sc.append(this.cv, this.ph);
    host.append(this.sc, el('div', 'ed-hint', 'Click to add a note • drag to move • drag its end to resize • click a note (or right-click) to delete'));
    this.cv.addEventListener('pointerdown', (e) => this.down(e));
    this.cv.addEventListener('contextmenu', (e) => e.preventDefault());
    this.centered = false;
    this.ro = new ResizeObserver(() => {
      this.draw();
      this.center();
    });
    this.ro.observe(this.sc);
    this.draw();
    this.center();
  }

  // scroll so the clip's notes are in view (once the panel is visible)
  center() {
    if (this.centered || !this.sc.clientHeight) return;
    this.centered = true;
    const { clip } = selection();
    const ps = clip?.notes?.map((n) => n.p) || [];
    const mid = ps.length ? (Math.min(...ps) + Math.max(...ps)) / 2 : 62;
    this.sc.scrollTop = (this.hi - mid) * this.rowH - this.sc.clientHeight / 2;
  }

  destroy() {
    this.ro.disconnect();
  }

  sel() {
    const s = selection();
    return s.clip && s.track?.kind === 'synth' ? s : null;
  }

  draw() {
    const s = this.sel();
    if (!s) return;
    const { track, clip } = s;
    const L = clip.loopLen;
    const avail = this.sc.clientWidth || 600;
    this.ppb = Math.max(24, (avail - this.kw - 2) / L);
    const W = Math.ceil(this.kw + L * this.ppb);
    const H = (this.hi - this.lo) * this.rowH;
    const g = setupCanvas(this.cv, W, H);
    const rh = this.rowH, kw = this.kw, P = this.ppb;
    g.font = '9px Inter, system-ui, sans-serif';
    g.textBaseline = 'middle';
    for (let p = this.lo; p < this.hi; p++) {
      const y = (this.hi - 1 - p) * rh;
      const black = BLACK.has(p % 12);
      g.fillStyle = black ? paint.rollBlack : paint.rollWhite;
      g.fillRect(kw, y, W - kw, rh);
      g.fillStyle = black ? '#26283a' : '#d9dbe6';
      g.fillRect(0, y, kw - 2, rh - 1);
      if (p % 12 === 0) {
        g.fillStyle = paint.octave;
        g.fillText(midiName(p), 4, y + rh / 2);
        g.fillStyle = paint.line2;
        g.fillRect(kw, y + rh - 1, W - kw, 1);
      }
    }
    const grid = store.ui.snap && store.ui.snap <= 1 ? store.ui.snap : 0.25;
    const bpb = store.project.beatsPerBar;
    for (let b = 0; b <= L + 1e-9; b += grid) {
      const x = Math.round(kw + b * P) + 0.5;
      const isBar = Math.abs(b / bpb - Math.round(b / bpb)) < 1e-6;
      const isBeat = Math.abs(b - Math.round(b)) < 1e-6;
      g.strokeStyle = isBar ? paint.gridBar : isBeat ? paint.gridBeat : paint.gridSub;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, H);
      g.stroke();
    }
    for (const n of clip.notes) {
      if (n.t >= L || n.p < this.lo || n.p >= this.hi) continue;
      const x = kw + n.t * P, y = (this.hi - 1 - n.p) * rh;
      const w = Math.max(3, Math.min(n.d, L - n.t) * P - 1);
      g.globalAlpha = 0.55 + 0.45 * (n.v ?? 0.8);
      g.fillStyle = track.color;
      g.fillRect(x, y + 1, w, rh - 2);
      g.globalAlpha = 1;
      g.strokeStyle = paint.light ? 'rgba(0,0,0,.28)' : 'rgba(0,0,0,.5)';
      g.strokeRect(x + 0.5, y + 1.5, w - 1, rh - 3);
    }
    this.ph.style.height = H + 'px';
  }

  setPlayhead(beat, playing) {
    const s = this.sel();
    const on = !!s && playing && beat >= s.clip.start && beat < s.clip.start + s.clip.length;
    if (on !== this.phOn) {
      this.phOn = on;
      this.ph.style.display = on ? 'block' : 'none';
    }
    if (!on) return this.glide?.place(0);
    const L = s.clip.loopLen;
    const pos = ((((beat - s.clip.start + (s.clip.offset || 0)) % L) + L) % L);
    // the compositor moves it, wrapping each time the clip's pattern repeats
    this.glide ||= new Glide(this.ph);
    this.glide.move(this.kw + pos * this.ppb, (this.ppb * store.project.bpm) / 60000, [this.kw, this.kw + L * this.ppb]);
  }

  hit(clip, b, p) {
    const slack = 3 / this.ppb;
    for (let i = clip.notes.length - 1; i >= 0; i--) {
      const n = clip.notes[i];
      if (n.p === p && b >= n.t - slack && b < n.t + n.d + slack) return n;
    }
    return null;
  }

  down(e) {
    const s = this.sel();
    if (!s) return;
    const { track, clip } = s;
    const r = this.cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const p = this.hi - 1 - Math.floor(y / this.rowH);
    if (x < this.kw) {
      C.preview(track, p);
      const y0 = e.clientY, top0 = this.sc.scrollTop;
      const mv = (ev) => (this.sc.scrollTop = top0 - (ev.clientY - y0));
      const up = () => {
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      return;
    }
    e.preventDefault();
    const L = clip.loopLen;
    const grid = store.ui.snap && store.ui.snap <= 1 ? store.ui.snap : 0.25;
    const b = (x - this.kw) / this.ppb;
    let n = this.hit(clip, b, p);
    if (n && e.button === 2) {
      checkpoint();
      clip.notes.splice(clip.notes.indexOf(n), 1);
      return this.commit(clip);
    }
    if (e.button !== 0) return;
    let mode, orig, moved = false;
    if (n) {
      const endX = this.kw + (n.t + n.d) * this.ppb;
      mode = endX - x < 6 ? 'resize' : 'move';
      orig = { ...n };
    } else {
      checkpoint();
      const t = Math.min(Math.floor(b / grid) * grid, L - grid);
      n = { t, d: Math.min(this.lastLen, L - t), p, v: 0.8 };
      clip.notes.push(n);
      C.preview(track, p, 0.3);
      mode = 'resize-new';
      orig = { ...n };
      moved = true;
      this.draw();
      emit('clip', clip.id);
    }
    const x0 = e.clientX, y0 = e.clientY;
    const mv = (ev) => {
      if (!moved) {
        if (Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return;
        moved = true;
        checkpoint();
      }
      const rr = this.cv.getBoundingClientRect();
      const bb = (ev.clientX - rr.left - this.kw) / this.ppb;
      const pp = this.hi - 1 - Math.floor((ev.clientY - rr.top) / this.rowH);
      if (mode === 'move') {
        const dt = Math.round((bb - b) / grid) * grid;
        n.t = Math.max(0, Math.min(L - grid, orig.t + dt));
        const np = Math.max(this.lo, Math.min(this.hi - 1, orig.p + (pp - p)));
        if (np !== n.p) {
          n.p = np;
          C.preview(track, np, 0.2);
        }
      } else {
        n.d = Math.max(grid, Math.min(L - n.t, Math.round((bb - n.t) / grid) * grid));
        if (bb - n.t < grid) n.d = grid;
      }
      this.draw();
      emit('clip', clip.id);
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      if (!moved && mode === 'move') {
        // plain click on a note deletes it
        checkpoint();
        clip.notes.splice(clip.notes.indexOf(n), 1);
      } else if (mode !== 'move') this.lastLen = n.d;
      this.commit(clip);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  commit() {
    changed();
  }
}
