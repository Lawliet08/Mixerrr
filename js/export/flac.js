// FLAC encoder: fixed and LPC prediction, stereo decorrelation, partitioned Rice coding,
// MD5 of the audio, song details and cover art. Lossless: decoding gives back exactly the
// same samples a 16/24-bit WAV export of the same mix would hold.

import { BitWriter, Bytes, MD5, crc8, crc16, quantize, tick } from './bytes.js';
import { vorbisComments, pictureBody } from './tags.js';

const BLOCK = 4096;
const MAX_LPC = 8;
const MAX_PORDER = 8;

const zig = (r) => (r >= 0 ? 2 * r : -2 * r - 1);

// Cheapest Rice partitioning for residual r (first `order` values are warm-up, not coded).
function ricePlan(r, n, order) {
  let maxP = 0;
  while (maxP < MAX_PORDER && n % (1 << (maxP + 1)) === 0 && n >> (maxP + 1) > order) maxP++;
  const parts = 1 << maxP, len = n >> maxP;
  const sums = new Float64Array(parts);
  for (let p = 0; p < parts; p++) {
    let s = 0;
    for (let i = p === 0 ? order : p * len, e = (p + 1) * len; i < e; i++) s += zig(r[i]);
    sums[p] = s;
  }
  let best = null;
  let cur = sums;
  for (let po = maxP; po >= 0; po--) {
    const np = 1 << po, plen = n >> po;
    const ks = new Uint8Array(np);
    let bits = 0, kmax = 0;
    for (let p = 0; p < np; p++) {
      const cnt = plen - (p === 0 ? order : 0);
      const s = cur[p];
      let k = cnt > 0 && s > cnt ? Math.floor(Math.log2(s / cnt)) : 0;
      let bestB = Infinity, bestK = 0;
      for (let kk = Math.max(0, k - 1); kk <= Math.min(30, k + 1); kk++) {
        const b = cnt * (kk + 1) + Math.max(0, s / 2 ** kk - cnt / 2);
        if (b < bestB) (bestB = b), (bestK = kk);
      }
      ks[p] = bestK;
      kmax = Math.max(kmax, bestK);
      bits += bestB;
    }
    const method = kmax > 14 ? 1 : 0;
    bits += 6 + np * (method ? 5 : 4);
    if (!best || bits < best.bits) best = { bits, po, ks, method };
    if (po > 0) {
      const nx = new Float64Array(np >> 1);
      for (let p = 0; p < nx.length; p++) nx[p] = cur[2 * p] + cur[2 * p + 1];
      cur = nx;
    }
  }
  return best;
}

function fixedResidual(x, n, order) {
  const r = new Float64Array(n);
  for (let i = 0; i < order; i++) r[i] = 0;
  for (let i = order; i < n; i++) {
    switch (order) {
      case 0: r[i] = x[i]; break;
      case 1: r[i] = x[i] - x[i - 1]; break;
      case 2: r[i] = x[i] - 2 * x[i - 1] + x[i - 2]; break;
      case 3: r[i] = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3]; break;
      default: r[i] = x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
    }
  }
  return r;
}

// Quantized LPC coefficients via a Tukey window, autocorrelation and Levinson-Durbin.
function lpcCoefs(x, n, order, precision) {
  const w = new Float64Array(n);
  const taper = Math.max(1, Math.floor(n * 0.25));
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < taper) g = 0.5 - 0.5 * Math.cos((Math.PI * i) / taper);
    else if (i >= n - taper) g = 0.5 - 0.5 * Math.cos((Math.PI * (n - 1 - i)) / taper);
    w[i] = x[i] * g;
  }
  const R = new Float64Array(order + 1);
  for (let l = 0; l <= order; l++) {
    let s = 0;
    for (let i = l; i < n; i++) s += w[i] * w[i - l];
    R[l] = s;
  }
  if (!(R[0] > 0)) return null;
  R[0] *= 1 + 1e-10;
  let lp = new Float64Array(order + 1);
  let E = R[0];
  for (let m = 1; m <= order; m++) {
    let acc = R[m];
    for (let j = 1; j < m; j++) acc -= lp[j] * R[m - j];
    const k = acc / E;
    const nl = lp.slice();
    nl[m] = k;
    for (let j = 1; j < m; j++) nl[j] = lp[j] - k * lp[m - j];
    lp = nl;
    E *= 1 - k * k;
    if (!(E > 0)) return null;
  }
  let cmax = 0;
  for (let j = 1; j <= order; j++) cmax = Math.max(cmax, Math.abs(lp[j]));
  if (!(cmax > 0)) return null;
  const e = Math.floor(Math.log2(cmax)) + 1;
  let shift = precision - 1 - e;
  if (shift < 0) return null;
  shift = Math.min(15, shift);
  const qmax = 2 ** (precision - 1) - 1, qmin = -qmax - 1;
  const q = new Int32Array(order);
  let err = 0;
  for (let j = 0; j < order; j++) {
    err += lp[j + 1] * 2 ** shift;
    let v = Math.round(err);
    v = Math.max(qmin, Math.min(qmax, v));
    q[j] = v;
    err -= v;
  }
  return { q, shift, precision };
}

