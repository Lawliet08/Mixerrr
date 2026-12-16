// "Hum a song": the guided first minute. Pick a vibe, hum four bars, and get a looping song
// with chords, bass and drums that follow the tune. Everything it makes is a normal project.

import { store, emit, change, makeTrack, select } from '../state.js';
import { app, resumeAudio } from '../app.js';
import * as C from '../controller.js';
import { keyName } from '../analysis/pitch.js';
import { esc, setText } from './dom.js';
import { icon } from './icons.js';

const BARS = 4;

// vibe -> tempo, accompaniment and the melody sound it starts with
export const VIBES = {
  pop: { name: 'Pop', bpm: 100, chords: 'pulse', drums: 'Pop', bass: 'fingerbass', melody: 'brightpiano' },
  lofi: { name: 'Lo-fi', bpm: 80, chords: 'epiano', drums: 'Half-time', bass: 'uprightbass', melody: 'vibraphone' },
  rock: { name: 'Rock', bpm: 116, chords: 'rock', drums: 'Rock', bass: 'pickbass', melody: 'overdrive' },
  hiphop: { name: 'Hip-hop', bpm: 90, chords: 'pad', drums: 'Hip-hop', bass: 'synthbass2', melody: 'flute' },
  house: { name: 'House', bpm: 124, chords: 'synth', drums: 'House', bass: 'synthbass1', melody: 'sawlead' },
  ballad: { name: 'Ballad', bpm: 72, chords: 'strings', drums: 'Pop', bass: 'fingerbass', melody: 'piano' },
};

const SOUNDS = [
  ['piano', '🎹 Piano'], ['brightpiano', '✨ Bright piano'], ['nylonguitar', '🎸 Guitar'], ['overdrive', '🤘 Rock guitar'],
  ['violin', '🎻 Violin'], ['flute', '🎶 Flute'], ['altosax', '🎷 Sax'], ['trumpet', '🎺 Trumpet'],
  ['vibraphone', '🔔 Vibes'], ['musicbox', '🎁 Music box'], ['sawlead', '🎛 Synth lead'], ['oohs', '🗣 Voices'],
];

const HTML = `<dialog id="dlg-quick" class="quick">
  <form method="dialog">
    <header><h2 id="q-title">Hum a song</h2><button value="cancel" class="icon ghost" aria-label="Close">${icon('close')}</button></header>

    <section data-step="intro">
      <p class="q-lead">Hum any tune for ${BARS} bars. Mixerrr turns it into a song with chords, bass and drums that follow you.</p>
      <div class="q-label">Pick a style <small>you can change it later</small></div>
      <div class="chips q-vibes" id="q-vibes-intro"></div>
      <button type="button" class="q-mic" id="q-start" aria-label="Start humming" autofocus>${icon('mic')}</button>
      <ol class="q-steps"><li>Tap the mic</li><li>Wait for 4 clicks</li><li>Hum any tune for about 10 seconds</li></ol>
      <p class="q-hint">Clear "da da da" notes work best. Any tune is fine, even a made-up one.</p>
    </section>

    <section data-step="rec">
      <div class="q-stage">
        <svg class="q-ring" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="52" class="q-ring-bg"/>
          <circle cx="60" cy="60" r="52" class="q-ring-fg" id="q-ring"/>
        </svg>
        <div class="q-count"><span id="q-count">4</span>${icon('sing', 'q-live')}</div>
        <div class="q-pulse" id="q-pulse"></div>
      </div>
      <div class="q-status" id="q-status">Get ready…</div>
      <div class="q-bars" id="q-bars"></div>
      <div class="q-level"><i id="q-level"></i></div>
      <menu><button type="button" id="q-cancel">Cancel</button><button type="button" class="primary" id="q-done">I'm done</button></menu>
    </section>

    <section data-step="work">
      <div class="q-work"><div class="spinner"></div><b>Turning your hum into music…</b><small>Finding the notes, the key and the chords</small></div>
    </section>

    <section data-step="fail">
      <div class="q-fail"><i>${icon('micoff')}</i><b>Couldn't hear a tune</b><p id="q-err"></p></div>
      <menu><button type="button" id="q-skip">Skip for now</button><button type="button" class="primary" id="q-retry">${icon('mic')}<span>Try again</span></button></menu>
    </section>

    <section data-step="result">
      <div class="q-song">
        <button type="button" class="q-play" id="q-play" aria-label="Play or pause">${icon('play', 'i-play')}${icon('pause', 'i-pause')}</button>
        <div><b id="q-name"></b><small id="q-info"></small></div>
      </div>
      <div class="q-label">Style <small>changes the chords and drums</small></div>
      <div class="chips q-vibes" id="q-vibes-result"></div>
      <div class="q-label">Your tune plays on <small>tap to hear another instrument</small></div>
      <div class="chips q-sounds" id="q-sounds"></div>
      <menu>
        <button type="button" id="q-again">${icon('mic')}<span>Hum again</span></button>
        <span class="spacer"></span>
        <button type="button" id="q-edit">Change more</button>
        <button type="button" class="primary" id="q-export">Save song</button>
      </menu>
    </section>
  </form>
</dialog>`;

