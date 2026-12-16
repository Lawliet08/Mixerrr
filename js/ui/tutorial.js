// Help for people who have never made music: a welcome, a guided tour of the screen,
// and a help centre with "How do I…?" answers and music words in plain language.

import { esc } from './dom.js';
import { icon } from './icons.js';

const I = (name) => icon(name, 'i-sm');

const WELCOME = [
  { icon: 'sing', c: '#ff5fc8', title: 'Make music just by humming', text: 'No music skills needed. Hum any tune and Mixerrr plays it back on real instruments: piano, guitar, strings and 100 more.' },
  { icon: 'band', c: '#ffa94d', title: 'A band that follows you', text: 'Pick a style like Pop or Lo-fi. Mixerrr adds chords, a bass line and drums that fit your tune, on the same beat.' },
  { icon: 'save', c: '#38d9a9', title: 'Change it, then save it', text: 'Swap instruments, make it longer, add your voice. Then save it as a music file to keep or share.' },
];

// The tour: what to point at and what to say. Steps whose target isn't on screen are skipped.
const TOUR = [
  { at: '#arrange', title: 'This is your song', text: 'Each row is one instrument, called a <b>track</b>. The coloured blocks are the music on it. Time runs from left to right.' },
  { at: '#btn-play', title: 'Play and pause', text: 'Tap to hear your song. The moving line shows where you are. On a computer, the space bar works too.' },
  { at: '.th', title: 'The instrument rows', text: 'The name of each track. <b>M</b> mutes it (makes it silent). <b>S</b> plays only that track, so you can hear it alone.' },
  { at: '.clip', title: 'Music blocks', text: 'Tap a block to change it in the panel below. Drag it to move it. Drag its <b>right edge</b> to make it repeat.' },
  { at: '.tabs', title: 'Change things here', text: '<b>Edit</b>: the block you tapped. <b>Sound</b>: pick the instrument. <b>Mix</b>: make tracks louder or quieter. <b>Play</b>: play notes with your fingers.' },
  { at: '#btn-create', title: 'Add more music', text: 'Hum another tune, beatbox some drums, record your voice, or play an instrument.' },
  { at: '#btn-tempo', title: 'Speed', text: 'How fast your song goes, in beats per minute (<b>BPM</b>). A bigger number is faster.' },
  { at: '#btn-undo', title: 'The oops button', text: 'Undoes your last change. Tap it as many times as you like.' },
  { at: '#btn-export', title: 'Save your song', text: 'Turns your song into a music file, like an MP3, to keep on your phone or send to friends.' },
  { at: '#btn-menu', title: 'Menu', text: 'Your saved songs, a new song, and help are all in here.' },
  { at: '#btn-help', title: 'Stuck? Tap ?', text: 'Answers to "How do I…?" questions, and every music word explained. You can take this tour again from there.' },
];

