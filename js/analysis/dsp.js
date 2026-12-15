// Offline audio processing on raw channel data: {channels: Float32Array[], sr}.
// Vocal removal / isolation, noise clean-up, time-stretch (keeps pitch), pitch shift,
// pitch correction, and simple clip edits. Pure JS so it runs in browsers, the Android
// WebView and Node tests.
import { pitchTrack, framesToNotes, snapToScale } from './pitch.js';

// Optional progress callback (0..1), set by the worker while a job runs.
let progressCb = null;
export function onProgress(fn) {
  progressCb = fn;
}

// Radix-2 FFT with cached twiddle and bit-reversal tables.
const fftCache = new Map();
function fftTables(n) {
  let t = fftCache.get(n);
  if (!t) {
    const rev = new Uint32Array(n);
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      rev[i] = j;
    }
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      cos[i] = Math.cos((-2 * Math.PI * i) / n);
      sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
    t = { rev, cos, sin };
    fftCache.set(n, t);
  }
  return t;
}
export function fft(re, im) {
  const n = re.length;
  const { rev, cos, sin } = fftTables(n);
  for (let i = 1; i < n; i++) {
    const j = rev[i];
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0, t = 0; k < halfSize; k++, t += step) {
        const a = i + k, b = a + halfSize;
        const tr = re[b] * cos[t] - im[b] * sin[t];
        const ti = re[b] * sin[t] + im[b] * cos[t];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

// ---------- STFT helpers ----------

function hann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

// Calls fn(frameIndex, specs) for every frame where specs[c] = {re, im} for each channel; fn may
// modify the spectra in place; returns resynthesised channels (unless analysisOnly).
// Channels are processed in pairs packed into one complex FFT (two real signals for the price of one).
function stftProcess(channels, N, H, fn, analysisOnly = false) {
  const len = channels[0].length;
  const win = hann(N);
  const frames = Math.ceil((len + N) / H);
  const C = channels.length;
  const outs = analysisOnly ? null : channels.map(() => new Float32Array(len + 2 * N));
  const wsum = new Float32Array(len + 2 * N);
  const specs = channels.map(() => ({ re: new Float64Array(N), im: new Float64Array(N) }));
  const zr = new Float64Array(N), zi = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    const start = f * H - N;
    for (let c = 0; c < C; c += 2) {
      const x = channels[c], y = channels[c + 1];
      for (let i = 0; i < N; i++) {
        const j = start + i;
        const ok = j >= 0 && j < len;
        zr[i] = ok ? x[j] * win[i] : 0;
        zi[i] = ok && y ? y[j] * win[i] : 0;
      }
      fft(zr, zi);
      const A = specs[c], B = specs[c + 1];
      if (!B) {
        A.re.set(zr);
        A.im.set(zi);
        continue;
      }
      // unpack: X[k] = (Z[k] + conj Z[N-k]) / 2,  Y[k] = (Z[k] - conj Z[N-k]) / 2i
      for (let k = 0; k < N; k++) {
        const nk = (N - k) & (N - 1);
        const ar = zr[k], ai = zi[k], br = zr[nk], bi = -zi[nk];
        A.re[k] = 0.5 * (ar + br); A.im[k] = 0.5 * (ai + bi);
        B.re[k] = 0.5 * (ai - bi); B.im[k] = -0.5 * (ar - br);
      }
    }
    fn(f, specs);
    if (progressCb && f % 64 === 0) progressCb(f / frames);
    if (analysisOnly) continue;
    for (let c = 0; c < C; c += 2) {
      const A = specs[c], B = specs[c + 1];
      // pack Z = X + iY, inverse FFT via conjugation; real part -> x, imaginary part -> y
      for (let k = 0; k < N; k++) {
        zr[k] = A.re[k] - (B ? B.im[k] : 0);
        zi[k] = -(A.im[k] + (B ? B.re[k] : 0));
      }
      fft(zr, zi);
      const ox = outs[c], oy = outs[c + 1];
      for (let i = 0; i < N; i++) {
        const j = start + i + N;
        ox[j] += (zr[i] / N) * win[i];
        if (oy) oy[j] -= (zi[i] / N) * win[i];
      }
    }
    for (let i = 0; i < N; i++) wsum[start + i + N] += win[i] * win[i];
  }
  if (analysisOnly) return null;
  return outs.map((o) => {
    const y = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const w = wsum[i + N];
      y[i] = w > 1e-6 ? o[i + N] / w : 0;
    }
    return y;
  });
}

