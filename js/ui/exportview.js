// Export dialog: what to export, format, quality, sample rate, song details and cover art.
import { store } from '../state.js';
import { FORMATS, FORMAT_ORDER, availableFormats, makeCover } from '../export/index.js';
import * as C from '../controller.js';
import { esc } from './dom.js';

const $ = (id) => document.getElementById(id);
const KEY = 'mixerrr.export';

const st = Object.assign(
  { what: 'song', format: 'mp3', q: {}, rate: 44100, artist: '', cover: 'auto' },
  (() => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {};
    } catch {
      return {};
    }
  })(),
);
const save = () => {
  const { what, format, q, rate, artist, cover } = st;
  localStorage.setItem(KEY, JSON.stringify({ what, format, q, rate, artist, cover: cover === 'pick' ? 'auto' : cover }));
};

let avail = FORMAT_ORDER;
let picked = null; // user's cover image (File)
let coverUrl = null;
let coverTitle = null;

const canShare = () => !!window.MixerrrAndroid?.shareFile || (typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([new Uint8Array(1)], 'a.mp3', { type: 'audio/mpeg' })] }));

function render() {
  const f = FORMATS[st.format];
  document.querySelectorAll('#exp-what [data-what]').forEach((b) => b.classList.toggle('on', b.dataset.what === st.what));
  $('exp-formats').innerHTML = FORMAT_ORDER.map((id) => {
    const x = FORMATS[id];
    const ok = avail.includes(id);
    return `<button type="button" data-fmt="${id}" class="${id === st.format ? 'on' : ''}" ${ok ? '' : 'disabled title="Not available on this device"'}><b>${x.label}</b><small>${esc(ok ? x.blurb : 'Not available on this device')}</small></button>`;
  }).join('');
  const midi = st.format === 'mid';
  $('exp-opts').hidden = midi;
  if (!midi) {
    const q = st.q[st.format] ?? f.def;
    $('exp-quality').innerHTML = f.q.map(([v, l]) => `<option value="${v}" ${v === q ? 'selected' : ''}>${l}</option>`).join('');
    const rate = f.rates.includes(st.rate) ? st.rate : f.rates[0];
    $('exp-rate').innerHTML = f.rates.map((r) => `<option value="${r}" ${r === rate ? 'selected' : ''}>${r / 1000} kHz</option>`).join('');
  }
  $('exp-details').hidden = midi;
  document.querySelectorAll('[data-cover]').forEach((b) => b.classList.toggle('on', b.dataset.cover === (st.cover === 'pick' && !picked ? 'auto' : st.cover)));
  const p = store.project;
  const anySolo = p.tracks.some((t) => t.solo);
  const live = p.tracks.filter((t) => t.clips.length && !t.mute && (!anySolo || t.solo));
  let note = '';
  if (midi) {
    const parts = live.filter((t) => t.kind !== 'audio').length;
    note = parts
      ? `One .mid file with ${parts} part${parts > 1 ? 's' : ''} (instruments and drums), ready for FL Studio, GarageBand, Ableton or any DAW.${live.some((t) => t.kind === 'audio') ? ' Recorded audio isn’t included: MIDI only holds notes.' : ''}`
      : 'There are no instrument or drum parts to export as MIDI. MIDI only holds notes, not recorded audio.';
  } else if (st.what === 'stems') note = `${live.length} track${live.length === 1 ? '' : 's'}, one ${f.label} file each, saved together in a .zip.`;
  else if (st.what === 'loop') note = `Just the loop section (bars ${Math.floor(p.loop.start / p.beatsPerBar) + 1}–${Math.ceil(p.loop.end / p.beatsPerBar)}).`;
  if (!midi && st.format === 'wav' && (st.q.wav ?? f.def) === 32) note += (note ? ' ' : '') + '32-bit float keeps every detail for mastering in another app.';
  $('exp-note').textContent = note;
  $('exp-save').textContent = `Save ${midi ? 'MIDI' : st.what === 'stems' ? 'stems' : f.label}`;
  $('exp-share').hidden = !canShare();
  const t = $('exp-title').value || p.name;
  $('exp-details-sum').textContent = [t, $('exp-artist').value].filter(Boolean).join(' · ');
  updateCover();
}

async function updateCover() {
  const img = $('exp-cover');
  if (st.cover === 'none') {
    img.removeAttribute('src');
    coverTitle = null;
    return;
  }
  const title = $('exp-title').value || store.project.name;
  const key = st.cover === 'pick' && picked ? 'pick:' + picked.name + picked.size : 'auto:' + title;
  if (key === coverTitle) return;
  coverTitle = key;
  const c = await makeCover(title, st.cover === 'pick' ? picked : null);
  if (coverTitle !== key) return;
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  coverUrl = URL.createObjectURL(new Blob([c.data], { type: c.mime }));
  img.src = coverUrl;
}

export async function openExport() {
  $('exp-title').value = store.project.name || '';
  $('exp-artist').value = st.artist || '';
  avail = await availableFormats();
  if (!avail.includes(st.format)) st.format = 'mp3';
  render();
  $('dlg-export').showModal();
}

function options(share = false) {
  const f = FORMATS[st.format];
  return {
    range: st.format === 'mid' && st.what === 'stems' ? 'song' : st.what,
    format: st.format,
    quality: st.q[st.format] ?? f.def,
    rate: f.rates.includes(st.rate) ? st.rate : f.rates[0],
    title: $('exp-title').value.trim() || store.project.name,
    artist: $('exp-artist').value.trim(),
    cover: st.cover === 'none' ? null : st.cover === 'pick' && picked ? picked : 'auto',
    share,
  };
}

export function initExport() {
  $('exp-what').onclick = (e) => {
    const b = e.target.closest('[data-what]');
    if (!b) return;
    st.what = b.dataset.what;
    save();
    render();
  };
  $('exp-formats').onclick = (e) => {
    const b = e.target.closest('[data-fmt]');
    if (!b || b.disabled) return;
    st.format = b.dataset.fmt;
    save();
    render();
  };
  $('exp-quality').onchange = (e) => {
    st.q[st.format] = +e.target.value;
    save();
    render();
  };
  $('exp-rate').onchange = (e) => {
    st.rate = +e.target.value;
    save();
  };
  $('exp-artist').oninput = () => {
    st.artist = $('exp-artist').value;
    save();
    render();
  };
  $('exp-title').oninput = () => render();
  document.querySelector('.cover-pick .chips').onclick = (e) => {
    const b = e.target.closest('[data-cover]');
    if (!b) return;
    if (b.dataset.cover === 'pick') return $('exp-cover-file').click();
    st.cover = b.dataset.cover;
    save();
    render();
  };
  $('exp-cover-file').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    picked = f;
    st.cover = 'pick';
    render();
  };
  $('exp-share').onclick = () => {
    $('dlg-export').close('share');
  };
  $('dlg-export').addEventListener('close', () => {
    const v = $('dlg-export').returnValue;
    $('dlg-export').returnValue = '';
    if (v === 'ok' || v === 'share') C.exportMix(options(v === 'share'));
  });
}
