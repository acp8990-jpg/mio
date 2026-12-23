// Protección de los vídeos, común a TeleClip y Subti:
//  · Diario de grabación: cada trozo que sale del grabador se guarda al momento en el dispositivo. Si la app
//    se cierra a mitad, al volver a abrirla se recupera la toma.
//  · Tomas guardadas: Subti deja aquí las tomas del teleprompter hasta que pasan a un proyecto.
//  · Copia de seguridad: un único archivo con los proyectos y sus vídeos, para llevarlos a otro sitio.
// Nada sale del dispositivo.

const DB_NAME = 'grabaciones';
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let dbPromise = null;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('recs', { keyPath: 'id' });
      req.result.createObjectStore('chunks', { autoIncrement: true }).createIndex('rec', 'rec');
      req.result.createObjectStore('kept', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const req = fn(tx);
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Escritura cancelada'));
  });
}

// ================================================================ diario de grabación

const lockName = (id) => `grabacion:${id}`;

function dropRec(id) {
  return run(['recs', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('recs').delete(id);
    tx.objectStore('chunks').index('rec').openKeyCursor(id).onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      tx.objectStore('chunks').delete(c.primaryKey);
      c.continue();
    };
  });
}

/**
 * Abre el diario de una grabación. `meta` debe bastar para reconstruir la toma ({ app, type, … }).
 * `onError` avisa una sola vez si el dispositivo no deja guardar (la grabación sigue en memoria).
 */
export function openJournal(meta, onError) {
  const id = newId();
  let failed = false;
  let release = () => {};
  // Mientras esta pestaña graba, otra pestaña no debe «recuperar» la toma.
  navigator.locks?.request(lockName(id), () => new Promise((r) => (release = r))).catch(() => {});
  const fail = (err) => {
    if (failed) return;
    failed = true;
    console.warn('Diario de grabación detenido', err);
    onError?.(err);
  };
  let queue = run('recs', 'readwrite', (tx) => tx.objectStore('recs').put({ ...meta, id, startedAt: Date.now() })).catch(fail);
  return {
    id,
    add(blob) {
      queue = queue.then(() => !failed && run('chunks', 'readwrite', (tx) => tx.objectStore('chunks').add({ rec: id, blob }))).catch(fail);
    },
    /** La toma ya está a salvo en otro sitio (o se descarta): se borra el diario. */
    async done() {
      failed = true;
      await queue;
      await dropRec(id).catch((err) => console.warn(err));
      release();
    },
    /** No se pudo guardar la toma: el diario se queda para recuperarla la próxima vez. */
    async keep() {
      await queue;
      release();
    },
  };
}

/** Duración real de un vídeo, o 0 si no se puede leer. */
export async function videoDuration(blob) {
  const { Input, BlobSource, ALL_FORMATS } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    if (!(await input.getPrimaryVideoTrack())) return 0;
    return (await input.computeDuration()) || 0;
  } catch {
    return 0;
  } finally {
    input.dispose?.();
  }
}

/**
 * Recupera las grabaciones que se quedaron a medias. `save(rec, blob, duration)` las guarda; solo entonces
 * se borra el diario. Devuelve la lista de recuperadas. Las ilegibles se entregan a `unreadable`.
 */
export async function recoverRecordings(app, save) {
  const out = { saved: [], unreadable: [] };
  const recs = (await run('recs', 'readonly', (tx) => tx.objectStore('recs').getAll())).filter((r) => r.app === app);
  for (const rec of recs) {
    const work = async (lock) => {
      if (lock === null) return; // se está grabando en otra pestaña
      const parts = await run('chunks', 'readonly', (tx) => tx.objectStore('chunks').index('rec').getAll(rec.id));
      if (!parts.length) return dropRec(rec.id);
      const blob = new Blob(parts.map((c) => c.blob), { type: rec.type });
      const duration = await videoDuration(blob);
      if (!duration) {
        if (!rec.unreadable) {
          await run('recs', 'readwrite', (tx) => tx.objectStore('recs').put({ ...rec, unreadable: true }));
          out.unreadable.push({ rec, blob });
        } else await dropRec(rec.id); // ya se ofreció guardarla aparte
        return;
      }
      await save(rec, blob, duration);
      await dropRec(rec.id);
      out.saved.push({ rec, duration });
    };
    try {
      if (navigator.locks) await navigator.locks.request(lockName(rec.id), { ifAvailable: true }, work);
      else await work();
    } catch (err) {
      console.error('No se pudo recuperar la grabación', err);
    }
  }
  return out;
}