const HOWTO = [
  ['Make a song by humming', `Tap <b>${I('plus')} Create</b> then <b>${I('magic')} Hum a song</b>. Pick a style, tap the red mic, wait for the 4 clicks, then hum for 4 bars (about 10 seconds). Mixerrr adds the band for you.`],
  ['Change an instrument', `Tap the track (the name on the left), then open the <b>Sound</b> tab at the bottom and tap a new instrument. Tap <b>${I('play')}</b> to hear it.`],
  ['Fix wrong notes', 'Tap your hummed block. In the <b>Edit</b> tab each note is a small bar: drag it up or down to change the note, tap it to delete it, or tap an empty spot to add one.'],
  ['Make my song longer', 'Drag the <b>right edge</b> of a block to repeat it. Or tap the block and use <b>×2</b> (doubles it) or <b>Copy</b> (adds a copy after it).'],
  ['Cut out a part', `Tap <b>${I('cut')}</b> at the top, then tap a block where you want to cut it. Tap the piece you don't want and press <b>${I('trash')} Delete clip</b>.`],
  ['Make something louder or quieter', 'Open the <b>Mix</b> tab and slide that track\'s fader up (louder) or down (quieter).'],
  ['Add my voice or singing', `Tap <b>${I('plus')} Create</b> then <b>${I('mic')} Record audio</b>. Headphones help, so the music doesn't leak into your recording.`],
  ['Add or change the drums', `Tap <b>${I('plus')} Create</b> then <b>${I('grid')} Drum machine</b> to pick a ready-made beat, or <b>${I('drum')} Beatbox a beat</b> to make one with your mouth ("boom", "tss", "psh").`],
  ['Change the speed', 'Tap the <b>BPM</b> button at the top and press <b>+</b> or <b>−</b>. Everything stays on the beat.'],
  ['Save it to my phone or share it', 'Tap <b>Export</b>. Choose <b>MP3</b> if you\'re not sure: it plays everywhere. On a phone you can also tap <b>Share…</b>.'],
  ['Undo a mistake', `Tap <b>${I('undo')}</b> at the top. Each tap goes one step further back.`],
  ['Find my other songs', `Open the <b>${I('menu')} menu</b> and tap <b>My songs</b>. Your work is saved on this device automatically.`],
  ['Change the colours', `Open the <b>${I('menu')} menu</b> and tap <b>Theme</b>. Pick the one you like: the app changes straight away. <b>Match my phone</b> goes dark or light with your phone.`],
  ['It doesn\'t hear me humming', `Allow the microphone when asked. Hum louder and closer to the mic, with clear separate notes like "da da da". If it still struggles, open <b>${I('menu')} menu → Microphone settings</b>.`],
];

const WORDS = [
  ['Track', 'One row in your song, usually one instrument. A song has several tracks playing together.'],
  ['Block (clip)', 'A piece of music on a track. You can move, copy, repeat and cut blocks.'],
  ['Melody', 'The tune you hum or sing. The part people remember.'],
  ['Chords', 'Several notes played together that give the song its mood, happy or sad.'],
  ['Bass', 'The low notes underneath that you feel more than hear.'],
  ['Beat', 'The steady pulse you tap your foot to.'],
  ['Bar', 'A group of 4 beats ("1, 2, 3, 4"). Songs are counted in bars.'],
  ['BPM (tempo)', 'Beats per minute: how fast the song goes. 70 is slow, 120 is fast.'],
  ['Loop', 'A part of the song that repeats over and over. The coloured strip at the top marks it.'],
  ['Key', 'The set of notes that sound right together, like "C major". Mixerrr finds it from your humming.'],
  ['Count-in', 'The 4 clicks before recording starts, so you know when to begin.'],
  ['Mute / Solo', 'Mute (M) silences a track. Solo (S) plays only that track.'],
  ['Mix', 'Setting how loud each track is, so everything sounds balanced.'],
  ['Export', 'Saving your song as a music file (MP3, WAV and others).'],
  ['Stems', 'Each track saved as its own file, for people who want to remix it.'],
];

let deps;
const $ = (id) => document.getElementById(id);

