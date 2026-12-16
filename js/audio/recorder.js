// Microphone capture via an AudioWorklet, with sample-accurate timestamps so takes
// line up with the beat.
import { livePitch } from '../analysis/pitch.js';

const WORKLET = `
class MixerrrRec extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.buf = new Float32Array(4096); this.n = 0; this.f0 = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'start') { this.on = true; this.n = 0; }
      else if (e.data === 'stop') { this.flush(); this.on = false; this.port.postMessage('done'); }
    };
  }
  flush() { if (this.n > 0) { this.port.postMessage({ f: this.f0, d: this.buf.slice(0, this.n) }); this.n = 0; } }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (this.on && ch) {
      if (this.n + ch.length > this.buf.length) this.flush();
      if (this.n === 0) this.f0 = currentFrame;
      this.buf.set(ch, this.n); this.n += ch.length;
    }
    return true;
  }
}
registerProcessor('mixerrr-rec', MixerrrRec);
`;

export class Recorder {
  constructor(ctx) {
    this.ctx = ctx;
    this.stream = null;
    this.chunks = [];
    this.moduleLoaded = false;
    this.levelBuf = new Float32Array(1024);
  }

  async open(raw = false) {
    if (this.stream && this.raw === raw) return;
    this.close();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone not supported (use https or localhost)');
    if (!this.moduleLoaded) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      this.moduleLoaded = true;
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: !raw, noiseSuppression: false, autoGainControl: false },
    });
    this.raw = raw;
    const ctx = this.ctx;
    this.src = ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(ctx, 'mixerrr-rec', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.silent = ctx.createGain();
    this.silent.gain.value = 0;
    this.src.connect(this.analyser);
    this.src.connect(this.node).connect(this.silent).connect(ctx.destination);
    this.node.port.onmessage = (e) => {
      if (e.data === 'done') this._done?.();
      else this.chunks.push(e.data);
    };
  }

  start() {
    this.chunks = [];
    this.node.port.postMessage('start');
  }

  stop() {
    return new Promise((resolve) => {
      const finish = () => {
        if (!this._done) return;
        this._done = null;
        resolve(this.assemble());
      };
      this._done = finish;
      this.node.port.postMessage('stop');
      setTimeout(finish, 600);
    });
  }

  assemble() {
    const sr = this.ctx.sampleRate;
    if (!this.chunks.length) return { data: new Float32Array(0), startTime: 0, sampleRate: sr };
    const f0 = this.chunks[0].f;
    const last = this.chunks[this.chunks.length - 1];
    const out = new Float32Array(last.f + last.d.length - f0);
    for (const c of this.chunks) out.set(c.d, c.f - f0);
    this.chunks = [];
    return { data: out, startTime: f0 / sr, sampleRate: sr };
  }

  // The note being sung this moment (Hz, 0 if none), for the live pitch line.
  pitchNow() {
    if (!this.src) return 0;
    if (!this.pitchAn) {
      this.pitchAn = this.ctx.createAnalyser();
      this.pitchAn.fftSize = 2048;
      this.pitchBuf = new Float32Array(2048);
      this.src.connect(this.pitchAn);
    }
    this.pitchAn.getFloatTimeDomainData(this.pitchBuf);
    return livePitch(this.pitchBuf, this.ctx.sampleRate);
  }

  level() {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.levelBuf);
    let m = 0;
    for (const v of this.levelBuf) m = Math.max(m, Math.abs(v));
    return m;
  }

  close() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    try { this.src?.disconnect(); this.node?.disconnect(); } catch { /* ignore */ }
    this.stream = null;
    this.src = null;
    this.pitchAn = null;
  }
}
