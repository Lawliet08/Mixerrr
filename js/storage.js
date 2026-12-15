// Autosave the project and recorded audio in IndexedDB.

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

export const saveProject = (p) => tx('kv', 'readwrite', (s) => s.put(JSON.stringify(p), 'project'));
export const loadProject = async () => {
  const v = await tx('kv', 'readonly', (s) => s.get('project'));
  return v ? JSON.parse(v) : null;
};
export const saveBuffer = (id, buf) =>
  tx('buffers', 'readwrite', (s) =>
    s.put({ sr: buf.sampleRate, ch: Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)) }, id),
  ).catch((e) => console.warn('Could not save audio', e));
export const loadBuffer = (id) => tx('buffers', 'readonly', (s) => s.get(id));
export const clearAll = async () => {
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('buffers', 'readwrite', (s) => s.clear());
};