function lpcResidual(x, n, c) {
  const { q, shift } = c;
  const order = q.length, div = 2 ** shift;
  const r = new Float64Array(n);
  for (let i = order; i < n; i++) {
    let s = 0;
    for (let j = 0; j < order; j++) s += q[j] * x[i - 1 - j];
    r[i] = x[i] - Math.floor(s / div);
  }
  return r;
}

// Choose the cheapest way to code one channel of one block.
function plan(x, n, bps) {
  let same = true;
  for (let i = 1; i < n && same; i++) same = x[i] === x[0];
  if (same) return { type: 'const', bits: 8 + bps };
  let best = { type: 'verbatim', bits: 8 + n * bps };
  for (let order = 0; order <= Math.min(4, n - 1); order++) {
    const r = fixedResidual(x, n, order);
    const rp = ricePlan(r, n, order);
    const bits = 8 + order * bps + rp.bits;
    if (bits < best.bits) best = { type: 'fixed', order, r, rp, bits };
  }
  const order = Math.min(MAX_LPC, n - 1);
  if (order >= 1 && n > 32) {
    const c = lpcCoefs(x, n, order, bps <= 17 ? 14 : 15);
    if (c) {
      const r = lpcResidual(x, n, c);
      const rp = ricePlan(r, n, order);
      const bits = 8 + order * bps + 9 + order * c.precision + rp.bits;
      if (bits < best.bits) best = { type: 'lpc', order, c, r, rp, bits };
    }
  }
  return best;
}

function writeSub(bw, x, n, bps, pl) {
  bw.w(0, 1);
  if (pl.type === 'const') {
    bw.w(0, 6), bw.w(0, 1), bw.s(x[0], bps);
    return;
  }
  if (pl.type === 'verbatim') {
    bw.w(1, 6), bw.w(0, 1);
    for (let i = 0; i < n; i++) bw.s(x[i], bps);
    return;
  }
  const { order, r, rp } = pl;
  bw.w(pl.type === 'fixed' ? 8 + order : 32 + order - 1, 6);
  bw.w(0, 1);
  for (let i = 0; i < order; i++) bw.s(x[i], bps);
  if (pl.type === 'lpc') {
    const { q, shift, precision } = pl.c;
    bw.w(precision - 1, 4);
    bw.s(shift, 5);
    for (let j = 0; j < order; j++) bw.s(q[j], precision);
  }
  bw.w(rp.method, 2);
  bw.w(rp.po, 4);
  const np = 1 << rp.po, plen = n >> rp.po, kb = rp.method ? 5 : 4;
  for (let p = 0; p < np; p++) {
    const k = rp.ks[p];
    bw.w(k, kb);
    for (let i = p === 0 ? order : p * plen, e = (p + 1) * plen; i < e; i++) bw.rice(zig(r[i]), k);
  }
}

function utf8Num(bw, v) {
  if (v < 0x80) return bw.w(v, 8);
  const bytes = [];
  let lim = 0x3f, lead = 0x80;
  while (v > lim) {
    bytes.unshift(0x80 | (v & 0x3f));
    v = Math.floor(v / 64);
    lead = (lead >> 1) | 0x80;
    lim >>= 1;
  }
  bw.w(lead | v, 8);
  for (const b of bytes) bw.w(b, 8);
}

const SR_CODES = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 };
const BPS_CODES = { 8: 1, 12: 2, 16: 4, 20: 5, 24: 6, 32: 7 };

/**
 * channels: Float32Array[] (1 or 2), sr, bits 16|24.
 * Returns Uint8Array of the .flac file.
 */