// ================================================================ tomas guardadas

export const keepTake = (t) => run('kept', 'readwrite', (tx) => tx.objectStore('kept').put(t));
export const dropTake = (id) => run('kept', 'readwrite', (tx) => tx.objectStore('kept').delete(id));
export const keptTakes = () => run('kept', 'readonly', (tx) => tx.objectStore('kept').getAll());

// ================================================================ espacio y estado

/** Espacio libre para la app, en bytes (null si el navegador no lo dice). */
export async function freeSpace() {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota ? quota - usage : null;
  } catch {
    return null;
  }
}

export const isStandalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export async function isPersisted() {
  try {
    return await navigator.storage.persisted();
  } catch {
    return false;
  }
}

export async function askPersistence() {
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return false;
  }
}

// ================================================================ copia de seguridad

// Formato: marca (8 bytes) · largo del índice (uint32) · índice JSON · archivos uno tras otro.
// Los vídeos no se cargan en memoria: el archivo se compone con referencias.
const MAGIC = 'VCOPIA1\n';

export function packBackup(data) {
  const files = [];
  const put = (blob, extra) => {
    files.push(blob);
    return { $file: files.length - 1, size: blob.size, type: blob.type, ...extra };
  };
  const walk = (v) => {
    if (v instanceof Blob) return put(v, v instanceof File ? { name: v.name } : {});
    if (ArrayBuffer.isView(v)) return put(new Blob([v]), { array: v.constructor.name });
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const tree = walk(data);
  const head = new TextEncoder().encode(JSON.stringify({ sizes: files.map((f) => f.size), tree }));
  const len = new DataView(new ArrayBuffer(4));
  len.setUint32(0, head.byteLength);
  return new Blob([MAGIC, len.buffer, head, ...files], { type: 'application/octet-stream' });
}

const ARRAYS = { Float32Array, Float64Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Uint8ClampedArray };

export async function unpackBackup(file) {
  const bad = (m) => Object.assign(new Error(m), { friendly: true });
  if (file.size < 12 || (await file.slice(0, 8).text()) !== MAGIC) throw bad('Ese archivo no es una copia de seguridad.');
  const len = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0);
  let head;
  try {
    head = JSON.parse(await file.slice(12, 12 + len).text());
  } catch {
    throw bad('La copia está dañada o incompleta.');
  }
  const at = [];
  let pos = 12 + len;
  for (const s of head.sizes) {
    at.push(pos);
    pos += s;
  }
  if (pos !== file.size) throw bad('La copia está incompleta: vuelve a descargarla o a copiarla.');
  const walk = async (v) => {
    if (Array.isArray(v)) return Promise.all(v.map(walk));
    if (!v || typeof v !== 'object') return v;
    if (typeof v.$file === 'number') {
      const part = file.slice(at[v.$file], at[v.$file] + v.size, v.type);
      if (v.array) return new ARRAYS[v.array](await part.arrayBuffer());
      return v.name != null ? new File([part], v.name, { type: v.type }) : part;
    }
    return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await walk(x)])));
  };
  return walk(head.tree);
}

/** Cambia identificadores en valores y claves (coincidencia exacta), sin tocar los archivos. */
export function remapIds(v, map) {
  if (typeof v === 'string') return map.get(v) ?? v;
  if (!v || typeof v !== 'object' || v instanceof Blob || ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v.map((x) => remapIds(x, map));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [map.get(k) ?? k, remapIds(x, map)]));
}