const fftSizeFor = (sr) => (sr > 32000 ? 4096 : 2048);

// ---------- vocal separation ----------

// mode: 'vocals' keeps the lead vocal, 'instrumental' removes it. strength 0..1.
// Stereo: the lead vocal is almost always mixed dead centre, so each frequency bin is scored by
// how identical (same level, same phase) it is in both channels, weighted toward the vocal range.
// Mono: falls back to a gentler vocal-band mask on tonal (sustained) bins.
export function separateVocals({ channels, sr }, mode = 'instrumental', strength = 1) {
  const N = fftSizeFor(sr), H = N / 4;
  const half = N / 2;
  const band = new Float32Array(half + 1);
  for (let k = 0; k <= half; k++) {
    const f = (k * sr) / N;
    // vocal energy lives roughly 120 Hz – 8 kHz; protect bass/kick and the very top
    const lo = 1 / (1 + Math.pow(120 / Math.max(f, 1), 4));
    const hi = 1 / (1 + Math.pow(f / 9000, 3));
    band[k] = lo * hi;
  }
  const prevMask = new Float32Array(half + 1);
  const stereo = channels.length >= 2;
  const src = stereo ? [channels[0], channels[1]] : [channels[0]];
  const out = stftProcess(src, N, H, (f, specs) => {
    for (let k = 0; k <= half; k++) {
      let m;
      if (stereo) {
        const a = specs[0], b = specs[1];
        const lr = a.re[k] * b.re[k] + a.im[k] * b.im[k]; // Re(L·R*)
        const ll = a.re[k] ** 2 + a.im[k] ** 2, rr = b.re[k] ** 2 + b.im[k] ** 2;
        const sim = ll + rr > 1e-12 ? Math.max(0, (2 * lr) / (ll + rr)) : 0;
        m = Math.pow(sim, 6) * band[k];
      } else {
        m = 0.6 * band[k];
      }
      m = 0.6 * m + 0.4 * prevMask[k]; // temporal smoothing reduces "watery" artefacts
      prevMask[k] = m;
      const g = mode === 'vocals' ? m * strength + (1 - strength) : 1 - m * strength;
      for (const s of specs) {
        s.re[k] *= g;
        s.im[k] *= g;
        if (k > 0 && k < half) {
          s.re[N - k] *= g;
          s.im[N - k] *= g;
        }
      }
    }
  });
  if (!stereo) return { channels: [out[0]], sr };
  if (mode === 'vocals') {
    // vocals sit in the middle: collapse to a centred stereo image
    const mid = new Float32Array(out[0].length);
    for (let i = 0; i < mid.length; i++) mid[i] = 0.5 * (out[0][i] + out[1][i]);
    return { channels: [mid, Float32Array.from(mid)], sr };
  }
  return { channels: out, sr };
}

// ---------- noise clean-up ----------