let dlg, deps, vibe = localStorage.getItem('mixerrr.vibe') || 'pop';
let raf = 0, run = 0, melodyTrackId = null, takeBeats = BARS * 4;
const $ = (id) => document.getElementById(id);

export function initQuick(d) {
  deps = d;
  document.body.insertAdjacentHTML('beforeend', HTML);
  dlg = $('dlg-quick');
  if (!VIBES[vibe]) vibe = 'pop';
  renderChips();
  $('q-vibes-intro').onclick = (e) => pickVibe(e, false);
  $('q-vibes-result').onclick = (e) => pickVibe(e, true);
  $('q-sounds').onclick = (e) => {
    const id = e.target.closest('[data-sound]')?.dataset.sound;
    const t = store.project.tracks.find((x) => x.id === melodyTrackId);
    if (!id || !t) return;
    change(() => (t.instrument = id));
    renderChips();
    C.loadSounds?.();
  };
  $('q-start').onclick = () => begin();
  $('q-retry').onclick = () => begin(true);
  $('q-again').onclick = () => begin(true);
  $('q-done').onclick = () => finish();
  $('q-cancel').onclick = () => cancel();
  $('q-skip').onclick = () => dlg.close();
  $('q-edit').onclick = () => {
    dlg.close();
    deps.afterEdit?.();
  };
  $('q-export').onclick = () => {
    dlg.close();
    deps.openExport();
  };
  $('q-play').onclick = () => (C.isPlaying() ? C.pause() : C.play(0));
  dlg.addEventListener('close', () => {
    if (store.ui.recording) cancel(true);
    cancelAnimationFrame(raf);
  });
  dlg.addEventListener('cancel', (e) => {
    // Esc while humming stops the take instead of leaving the dialog behind
    if (store.ui.recording) {
      e.preventDefault();
      cancel();
    }
  });
}

export function openQuick() {
  step('intro');
  renderChips();
  if (!dlg.open) dlg.showModal();
}

function step(name) {
  dlg.dataset.step = name;
  $('q-title').textContent = { intro: 'Hum a song', rec: 'Hum now', work: 'Hum a song', fail: 'Hum a song', result: '🎉 Your song' }[name];
  for (const s of dlg.querySelectorAll('section')) s.hidden = s.dataset.step !== name;
}

function renderChips() {
  const vibes = Object.entries(VIBES).map(([k, v]) => `<button type="button" data-vibe="${k}" class="${k === vibe ? 'on' : ''}">${esc(v.name)}</button>`).join('');
  $('q-vibes-intro').innerHTML = $('q-vibes-result').innerHTML = vibes;
  const cur = store.project.tracks.find((x) => x.id === melodyTrackId)?.instrument;
  $('q-sounds').innerHTML = SOUNDS.map(([id, label]) => `<button type="button" data-sound="${id}" class="${id === cur ? 'on' : ''}">${label}</button>`).join('');
}

function pickVibe(e, live) {
  const k = e.target.closest('[data-vibe]')?.dataset.vibe;
  if (!k || !VIBES[k]) return;
  vibe = k;
  localStorage.setItem('mixerrr.vibe', k);
  if (live) {
    const v = VIBES[k];
    if (store.project.bpm !== v.bpm) C.setBpm(v.bpm);
    band();
    info();
    if (!C.isPlaying()) C.play(0);
  }
  renderChips();
}