export async function encodeFlac(channels, sr, { bits = 16, meta = null, onProgress = null } = {}) {
  const nch = channels.length, total = channels[0].length;
  const ints = channels.map((x) => quantize(x, bits));
  const md5 = new MD5();
  const bw = new BitWriter(Math.max(1 << 16, total * nch * 2));
  let minF = Infinity, maxF = 0;
  const nBlocks = Math.ceil(total / BLOCK);
  const pcm = new Uint8Array(BLOCK * nch * (bits / 8));

  for (let f = 0; f < nBlocks; f++) {
    const s0 = f * BLOCK, n = Math.min(BLOCK, total - s0);
    const xs = ints.map((x) => x.subarray(s0, s0 + n));

    // MD5 over interleaved little-endian samples
    let o = 0;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nch; c++) {
        const v = xs[c][i];
        pcm[o++] = v & 255;
        pcm[o++] = (v >> 8) & 255;
        if (bits === 24) pcm[o++] = (v >> 16) & 255;
      }
    }
    md5.update(pcm.subarray(0, o));

    let assign, subs;
    if (nch === 2) {
      const [L, R] = xs;
      const M = new Int32Array(n), S = new Int32Array(n);
      for (let i = 0; i < n; i++) (M[i] = (L[i] + R[i]) >> 1), (S[i] = L[i] - R[i]);
      const pL = plan(L, n, bits), pR = plan(R, n, bits), pM = plan(M, n, bits), pS = plan(S, n, bits + 1);
      const opts = [
        [1, [[L, bits, pL], [R, bits, pR]], pL.bits + pR.bits],
        [8, [[L, bits, pL], [S, bits + 1, pS]], pL.bits + pS.bits],
        [9, [[S, bits + 1, pS], [R, bits, pR]], pS.bits + pR.bits],
        [10, [[M, bits, pM], [S, bits + 1, pS]], pM.bits + pS.bits],
      ];
      opts.sort((a, b) => a[2] - b[2]);
      [assign, subs] = opts[0];
    } else {
      assign = nch - 1;
      subs = xs.map((x) => [x, bits, plan(x, n, bits)]);
    }

    const start = bw.n;
    bw.w(0x3ffe, 14), bw.w(0, 1), bw.w(0, 1);
    const bsCode = n === 4096 ? 12 : n <= 256 ? 6 : 7;
    bw.w(bsCode, 4);
    bw.w(SR_CODES[sr] || 0, 4);
    bw.w(assign, 4);
    bw.w(BPS_CODES[bits], 3);
    bw.w(0, 1);
    utf8Num(bw, f);
    if (bsCode === 6) bw.w(n - 1, 8);
    else if (bsCode === 7) bw.w(n - 1, 16);
    bw.w(crc8(bw.b, start, bw.n), 8);
    for (const [x, b, pl] of subs) writeSub(bw, x, n, b, pl);
    bw.align();
    bw.w(crc16(bw.b, start, bw.n), 16);
    const size = bw.n - start;
    minF = Math.min(minF, size);
    maxF = Math.max(maxF, size);

    if (f % 32 === 31) {
      onProgress?.(f / nBlocks);
      await tick();
    }
  }
  const frames = bw.out();

  // header + metadata blocks
  const h = new Bytes(8192).ascii('fLaC');
  const blocks = [];
  const si = new Bytes(34);
  const bs = Math.min(BLOCK, total);
  si.u16(bs).u16(bs).u24(minF === Infinity ? 0 : minF).u24(maxF);
  // 20 bits sr, 3 bits ch-1, 5 bits bps-1, 36 bits total samples
  const sb = new BitWriter(16);
  sb.w(sr, 20), sb.w(nch - 1, 3), sb.w(bits - 1, 5), sb.w(total, 36);
  si.bytes(sb.out());
  si.bytes(md5.digest());
  blocks.push([0, si.out()]);
  if (meta) {
    blocks.push([4, vorbisComments(meta)]);
    if (meta.cover) blocks.push([6, pictureBody(meta.cover)]);
  }
  blocks.forEach(([type, body], i) => {
    h.u8((i === blocks.length - 1 ? 0x80 : 0) | type).u24(body.length).bytes(body);
  });
  const out = new Uint8Array(h.n + frames.length);
  out.set(h.out(), 0);
  out.set(frames, h.n);
  onProgress?.(1);
  return out;
}