// Spectral noise reduction: learns the noise floor from the quietest moments, then turns each
// frequency down where it is close to that floor. amount 0..1 (1 = strongest).
export function denoise({ channels, sr }, amount = 0.7) {
  const N = fftSizeFor(sr) / 2, H = N / 4, half = N / 2;
  // 1) noise profile from the quietest 10% of frames (mono mix)
  const mono = mixDown(channels);
  const mags = [];
  const energies = [];
  stftProcess([mono], N, H, (f, [s]) => {
    const m = new Float32Array(half + 1);
    let e = 0;
    for (let k = 0; k <= half; k++) {
      m[k] = Math.hypot(s.re[k], s.im[k]);
      e += m[k] * m[k];
    }
    mags.push(m);
    energies.push(e);
  }, true);
  const order = energies.map((e, i) => [e, i]).filter(([e]) => e > 0).sort((a, b) => a[0] - b[0]);
  const take = Math.max(1, Math.floor(order.length * 0.1));
  const noise = new Float32Array(half + 1);
  for (let q = 0; q < take; q++) {
    const m = mags[order[q][1]];
    for (let k = 0; k <= half; k++) noise[k] += m[k] / take;
  }
  // 2) gain per bin with over-subtraction, a floor, and smoothing over time and frequency
  const over = 1.5 + 2.5 * amount;
  const floor = Math.pow(10, (-6 - 24 * amount) / 20);
  const prev = channels.map(() => new Float32Array(half + 1).fill(1));
  const g = new Float32Array(half + 1);
  const out = stftProcess(channels, N, H, (f, specs) => {
    specs.forEach((s, c) => {
      for (let k = 0; k <= half; k++) {
        const mag = Math.hypot(s.re[k], s.im[k]);
        const want = mag > 1e-12 ? Math.max(floor, 1 - (over * noise[k]) / mag) : floor;
        // fast attack (let speech through), slower release (no pumping)
        const p = prev[c][k];
        g[k] = want > p ? 0.5 * want + 0.5 * p : 0.85 * p + 0.15 * want;
        prev[c][k] = g[k];
      }
      for (let k = 0; k <= half; k++) {
        const gk = (g[Math.max(0, k - 1)] + 2 * g[k] + g[Math.min(half, k + 1)]) / 4;
        s.re[k] *= gk;
        s.im[k] *= gk;
        if (k > 0 && k < half) {
          s.re[N - k] *= gk;
          s.im[N - k] *= gk;
        }
      }
    });
  });
  return { channels: out, sr };
}

export function mixDown(channels) {
  if (channels.length === 1) return channels[0];
  const m = new Float32Array(channels[0].length);
  for (const ch of channels) for (let i = 0; i < m.length; i++) m[i] += ch[i] / channels.length;
  return m;
}

// ---------- time-stretch & pitch ----------

// WSOLA: output is `ratio` times as long, pitch unchanged.
export function timeStretch({ channels, sr }, ratio) {
  if (Math.abs(ratio - 1) < 1e-4) return { channels: channels.map((c) => Float32Array.from(c)), sr };
  const len = channels[0].length;
  const W = Math.max(256, Math.round(sr * 0.046) & ~1);
  const Hs = W / 2;
  const Ha = Hs / ratio;
  const tol = Math.round(W / 4);
  const win = hann(W);
  const outLen = Math.ceil(len * ratio);
  const outs = channels.map(() => new Float32Array(outLen + W));
  const wsum = new Float32Array(outLen + W);
  const mono = mixDown(channels);
  const at = (i) => (i >= 0 && i < len ? mono[i] : 0);
  let prevPos = 0;
  for (let k = 0; k * Hs < outLen; k++) {
    const nominal = Math.round(k * Ha);
    let pos = nominal;
    if (k > 0) {
      // find the input position whose start best continues the previous grain
      const target = prevPos + Hs;
      const score = (cand, stride) => {
        let s = 0;
        for (let j = 0; j < W; j += stride) s += at(target + j) * at(cand + j);
        return s;
      };
      // coarse search, then refine around the best match
      let best = -Infinity;
      for (let d = -tol; d <= tol; d += 8) {
        const cand = nominal + d;
        if (cand < 0) continue;
        const sc = score(cand, 8);
        if (sc > best) { best = sc; pos = cand; }
      }
      const c0 = pos;
      best = -Infinity;
      for (let d = -7; d <= 7; d++) {
        const cand = c0 + d;
        if (cand < 0) continue;
        const sc = score(cand, 4);
        if (sc > best) { best = sc; pos = cand; }
      }
    }
    const o0 = k * Hs;
    channels.forEach((x, c) => {
      const o = outs[c];
      for (let j = 0; j < W; j++) {
        const i = pos + j;
        if (i >= 0 && i < len) o[o0 + j] += x[i] * win[j];
      }
    });
    for (let j = 0; j < W; j++) wsum[o0 + j] += win[j];
    prevPos = pos;
    if (progressCb && k % 256 === 0) progressCb((k * Hs) / outLen);
  }
  return {
    channels: outs.map((o) => {
      const y = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) y[i] = wsum[i] > 1e-3 ? o[i] / wsum[i] : 0;
      return y;
    }),
    sr,
  };
}