export function initHelp(d) {
  deps = d;
  document.body.insertAdjacentHTML('beforeend', `
  <dialog id="dlg-welcome" class="welcome">
    <form method="dialog">
      <div class="wl-slides" id="wl-slides">${WELCOME.map((s, i) => `<section data-i="${i}"><div class="wl-art" style="--c:${s.c}">${icon(s.icon)}</div><h2>${s.title}</h2><p>${s.text}</p></section>`).join('')}</div>
      <div class="wl-dots" id="wl-dots">${WELCOME.map((_, i) => `<i data-i="${i}"></i>`).join('')}</div>
      <menu>
        <button type="button" class="ghost" id="wl-skip">Skip</button>
        <span class="spacer"></span>
        <button type="button" id="wl-back">Back</button>
        <button type="button" class="primary" id="wl-next">Next</button>
      </menu>
      <div class="wl-end" id="wl-end">
        <button type="button" class="primary big" id="wl-song">${icon('magic')}<span>Make my first song</span></button>
        <button type="button" class="ghost" id="wl-tour">Show me around first</button>
      </div>
    </form>
  </dialog>
  <div class="tour" id="tour" hidden>
    <div class="tour-hole" id="tour-hole"></div>
    <div class="tour-tip" id="tour-tip" role="dialog" aria-live="polite">
      <b id="tour-title"></b><p id="tour-text"></p>
      <div class="tour-nav"><button type="button" class="ghost" id="tour-skip">End tour</button><span class="spacer"></span><small id="tour-count"></small><button type="button" id="tour-back">Back</button><button type="button" class="primary" id="tour-next">Next</button></div>
    </div>
  </div>`);

  // welcome
  let page = 0;
  const show = (i) => {
    page = Math.max(0, Math.min(WELCOME.length - 1, i));
    $('wl-slides').style.transform = `translateX(${-100 * page}%)`;
    [...$('wl-dots').children].forEach((d, j) => d.classList.toggle('on', j === page));
    const last = page === WELCOME.length - 1;
    $('dlg-welcome').classList.toggle('last', last);
    $('wl-back').style.visibility = page ? '' : 'hidden';
  };
  $('dlg-welcome').show = show;
  $('wl-next').onclick = () => show(page + 1);
  $('wl-back').onclick = () => show(page - 1);
  $('wl-dots').onclick = (e) => e.target.dataset.i && show(+e.target.dataset.i);
  $('wl-skip').onclick = () => $('dlg-welcome').close();
  $('wl-song').onclick = () => { $('dlg-welcome').close(); deps.openQuick(); };
  $('wl-tour').onclick = () => { $('dlg-welcome').close(); startTour(); };
  // swipe between slides
  let x0 = null;
  $('wl-slides').addEventListener('pointerdown', (e) => (x0 = e.clientX));
  $('wl-slides').addEventListener('pointerup', (e) => {
    if (x0 == null) return;
    const dx = e.clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 40) show(page + (dx < 0 ? 1 : -1));
  });

  // tour
  $('tour-next').onclick = () => tourGo(tourAt + 1, 1);
  $('tour-back').onclick = () => tourGo(tourAt - 1, -1);
  $('tour-skip').onclick = endTour;
  window.addEventListener('resize', () => !$('tour').hidden && place());
  document.addEventListener('keydown', (e) => {
    if ($('tour').hidden) return;
    if (e.key === 'Escape') endTour();
    else if (e.key === 'ArrowRight' || e.key === 'Enter') tourGo(tourAt + 1, 1);
    else if (e.key === 'ArrowLeft') tourGo(tourAt - 1, -1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  buildHelp();
}

export function openWelcome() {
  $('dlg-welcome').show(0);
  $('dlg-welcome').showModal();
  $('wl-next').focus();
}

// ---------------- guided tour ----------------

let tourAt = -1;
const visible = (el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
};

export function startTour() {
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  document.getElementById('drawer').hidden = document.getElementById('scrim').hidden = true;
  localStorage.setItem('mixerrr.toured', '1');
  $('tour').hidden = false;
  tourGo(0, 1);
}

// Run the tour once, the first time someone reaches the editor.
export function maybeTour() {
  if (localStorage.getItem('mixerrr.toured')) return;
  setTimeout(startTour, 350);
}

function tourGo(i, dir) {
  while (i >= 0 && i < TOUR.length && !visible(document.querySelector(TOUR[i].at))) i += dir;
  if (i < 0) return;
  if (i >= TOUR.length) return endTour();
  tourAt = i;
  const s = TOUR[i];
  $('tour-title').textContent = s.title;
  $('tour-text').innerHTML = s.text;
  const shown = TOUR.filter((t) => visible(document.querySelector(t.at)));
  $('tour-count').textContent = `${shown.indexOf(s) + 1} of ${shown.length}`;
  const lastShown = shown[shown.length - 1] === s;
  $('tour-next').textContent = lastShown ? 'Got it' : 'Next';
  $('tour-back').style.visibility = shown[0] === s ? 'hidden' : '';
  place();
  $('tour-next').focus();
}

function place() {
  const s = TOUR[tourAt];
  const el = s && document.querySelector(s.at);
  if (!el) return;
  const r = el.getBoundingClientRect();
  const pad = 6;
  const hole = $('tour-hole');
  const L = Math.max(2, r.left - pad), T = Math.max(2, r.top - pad);
  const W = Math.min(innerWidth - 2, r.right + pad) - L, H = Math.min(innerHeight - 2, r.bottom + pad) - T;
  Object.assign(hole.style, { left: L + 'px', top: T + 'px', width: W + 'px', height: H + 'px' });
  const tip = $('tour-tip');
  const tw = Math.min(330, innerWidth - 20);
  tip.style.width = tw + 'px';
  const th = tip.offsetHeight;
  const below = T + H + 12, above = T - 12 - th;
  let top;
  if (below + th < innerHeight - 8) top = below;
  else if (above > 8) top = above;
  else top = Math.max(8, Math.min(innerHeight - th - 8, T + H / 2 - th / 2)); // big targets: sit inside
  const left = Math.max(10, Math.min(innerWidth - tw - 10, L + W / 2 - tw / 2));
  Object.assign(tip.style, { left: left + 'px', top: top + 'px' });
}

function endTour() {
  $('tour').hidden = true;
  tourAt = -1;
}

// ---------------- help centre ----------------

function buildHelp() {
  const old = $('dlg-help');
  const credits = old?.querySelector('.credits')?.outerHTML || '';
  const keys = old?.querySelector('table.keys')?.outerHTML || '';
  old?.remove();
  document.body.insertAdjacentHTML('beforeend', `
  <dialog id="dlg-help" class="helpc">
    <form method="dialog">
      <header><h2>Help</h2><button value="cancel" class="icon ghost" aria-label="Close">${icon('close')}</button></header>
      <div class="hc-start">
        <button type="button" data-help="tour"><i style="--c:#a993ff">${icon('tour')}</i><b>Take the tour</b><span>See what everything on the screen does</span></button>
        <button type="button" data-help="song"><i style="--c:#ff5fc8">${icon('magic')}</i><b>Make a song by humming</b><span>The easiest way to start</span></button>
      </div>
      <input type="search" id="hc-search" class="hc-search" placeholder="Search help, e.g. louder, save, drums" autocomplete="off">
      <h3 class="hc-h">How do I…?</h3>
      <div class="hc-list">${HOWTO.map(([q, a]) => `<details class="hc-item"><summary>${esc(q)}</summary><p>${a}</p></details>`).join('')}</div>
      <h3 class="hc-h">Music words, explained</h3>
      <dl class="hc-words">${WORDS.map(([w, d]) => `<div class="hc-item"><dt>${esc(w)}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
      <p class="hc-none" id="hc-none" hidden>Nothing found. Try another word, or take the tour.</p>
      <details class="hc-keys"><summary>Keyboard shortcuts (computer)</summary>${keys}</details>
      ${credits}
    </form>
  </dialog>`);
  const dlg = $('dlg-help');
  dlg.querySelector('.hc-start').onclick = (e) => {
    const a = e.target.closest('[data-help]')?.dataset.help;
    if (!a) return;
    dlg.close();
    a === 'tour' ? startTour() : deps.openQuick();
  };
  $('hc-search').oninput = () => {
    const q = $('hc-search').value.trim().toLowerCase();
    let any = false;
    for (const it of dlg.querySelectorAll('.hc-item')) {
      const hit = !q || it.textContent.toLowerCase().includes(q);
      it.hidden = !hit;
      any ||= hit;
      if (it.tagName === 'DETAILS') it.open = !!q && hit;
    }
    for (const h of dlg.querySelectorAll('.hc-h')) {
      const list = h.nextElementSibling;
      h.hidden = ![...list.querySelectorAll('.hc-item')].some((x) => !x.hidden);
    }
    $('hc-none').hidden = any;
  };
}

export function openHelp() {
  const dlg = $('dlg-help');
  $('hc-search').value = '';
  $('hc-search').oninput();
  dlg.showModal();
  dlg.querySelector('.hc-start button').focus();
}