// Start (or restart) a take. A first take makes a fresh project; "again" reuses this one.
async function begin(again = false) {
  const my = ++run;
  await resumeAudio();
  const v = VIBES[vibe];
  if (C.isPlaying()) C.stop();
  const p = store.project;
  const mt = again && p.tracks.find((t) => t.id === melodyTrackId);
  if (mt) {
    change((q) => {
      mt.clips = [];
      q.tracks = q.tracks.filter((t) => !t.auto);
    });
  } else {
    melodyTrackId = await deps.newSong(v);
  }
  if (my !== run) return;
  select(melodyTrackId, null);
  store.ui.playhead = 0;
  // the guided take always counts in, so people know when to start
  const countIn = store.ui.countIn;
  store.ui.countIn = true;
  const started = await C.startRecording({ quiet: true });
  store.ui.countIn = countIn;
  if (!started) return step('intro');
  takeBeats = BARS * store.project.beatsPerBar;
  $('q-bars').innerHTML = Array.from({ length: BARS }, () => '<i></i>').join('');
  step('rec');
  watch(my, started);
}

// Draw the count-in, progress ring and mic level; stop on its own after BARS bars.
function watch(my, { startBeat }) {
  const ring = $('q-ring');
  const len = 2 * Math.PI * 52;
  ring.style.strokeDasharray = `${len}`;
  const bars = [...$('q-bars').children];
  const bpb = store.project.beatsPerBar;
  const frame = () => {
    if (my !== run || !store.ui.recording) return;
    const b = app.engine.currentBeat() - startBeat;
    const pulse = 1 - (((b % 1) + 1) % 1);
    $('q-pulse').style.opacity = (pulse ** 3 * 0.9).toFixed(3);
    if (b < 0) {
      setText($('q-count'), String(Math.ceil(-b)));
      setText($('q-status'), 'Get ready…');
      ring.style.strokeDashoffset = `${len}`;
      dlg.classList.remove('live');
    } else {
      dlg.classList.add('live');
      const bar = Math.min(BARS, Math.floor(b / bpb) + 1);
      setText($('q-status'), `Hum now · bar ${bar} of ${BARS}`);
      ring.style.strokeDashoffset = `${len * (1 - Math.min(1, b / takeBeats))}`;
      bars.forEach((el, i) => el.classList.toggle('on', i < bar));
    }
    $('q-level').style.transform = `scaleX(${Math.min(1, app.recorder.level() * 1.6).toFixed(2)})`;
    $('q-done').disabled = b < 1;
    if (b >= takeBeats) return finish();
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}

async function finish() {
  const my = ++run;
  cancelAnimationFrame(raf);
  dlg.classList.remove('live');
  if (!store.ui.recording) return;
  step('work');
  const t0 = performance.now();
  const res = await C.stopRecording();
  // a beat of "working" reads better than a flash
  await new Promise((r) => setTimeout(r, Math.max(0, 700 - (performance.now() - t0))));
  if (my !== run || !dlg.open) return;
  if (!res.ok) {
    $('q-err').textContent = /melody|hear/i.test(res.error)
      ? res.error
      : res.error.includes('cancel')
        ? 'You stopped during the count-in. Start humming after the 4 clicks.'
        : res.error;
    return step('fail');
  }
  takeBeats = res.clip.length;
  band();
  store.project.loop = { on: true, start: 0, end: takeBeats };
  emit('loop');
  info();
  renderChips();
  step('result');
  await C.play(0);
}

function band() {
  const v = VIBES[vibe];
  const key = C.gatherMelody().key || store.project.key || { tonic: 0, mode: 'major' };
  C.autoAccompany({ key, style: v.chords, bass: true, drums: true, drumStyle: v.drums, bassInst: v.bass, range: { start: 0, end: takeBeats }, quiet: true });
  select(melodyTrackId, null);
}

function info() {
  const p = store.project;
  const chords = p.tracks.find((t) => t.auto === 'chords')?.clips[0]?.name || '';
  $('q-name').textContent = p.name;
  $('q-info').textContent = [p.key && keyName(p.key), `${p.bpm} BPM`, chords].filter(Boolean).join(' · ');
}

function cancel(closing = false) {
  ++run;
  cancelAnimationFrame(raf);
  dlg.classList.remove('live');
  C.cancelRecording();
  if (!closing) step('intro');
}

// keep the play button in step with the transport
export function quickFrame() {
  if (dlg?.open && dlg.dataset.step === 'result') $('q-play').classList.toggle('playing', C.isPlaying());
}