function resample(x, factor, outLen) {
  // read x `factor` times faster (factor > 1 raises pitch)
  const y = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const p = i * factor;
    const j = Math.floor(p);
    const f = p - j;
    y[i] = (x[j] ?? 0) * (1 - f) + (x[j + 1] ?? 0) * f;
  }
  return y;
}

// Shift pitch by `semitones`, keeping the length.
export function pitchShift(data, semitones) {
  if (!semitones) return { channels: data.channels.map((c) => Float32Array.from(c)), sr: data.sr };
  const f = Math.pow(2, semitones / 12);
  const len = data.channels[0].length;
  const st = timeStretch(data, f);
  return { channels: st.channels.map((c) => resample(c, f, len)), sr: data.sr };
}

// Auto-tune: nudge each sung note to the nearest note of the key (or semitone if no key).
// amount 0..1 = how far toward the target pitch.
export function pitchCorrect(data, key = null, amount = 1) {
  const { channels, sr } = data;
  const mono = mixDown(channels);
  const { frames, hop } = pitchTrack(mono, sr);
  const notes = framesToNotes(frames, hop, { minDur: 0.06 });
  const len = mono.length;
  const outs = channels.map((c) => Float32Array.from(c));
  const fade = Math.round(sr * 0.012);
  for (const n of notes) {
    // measured (un-tuned) pitch of this note
    const fs = frames.filter((fr) => fr.t >= n.t && fr.t < n.t + n.d && fr.f0 > 0).map((fr) => 69 + 12 * Math.log2(fr.f0 / 440));
    if (fs.length < 3) continue;
    fs.sort((a, b) => a - b);
    const actual = fs[fs.length >> 1];
    let target = Math.round(actual);
    if (key) target = snapToScale(target, key);
    const shift = (target - actual) * amount;
    if (Math.abs(shift) < 0.08) continue;
    const i0 = Math.max(0, Math.round(n.t * sr) - fade);
    const i1 = Math.min(len, Math.round((n.t + n.d) * sr) + fade);
    if (i1 - i0 < fade * 4) continue;
    const seg = pitchShift({ channels: channels.map((c) => c.subarray(i0, i1)), sr }, shift);
    seg.channels.forEach((s, c) => {
      for (let i = 0; i < s.length; i++) {
        const w = Math.min(1, i / fade, (s.length - 1 - i) / fade);
        outs[c][i0 + i] = outs[c][i0 + i] * (1 - w) + s[i] * w;
      }
    });
  }
  return { channels: outs, sr, corrected: notes.length };
}

// ---------- simple edits ----------

export function normalize({ channels, sr }, target = 0.89) {
  let peak = 0;
  for (const c of channels) for (const v of c) peak = Math.max(peak, Math.abs(v));
  const g = peak > 1e-6 ? target / peak : 1;
  return { channels: channels.map((c) => c.map((v) => v * g)), sr };
}

export function reverse({ channels, sr }) {
  return { channels: channels.map((c) => Float32Array.from(c).reverse()), sr };
}

export function fade({ channels, sr }, inSec = 0, outSec = 0) {
  const len = channels[0].length;
  const a = Math.round(inSec * sr), b = Math.round(outSec * sr);
  return {
    channels: channels.map((c) => {
      const y = Float32Array.from(c);
      for (let i = 0; i < a && i < len; i++) y[i] *= i / a;
      for (let i = 0; i < b && i < len; i++) y[len - 1 - i] *= i / b;
      return y;
    }),
    sr,
  };
}
