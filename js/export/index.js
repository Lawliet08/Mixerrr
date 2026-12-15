// Export formats: what each one offers, and turning a rendered AudioBuffer into file bytes.

import { encodeWavBytes } from '../wav.js';
import { encodeFlac } from './flac.js';
import { encodeMp3, encodeOgg } from './lossy.js';
import { encodeM4a, aacSupport } from './m4a.js';

// q: quality choices [value, label]; rates: sample rates offered; def: default quality
export const FORMATS = {
  wav: { label: 'WAV', ext: 'wav', mime: 'audio/wav', blurb: 'Studio master, uncompressed', q: [[16, '16-bit'], [24, '24-bit'], [32, '32-bit float']], def: 24, rates: [44100, 48000, 96000] },
  mp3: { label: 'MP3', ext: 'mp3', mime: 'audio/mpeg', blurb: 'Plays everywhere', q: [[128, '128 kbps'], [192, '192 kbps'], [256, '256 kbps'], [320, '320 kbps']], def: 320, rates: [44100, 48000] },
  m4a: { label: 'M4A', ext: 'm4a', mime: 'audio/mp4', blurb: 'AAC for Apple devices & video', q: [[128, '128 kbps'], [192, '192 kbps'], [256, '256 kbps'], [320, '320 kbps']], def: 256, rates: [44100, 48000] },
  flac: { label: 'FLAC', ext: 'flac', mime: 'audio/flac', blurb: 'Lossless, about half of WAV', q: [[16, '16-bit'], [24, '24-bit']], def: 24, rates: [44100, 48000, 96000] },
  ogg: { label: 'OGG', ext: 'ogg', mime: 'audio/ogg', blurb: 'Ogg Vorbis, small & open', q: [[5, 'Good (~160 kbps)'], [7, 'High (~224 kbps)'], [9, 'Max (~320 kbps)']], def: 7, rates: [44100, 48000] },
  mid: { label: 'MIDI', ext: 'mid', mime: 'audio/midi', blurb: 'Notes for any music app', q: [], rates: [] },
};
export const FORMAT_ORDER = ['wav', 'mp3', 'm4a', 'flac', 'ogg', 'mid'];

// Formats this device can make (M4A needs an AAC encoder from the browser or the phone).
export async function availableFormats() {
  const aac = await aacSupport();
  return FORMAT_ORDER.filter((f) => f !== 'm4a' || aac);
}

export async function encodeAudio(format, buf, { quality, meta, onProgress } = {}) {
  const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const sr = buf.sampleRate;
  switch (format) {
    case 'wav':
      return encodeWavBytes(buf, { bits: quality || 24, meta });
    case 'flac':
      return encodeFlac(ch, sr, { bits: quality || 24, meta, onProgress });
    case 'mp3':
      return encodeMp3(ch, sr, { kbps: quality || 320, meta, onProgress });
    case 'm4a':
      return encodeM4a(ch, sr, { kbps: quality || 256, meta, onProgress });
    case 'ogg':
      return encodeOgg(ch, sr, { quality: quality ?? 7, meta, onProgress });
    default:
      throw new Error('Unknown format ' + format);
  }
}

// ---- cover art ----

function hashHue(s) {
  let h = 0;
  for (const c of s || 'Mixerrr') h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h) % 360;
}

const toJpeg = (canvas) =>
  new Promise((res) => canvas.toBlob((b) => b.arrayBuffer().then((a) => res(new Uint8Array(a))), 'image/jpeg', 0.9));

// A 1000×1000 cover: the user's picture (centre-cropped), or one drawn from the song title.
export async function makeCover(title, image = null) {
  const S = 1000;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  if (image) {
    const bmp = await createImageBitmap(image);
    const s = Math.min(bmp.width, bmp.height);
    g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, S, S);
  } else {
    const h = hashHue(title);
    const bg = g.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, `hsl(${h}, 70%, 22%)`);
    bg.addColorStop(1, `hsl(${(h + 60) % 360}, 75%, 12%)`);
    g.fillStyle = bg;
    g.fillRect(0, 0, S, S);
    // soft glow + waveform rings
    const glow = g.createRadialGradient(S * 0.7, S * 0.3, 10, S * 0.7, S * 0.3, S * 0.7);
    glow.addColorStop(0, `hsla(${(h + 30) % 360}, 90%, 60%, 0.55)`);
    glow.addColorStop(1, 'hsla(0,0%,0%,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, S, S);
    g.lineWidth = 6;
    for (let i = 0; i < 18; i++) {
      const x = 120 + i * 42, amp = 40 + 160 * Math.abs(Math.sin(i * 1.7 + h));
      g.strokeStyle = `hsla(${(h + 20 + i * 4) % 360}, 90%, 75%, 0.85)`;
      g.beginPath();
      g.moveTo(x, S * 0.42 - amp);
      g.lineTo(x, S * 0.42 + amp);
      g.stroke();
    }
    g.fillStyle = '#fff';
    g.textBaseline = 'alphabetic';
    let size = 96;
    g.font = `800 ${size}px system-ui, sans-serif`;
    const t = (title || 'Untitled').slice(0, 40);
    while (g.measureText(t).width > S - 160 && size > 40) g.font = `800 ${(size -= 4)}px system-ui, sans-serif`;
    g.fillText(t, 80, S - 150);
    g.globalAlpha = 0.7;
    g.font = '600 36px system-ui, sans-serif';
    g.fillText('Made with Mixerrr', 80, S - 90);
    g.globalAlpha = 1;
  }
  return { mime: 'image/jpeg', data: await toJpeg(c), width: S, height: S };
}
