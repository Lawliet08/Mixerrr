// Per-track channel strips and the master bus.
// Strip: input → drive → EQ (low/mid/high) → compressor → pan → volume → master
//                                                         └→ reverb send, echo send

const volCurve = (v) => v * v * 1.4;

export const FX_DEFAULTS = { eqLow: 0, eqMid: 0, eqHigh: 0, comp: 0, drive: 0, echo: 0 };

// One-tap sound presets for a track.
export const FX_PRESETS = {
  Clean: { eqLow: 0, eqMid: 0, eqHigh: 0, comp: 0, drive: 0, echo: 0, send: 0.1 },
  'Vocal polish': { eqLow: -4, eqMid: 1.5, eqHigh: 4, comp: 0.55, drive: 0, echo: 0.12, send: 0.22 },
  'Radio voice': { eqLow: -12, eqMid: 6, eqHigh: -8, comp: 0.7, drive: 0.25, echo: 0, send: 0.05 },
  'Warm & close': { eqLow: 3, eqMid: -1, eqHigh: -2, comp: 0.4, drive: 0.1, echo: 0, send: 0.08 },
  'Big room': { eqLow: 0, eqMid: 0, eqHigh: 2, comp: 0.3, drive: 0, echo: 0.2, send: 0.5 },
  'Punchy drums': { eqLow: 4, eqMid: -2, eqHigh: 3, comp: 0.7, drive: 0.15, echo: 0, send: 0.08 },
  'Lo-fi': { eqLow: -6, eqMid: 3, eqHigh: -10, comp: 0.5, drive: 0.45, echo: 0.1, send: 0.15 },
  'Fat bass': { eqLow: 5, eqMid: 1, eqHigh: -4, comp: 0.6, drive: 0.3, echo: 0, send: 0 },
};

function makeImpulse(ctx, seconds = 2.4, decay = 2.8) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  // seeded noise, so the same song always renders (and exports) to the same samples
  let s = 0x2545f491;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return b;
}

const curves = new Map();
function driveCurve(amount) {
  const key = Math.round(amount * 100);
  if (key === 0) return null;
  if (!curves.has(key)) {
    const k = 1 + key * 0.6;
    const c = new Float32Array(2048);
    for (let i = 0; i < c.length; i++) {
      const x = (i / (c.length - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    curves.set(key, c);
  }
  return curves.get(key);
}

export class Mixer {
  constructor(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -8;
    this.comp.knee.value = 6;
    this.comp.ratio.value = 8;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.15;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.master.connect(this.comp);
    this.comp.connect(ctx.destination);
    this.comp.connect(this.analyser);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulse(ctx);
    const ret = ctx.createGain();
    ret.gain.value = 0.9;
    this.reverb.connect(ret).connect(this.master);

    // tempo-synced echo bus (dotted eighth) with darkening feedback
    this.echoIn = ctx.createGain();
    this.delay = ctx.createDelay(4);
    this.echoFb = ctx.createGain();
    this.echoFb.gain.value = 0.38;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3500;
    this.echoIn.connect(this.delay);
    this.delay.connect(tone).connect(this.echoFb).connect(this.delay);
    this.delay.connect(this.master);

    // Metronome goes straight to the speakers (never into exports).
    this.click = ctx.createGain();
    this.click.gain.value = 0.6;
    this.click.connect(ctx.destination);

    this.tracks = new Map();
    this.synced = false;
    this.scratch = new Float32Array(1024);
  }

  ensure(id) {
    let n = this.tracks.get(id);
    if (!n) {
      const c = this.ctx;
      n = {
        input: c.createGain(),
        drive: c.createWaveShaper(),
        low: c.createBiquadFilter(),
        mid: c.createBiquadFilter(),
        high: c.createBiquadFilter(),
        comp: c.createDynamicsCompressor(),
        makeup: c.createGain(),
        pan: c.createStereoPanner(),
        vol: c.createGain(),
        send: c.createGain(),
        echo: c.createGain(),
        an: c.createAnalyser(),
        fresh: true,
        driveAmt: -1,
      };
      n.drive.oversample = '2x';
      n.low.type = 'lowshelf';
      n.low.frequency.value = 220;
      n.mid.type = 'peaking';
      n.mid.frequency.value = 1400;
      n.mid.Q.value = 0.8;
      n.high.type = 'highshelf';
      n.high.frequency.value = 5500;
      n.comp.attack.value = 0.005;
      n.comp.release.value = 0.12;
      n.an.fftSize = 512;
      n.input.connect(n.drive).connect(n.low).connect(n.mid).connect(n.high).connect(n.comp).connect(n.makeup).connect(n.pan).connect(n.vol);
      n.vol.connect(this.master);
      n.vol.connect(n.send).connect(this.reverb);
      n.vol.connect(n.echo).connect(this.echoIn);
      n.vol.connect(n.an);
      this.tracks.set(id, n);
    }
    return n;
  }

  sync(p) {
    const now = this.ctx.currentTime;
    const set = (param, v, fresh) => (fresh ? (param.value = v) : param.setTargetAtTime(v, now, 0.015));
    set(this.master.gain, p.master ?? 0.85, !this.synced);
    set(this.delay.delayTime, Math.min(3.9, (0.75 * 60) / p.bpm), !this.synced);
    this.synced = true;
    const anySolo = p.tracks.some((t) => t.solo);
    const ids = new Set();
    for (const t of p.tracks) {
      ids.add(t.id);
      const n = this.ensure(t.id);
      const fx = { ...FX_DEFAULTS, ...(t.fx || {}) };
      const audible = !t.mute && (!anySolo || t.solo);
      set(n.vol.gain, audible ? volCurve(t.volume) : 0, n.fresh);
      set(n.pan.pan, t.pan || 0, n.fresh);
      set(n.send.gain, t.send ?? 0.12, n.fresh);
      set(n.echo.gain, fx.echo * 0.7, n.fresh);
      set(n.low.gain, fx.eqLow, n.fresh);
      set(n.mid.gain, fx.eqMid, n.fresh);
      set(n.high.gain, fx.eqHigh, n.fresh);
      set(n.comp.threshold, -fx.comp * 36, n.fresh);
      set(n.comp.ratio, 1 + fx.comp * 9, n.fresh);
      set(n.makeup.gain, Math.pow(10, (fx.comp * 9) / 20) / (1 + fx.drive * 0.6), n.fresh);
      if (n.driveAmt !== fx.drive) {
        n.drive.curve = driveCurve(fx.drive);
        n.driveAmt = fx.drive;
      }
      n.fresh = false;
    }
    for (const [id, n] of this.tracks) {
      if (!ids.has(id)) {
        n.vol.disconnect();
        n.input.disconnect();
        this.tracks.delete(id);
      }
    }
  }

  input(id) {
    return this.tracks.get(id)?.input || null;
  }

  // Peak level 0..1 for a track (or master when id is null).
  level(id) {
    const an = id ? this.tracks.get(id)?.an : this.analyser;
    if (!an) return 0;
    const buf = this.scratch.subarray(0, an.fftSize);
    an.getFloatTimeDomainData(buf);
    let m = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = Math.abs(buf[i]);
      if (v > m) m = v;
    }
    return m;
  }
}
