// Projects and recorded audio live in IndexedDB, so everything survives reloads (and works offline).

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open('mixerrr', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('kv');
        r.result.createObjectStore('buffers');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}

async function tx(storeName, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(storeName, mode);
    const req = fn(t.objectStore(storeName));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}

const get = (k) => tx('kv', 'readonly', (s) => s.get(k));
const put = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));
const del = (k) => tx('kv', 'readwrite', (s) => s.delete(k));

export const bufferIdsOf = (p) =>
  new Set((p?.tracks || []).flatMap((t) => t.clips.flatMap((c) => [c.bufferId, c.source?.bufferId, ...(c.history || [])]).filter(Boolean)));

// Project index: [{id, name, updated, bpm, tracks}]
export async function listProjects() {
  let list = await get('projects');
  if (!list) {
    // migrate the single-project format of older versions
    const old = await get('project');
    list = [];
    if (old) {
      const p = JSON.parse(old);
      p.id ||= 'p' + Date.now().toString(36);
      await put('project:' + p.id, JSON.stringify(p));
      await put('current', p.id);
      await del('project');
      list.push({ id: p.id, name: p.name, updated: Date.now(), bpm: p.bpm, tracks: p.tracks.length });
    }
    await put('projects', list);
  }
  return list.sort((a, b) => b.updated - a.updated);
}

export async function saveProject(p) {
  p.id ||= 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  await put('project:' + p.id, JSON.stringify(p));
  await put('current', p.id);
  const list = (await get('projects')) || [];
  const entry = { id: p.id, name: p.name, updated: Date.now(), bpm: p.bpm, tracks: p.tracks.length };
  const i = list.findIndex((x) => x.id === p.id);
  i >= 0 ? (list[i] = entry) : list.push(entry);
  await put('projects', list);
}

export async function loadProject(id = null) {
  await listProjects();
  id ||= await get('current');
  if (!id) return null;
  const v = await get('project:' + id);
  return v ? JSON.parse(v) : null;
}

export async function deleteProject(id) {
  const list = (await listProjects()).filter((x) => x.id !== id);
  const v = await get('project:' + id);
  await del('project:' + id);
  await put('projects', list);
  if (v) {
    // drop audio no other project uses
    const keep = new Set();
    for (const e of list) bufferIdsOf(JSON.parse((await get('project:' + e.id)) || '{}')).forEach((b) => keep.add(b));
    for (const b of bufferIdsOf(JSON.parse(v))) if (!keep.has(b)) await tx('buffers', 'readwrite', (s) => s.delete(b));
  }
}

export const saveBuffer = (id, buf) =>
  tx('buffers', 'readwrite', (s) =>
    s.put({ sr: buf.sampleRate, ch: Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)) }, id),
  ).catch((e) => console.warn('Could not save audio', e));
export const loadBuffer = (id) => tx('buffers', 'readonly', (s) => s.get(id));
export const setCurrent = (id) => put('current', id);
