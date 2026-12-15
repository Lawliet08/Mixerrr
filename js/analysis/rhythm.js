// Tempo detection and beatbox -> drum hits.

export function energyEnvelope(x, sr, hopSec = 0.005, winSec = 0.02) {
  const H = Math.max(1, Math.round(hopSec * sr));
  const W = Math.max(H, Math.round(winSec * sr));
  const n = Math.max(0, Math.floor((x.length - W) / H) + 1);
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let e = 0;
    const s = i * H;
    for (let j = 0; j < W; j++) e += x[s + j] * x[s + j];
    env[i] = Math.sqrt(e / W);
  }
  return env;
}

// Estimate tempo (BPM) of a piece of audio, or null if no clear pulse.
export function detectBpm(x, sr, { min = 60, max = 190 } = {}) {
  const hop = 0.005, rate = 1 / hop;
  const maxLen = Math.min(x.length, sr * 90);
  const env = energyEnvelope(x.subarray ? x.subarray(0, maxLen) : x.slice(0, maxLen), sr, hop, 0.02);
  const n = env.length;
  if (n < rate * 3) return null;
  const o = new Float32Array(n);
  let prev = Math.log(1e-4 + env[0]);
  for (let i = 1; i < n; i++) {
    const l = Math.log(1e-4 + env[i]);
    o[i] = Math.max(0, l - prev);
    prev = l;
  }
  // smooth so onsets that fall between integer lags still correlate
  const sm = new Float32Array(n);
  const K = [1, 2, 3, 4, 3, 2, 1];
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < K.length; k++) s += (o[i + k - 3] || 0) * K[k];
    sm[i] = s / 16;
  }
  o.set(sm);
  let mean = 0;
  for (const v of o) mean += v;
  mean /= n;
  for (let i = 0; i < n; i++) o[i] -= mean;

  const lagMin = Math.floor((rate * 60) / max);
  const lagMax = Math.ceil((rate * 60) / min);
  let best = -Infinity, bestLag = -1;
  for (let L = lagMin; L <= lagMax; L++) {
    let s = 0;
    for (let i = 0; i + L < n; i++) s += o[i] * o[i + L];
    s /= n - L;
    const bpm = (rate * 60) / L;
    const w = Math.exp(-0.5 * (Math.log2(bpm / 115) / 1.0) ** 2);
    const sc = s * w;
    if (sc > best) { best = sc; bestLag = L; }
  }
  if (!(best > 0)) return null;

  // refine with a comb over several periods
  const interp = (pos) => {
    const i = Math.floor(pos);
    if (i + 1 >= n) return 0;
    const f = pos - i;
    return o[i] * (1 - f) + o[i + 1] * f;
  };
  const coarse = (rate * 60) / bestLag;
  let rb = coarse, rs = -Infinity;
  for (let b = coarse * 0.97; b <= coarse * 1.03; b += 0.02) {
    const period = (rate * 60) / b;
    let s = 0;
    for (let k = 1; k <= 4; k++) for (let i = 0; i + k * period < n; i += 1) s += o[i] * interp(i + k * period);
    if (s > rs) { rs = s; rb = b; }
  }
  return Math.round(rb * 10) / 10;
}

export function detectOnsets(x, sr) {
  const hop = 0.005;
  const env = energyEnvelope(x, sr, hop, 0.01);
  let peak = 0;
  for (const v of env) peak = Math.max(peak, v);
  if (peak < 0.01) return [];
  const gate = Math.max(0.01, peak * 0.12);
  const flux = new Float32Array(env.length);
  for (let i = 2; i < env.length; i++) flux[i] = Math.max(0, env[i] - env[i - 2]);
  const out = [];
  const minGap = Math.round(0.07 / hop);
  let last = -Infinity;
  for (let i = 2; i < env.length; i++) {
    if (flux[i] < peak * 0.06) continue;
    let isMax = true;
    for (let k = -4; k <= 4; k++) if (flux[i + k] > flux[i]) { isMax = false; break; }
    if (!isMax) continue;
    let amp = 0;
    for (let k = 0; k < 12 && i + k < env.length; k++) amp = Math.max(amp, env[i + k]);
    if (amp < gate || i - last < minGap) continue;
    let s = i;
    while (s > 0 && env[s - 1] > amp * 0.2 && i - s < 8) s--;
    out.push({ t: s * hop, i: Math.round(s * hop * sr), amp });
    last = i;
  }
  return out;
}

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k], ai = im[i + k];
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br; im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br; im[i + k + len / 2] = ai - bi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

export function spectralCentroid(x, sr, start, n = 1024) {
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = x[start + i] || 0;
    re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  fft(re, im);
  let num = 0, den = 0;
  for (let k = 1; k < n / 2; k++) {
    const mag = Math.hypot(re[k], im[k]);
    num += ((k * sr) / n) * mag;
    den += mag;
  }
  return den > 0 ? num / den : 0;
}

// 0 = kick, 1 = snare, 3 = closed hat.
// Sounds are grouped by brightness (spectral centroid): we split the sorted centroids at the
// biggest gaps, so it adapts to each person's voice and mic.
export function classifyHits(cents) {
  const abs = (c) => (c < 900 ? 0 : c > 7000 ? 3 : 1);
  if (cents.length < 3) return cents.map(abs);
  const logs = cents.map((c) => Math.log(Math.max(1, c)));
  const sorted = [...logs].sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < sorted.length; i++) gaps.push({ at: (sorted[i] + sorted[i - 1]) / 2, size: sorted[i] - sorted[i - 1] });
  const splits = gaps.filter((g) => g.size > Math.log(1.5)).sort((a, b) => b.size - a.size).slice(0, 2).map((g) => g.at).sort((a, b) => a - b);
  if (!splits.length) return cents.map(abs);
  const group = (v) => splits.filter((s) => v > s).length;
  if (splits.length === 2) return logs.map((v) => [0, 1, 3][group(v)]);
  // two groups: decide what each one is from its average brightness
  const label = [0, 1].map((g) => {
    const mem = cents.filter((_, i) => group(logs[i]) === g);
    const m = Math.exp(mem.reduce((s, c) => s + Math.log(Math.max(1, c)), 0) / mem.length);
    return g === 0 ? (m < 1200 ? 0 : 1) : m > 4500 ? 3 : 1;
  });
  return logs.map((v) => label[group(v)]);
}

export function beatboxToDrums(x, sr, { secPerBeat, grid = 0.25 } = {}) {
  const onsets = detectOnsets(x, sr);
  if (!onsets.length) return [];
  const n = sr > 32000 ? 2048 : 1024;
  const cents = onsets.map((o) => spectralCentroid(x, sr, o.i, n));
  const labels = classifyHits(cents);
  const maxAmp = Math.max(...onsets.map((o) => o.amp));
  const seen = new Set();
  const notes = [];
  onsets.forEach((o, i) => {
    let t = o.t / secPerBeat;
    if (grid) t = Math.round(t / grid) * grid;
    const key = `${t}:${labels[i]}`;
    if (seen.has(key)) return;
    seen.add(key);
    notes.push({ t, d: 0.25, p: labels[i], v: Math.min(1, 0.55 + (0.45 * o.amp) / maxAmp) });
  });
  return notes;
}
