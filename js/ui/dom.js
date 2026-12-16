import { icon } from './icons.js';
import { haptic } from './haptics.js';
export function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

// Per-frame updates write only when something changed: rewriting the same text or size still
// costs the browser a style and layout pass, which keeps a phone busy (and warm) for nothing.
export function setText(e, s) {
  if (!e || e.__t === s) return false;
  e.__t = s;
  e.textContent = s;
  return true;
}

// Level meters scale on the GPU (transform) instead of changing height, so they never cause layout.
export function setMeter(e, v) {
  if (!e) return;
  const q = Math.round(Math.max(0, Math.min(1, v)) * 50) / 50;
  if (e.__m === q) return;
  e.__m = q;
  e.style.transform = `scaleY(${q})`;
}

// A playhead the compositor moves by itself. While a song plays, move() starts a linear
// animation (looping between the loop's edges, just like the audio does), and the main thread
// only checks now and then that it still matches the audio clock, re-aiming it after a seek,
// tempo or zoom change. Measured on a slow phone: ~2% CPU instead of ~35% for a frame loop.
export class Glide {
  constructor(...els) {
    this.els = els; // the line, and its head in the ruler: they move as one
    this.anims = [];
    this.plan = null;
    this.x = null;
  }
  cancel() {
    for (const a of this.anims) a.cancel();
    this.anims = [];
    this.plan = null;
  }
  // Stopped: sit at x.
  place(x) {
    if (this.plan) this.cancel();
    if (x !== this.x) {
      this.x = x;
      for (const e of this.els) e.style.transform = `translateX(${x}px)`;
    }
  }
  // Where the running animation has the playhead now (px), or null.
  at() {
    const p = this.plan;
    if (!p) return null;
    const t = this.anims[this.anims.length - 1].currentTime ?? 0;
    if (p.kind === 'line') return p.x0 + Math.min(t, p.ms) * p.v;
    const s = t - p.lead; // 'loop': lead is negative (we joined mid-loop); 'lead': time until the loop
    return s < 0 ? p.x0 + t * p.v : p.a + (s % p.dur) * p.v;
  }
  // Playing: at x now, moving v px/ms, wrapping from loop[1] back to loop[0] if given.
  move(x, v, loop = null) {
    const p = this.plan;
    if (p && Math.abs(p.v - v) < 1e-9 && String(p.loop) === String(loop)) {
      const err = Math.abs(this.at() - x);
      const stale = p.kind === 'line' && (this.anims[0].currentTime ?? 0) > p.ms - 700;
      // small differences come from audio-clock jitter: only re-aim if they persist
      this.off = err > 2.5 ? (this.off || 0) + 1 : 0;
      if (!stale && err < 12 && this.off < 2) return;
    }
    this.off = 0;
    this.cancel();
    this.x = null;
    if (!this.els[0].animate || !(v > 0)) return this.place(x);
    const tr = (px) => ({ transform: `translateX(${px}px)` });
    const go = (frames, opts) => this.els.map((e) => e.animate(frames, opts));
    const t0 = performance.now();
    if (loop && loop[1] > loop[0] && x < loop[1]) {
      const [a, b] = loop;
      const dur = (b - a) / v;
      if (x >= a) {
        const off = (x - a) / v;
        this.anims = go([tr(a), tr(b)], { duration: dur, iterations: Infinity, easing: 'linear' });
        for (const an of this.anims) an.startTime = t0 - off;
        this.plan = { kind: 'loop', v, loop, a, dur, x0: x, lead: -off };
      } else {
        // before the loop: run up to its end, then loop forever (the hand-over is seamless)
        const lead = (b - x) / v;
        const run = go([tr(x), tr(b)], { duration: lead, easing: 'linear' });
        const lp = go([tr(a), tr(b)], { duration: dur, delay: lead, iterations: Infinity, easing: 'linear' });
        this.anims = [...run, ...lp]; // the last one is a loop, which at() reads
        for (const an of this.anims) an.startTime = t0;
        this.plan = { kind: 'lead', v, loop, a, dur, x0: x, lead };
      }
    } else {
      const ms = 8000;
      this.anims = go([tr(x), tr(x + v * ms)], { duration: ms, easing: 'linear', fill: 'forwards' });
      for (const an of this.anims) an.startTime = t0;
      this.plan = { kind: 'line', v, loop, x0: x, ms };
    }
  }
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function toast(msg, type = 'info', ms = 3600) {
  const host = document.getElementById('toast');
  const d = el('div', 'toast-item ' + type);
  const sym = { success: 'check', error: 'alert' }[type];
  if (sym) haptic(type === 'error' ? 'reject' : 'confirm');
  if (sym) { d.innerHTML = icon(sym); d.classList.add('with-icon'); }
  d.append(msg);
  host.append(d);
  while (host.children.length > 2) host.firstChild.remove();
  setTimeout(() => {
    d.classList.add('out');
    setTimeout(() => d.remove(), 300);
  }, ms);
}

export function setupCanvas(cv, w, h) {
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr));
  if (cv.width !== W || cv.height !== H) {
    cv.width = W;
    cv.height = H;
  }
  cv.style.width = w + 'px';
  cv.style.height = h + 'px';
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

export const isTyping = (t) =>
  t && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type)));

// Full-screen progress overlay for long jobs. Returns {progress(0..1), done()}.
let busyDepth = 0;
export function busy(text) {
  const box = document.getElementById('busy');
  const bar = document.getElementById('busy-bar');
  document.getElementById('busy-text').textContent = text;
  bar.style.width = '0%';
  box.hidden = false;
  busyDepth++;
  let closed = false;
  return {
    progress: (p) => (bar.style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%'),
    say: (t) => (document.getElementById('busy-text').textContent = t),
    done: () => {
      if (closed) return;
      closed = true;
      if (--busyDepth <= 0) {
        busyDepth = 0;
        box.hidden = true;
      }
    },
  };
}
