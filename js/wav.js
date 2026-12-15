// WAV encoder for an AudioBuffer-like object: 16- or 24-bit PCM, or 32-bit float.
import { quantize } from './export/bytes.js';
import { riffInfo, id3 } from './export/tags.js';

export function encodeWavBytes(buf, { bits = 16, meta = null } = {}) {
  const ch = buf.numberOfChannels, sr = buf.sampleRate, n = buf.length;
  const float = bits === 32;
  const bps = bits / 8;
  const dataLen = n * ch * bps;
  // song details twice: RIFF INFO (Windows, DAWs) and an "id3 " chunk (music players; carries the cover)
  const info0 = meta ? riffInfo(meta) : new Uint8Array(0);
  const tag = meta ? id3(meta) : null;
  const info = tag ? new Uint8Array(info0.length + 8 + tag.length + (tag.length & 1)) : info0;
  if (tag) {
    info.set(info0, 0);
    const o2 = info0.length;
    info.set([0x69, 0x64, 0x33, 0x20], o2);
    new DataView(info.buffer).setUint32(o2 + 4, tag.length, true);
    info.set(tag, o2 + 8);
  }
  const fmtLen = float ? 18 : 16;
  const fact = float ? 12 : 0;
  const total = 12 + 8 + fmtLen + fact + 8 + dataLen + (dataLen & 1) + info.length;
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  let o = 0;
  const str = (s) => {
    for (let i = 0; i < s.length; i++) out[o++] = s.charCodeAt(i);
  };
  str('RIFF');
  v.setUint32(o, total - 8, true), (o += 4);
  str('WAVE');
  str('fmt ');
  v.setUint32(o, fmtLen, true), (o += 4);
  v.setUint16(o, float ? 3 : 1, true), (o += 2);
  v.setUint16(o, ch, true), (o += 2);
  v.setUint32(o, sr, true), (o += 4);
  v.setUint32(o, sr * ch * bps, true), (o += 4);
  v.setUint16(o, ch * bps, true), (o += 2);
  v.setUint16(o, bits, true), (o += 2);
  if (float) {
    v.setUint16(o, 0, true), (o += 2);
    str('fact');
    v.setUint32(o, 4, true), (o += 4);
    v.setUint32(o, n, true), (o += 4);
  }
  str('data');
  v.setUint32(o, dataLen, true), (o += 4);
  const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  if (float) {
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) v.setFloat32(o, chans[c][i], true), (o += 4);
  } else {
    const q = chans.map((x) => quantize(x, bits));
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < ch; c++) {
        const s = q[c][i];
        out[o++] = s & 255;
        out[o++] = (s >> 8) & 255;
        if (bps === 3) out[o++] = (s >> 16) & 255;
      }
    }
  }
  if (dataLen & 1) o++;
  out.set(info, o);
  return out;
}

export function encodeWav(buf, opts) {
  return new Blob([encodeWavBytes(buf, opts)], { type: 'audio/wav' });
}
