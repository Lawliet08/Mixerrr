// On-screen piano / drum pads, computer-keyboard playing and Web MIDI input.
import { store, on, selection } from '../state.js';
import { DRUM_NAMES, INSTRUMENTS } from '../audio/instruments.js';
import { midiName } from '../analysis/pitch.js';
import { esc, toast } from './dom.js';
import * as C from '../controller.js';
import { icon } from './icons.js';
import { haptic } from './haptics.js';

const host = document.getElementById('panel-play');
const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 };
const PADKEYS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'];
const BLACK = new Set([1, 3, 6, 8, 10]);
let octave = 4;
let mode = null;
const pressed = new Map(); // computer key -> note

const base = () => 12 * (octave + 1);

export function initKeyboard() {
  on('select', render);
  on('project', () => (modeOf() !== mode ? render() : null));
  on('keys', ({ key, on: down }) => host.querySelectorAll(`[data-k="${key}"]`).forEach((e) => e.classList.toggle('down', down)));
  on('transport', syncRec);
  host.addEventListener('pointerdown', down);
  host.addEventListener('click', (e) => e.target.closest('[data-rec]') && C.toggleRecord({ input: 'keys' }));
  render();
}

function syncRec() {
  const b = host.querySelector('[data-rec]');
  if (!b) return;
  const on = store.ui.recording?.input === 'keys';
  b.classList.toggle('on', on);
  b.textContent = on ? '■ Stop recording' : '● Record what I play';
}

const recBtn = '<button class="kb-rec" data-rec title="Record what you play into this track, in time with the beat">● Record what I play</button>';

function modeOf() {
  const { track } = selection();
  return track ? `${track.kind}:${track.id}:${track.instrument}` : 'none';
}

function render() {
  draw();
  syncRec();
}

function draw() {
  mode = modeOf();
  const { track } = selection();
  const side = (body) => `<div class="kb-side">${body}</div>`;
  if (!track || track.kind === 'audio') {
    host.innerHTML = '<div class="kb-msg">Select an instrument or drum track to play it here.<br>Audio tracks record from the mic: press ● at the top.</div>';
    return;
  }
  if (track.kind === 'drums') {
    host.innerHTML = side(`<b>${icon('drum')}${esc(track.name)}</b><span>Tap the pads or keys A–K</span>${recBtn}`) +
      `<div class="pads" style="--c:${track.color}">${DRUM_NAMES.map((n, i) => `<div class="pad" data-k="${i}">${n}<kbd>${PADKEYS[i].toUpperCase()}</kbd></div>`).join('')}</div>`;
    return;
  }
  const labels = {};
  for (const [k, v] of Object.entries(KEYMAP)) labels[base() + v] = k.toUpperCase();
  const first = base() - 12, last = base() + 24;
  let whites = 0;
  const whiteIdx = {};
  for (let m = first; m <= last; m++) if (!BLACK.has(m % 12)) whiteIdx[m] = whites++;
  let keys = '';
  for (let m = first; m <= last; m++) {
    if (BLACK.has(m % 12)) continue;
    keys += `<div class="wk" data-k="${m}">${m % 12 === 0 ? `<span class="c">${midiName(m)}</span>` : ''}${labels[m] ? `<span>${labels[m]}</span>` : ''}</div>`;
  }
  const bw = 100 / whites;
  for (let m = first; m <= last; m++) {
    if (!BLACK.has(m % 12)) continue;
    const left = (whiteIdx[m - 1] + 1) * bw - bw * 0.3;
    keys += `<div class="bk" data-k="${m}" style="left:${left}%;width:${bw * 0.6}%">${labels[m] || ''}</div>`;
  }
  host.innerHTML = side(`<b>${icon('piano')}${esc(track.name)}</b><span>${INSTRUMENTS[track.instrument]?.name || ''} • keys A W S E D F…</span>
    <div class="row"><button data-oct="-1" title="Octave down (Z)">−</button><span>Octave ${octave}</span><button data-oct="1" title="Octave up (X)">+</button><button data-midi title="Use a USB/Bluetooth MIDI keyboard">MIDI</button></div>${recBtn}`) +
    `<div class="kb-keys">${keys}</div>`;
}

function down(e) {
  const oct = e.target.closest('[data-oct]');
  if (oct) return shiftOctave(+oct.dataset.oct);
  if (e.target.closest('[data-midi]')) return connectMidi();
  const k = e.target.closest('[data-k]');
  if (!k) return;
  e.preventDefault();
  const key = +k.dataset.k;
  C.noteOn(key);
  haptic('tap');
  const id = e.pointerId;
  const up = (ev) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    C.noteOff(key);
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

export function shiftOctave(d) {
  octave = Math.max(1, Math.min(7, octave + d));
  render();
}

// returns true if the key was handled
export function keyDown(e) {
  const k = e.key.toLowerCase();
  const { track } = selection();
  if (!track || track.kind === 'audio') return false;
  if (k === 'z' || k === 'x') {
    if (!e.repeat) shiftOctave(k === 'z' ? -1 : 1);
    return true;
  }
  let note;
  if (track.kind === 'drums') {
    const i = PADKEYS.indexOf(k);
    if (i < 0) return false;
    note = i;
  } else {
    if (!(k in KEYMAP)) return false;
    note = base() + KEYMAP[k];
  }
  if (!e.repeat && !pressed.has(k)) {
    pressed.set(k, note);
    C.noteOn(note);
  }
  return true;
}

export function keyUp(e) {
  const k = e.key.toLowerCase();
  if (!pressed.has(k)) return false;
  C.noteOff(pressed.get(k));
  pressed.delete(k);
  return true;
}

export function releaseAll() {
  for (const n of pressed.values()) C.noteOff(n);
  pressed.clear();
}

let midiOn = false;
async function connectMidi() {
  if (midiOn) return toast('MIDI is already connected');
  if (!navigator.requestMIDIAccess) return toast('This browser does not support Web MIDI (try Chrome or Edge)', 'error');
  try {
    const access = await navigator.requestMIDIAccess();
    const hook = () => {
      for (const input of access.inputs.values()) {
        input.onmidimessage = (m) => {
          const [st, note, vel] = m.data;
          const cmd = st & 0xf0;
          const { track } = selection();
          const key = track?.kind === 'drums' ? [36, 38, 39, 42, 46, 45, 50, 37, 49, 51].indexOf(note) : note;
          if (key < 0) return;
          if (cmd === 0x90 && vel > 0) C.noteOn(key, vel / 127);
          else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) C.noteOff(key);
        };
      }
    };
    hook();
    access.onstatechange = hook;
    midiOn = true;
    toast(access.inputs.size ? `MIDI connected (${access.inputs.size} device${access.inputs.size > 1 ? 's' : ''})` : 'MIDI enabled. Plug in a keyboard.', 'success');
  } catch {
    toast('MIDI access was denied', 'error');
  }
}
