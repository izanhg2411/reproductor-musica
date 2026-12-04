// Acceso a IndexedDB. Sin librerías: una pequeña capa con promesas.
//
// Almacenes (versión 1):
//   tracks    -> metadatos de cada canción (sin el audio), clave "id"
//   files     -> { id, blob } con el audio de las canciones locales
//   covers    -> { id, blob } con la carátula reducida
//   playlists -> { id, name, trackIds[], createdAt }
//   favorites -> { id } (id de la canción)
// Versión 2:
//   remote    -> metadatos de canciones de Jamendo guardadas en favoritos o playlists
//                (solo texto y URLs: el audio de Jamendo nunca se guarda)

const DB_NAME = 'musica';
const DB_VERSION = 2;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('favorites')) db.createObjectStore('favorites', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('remote')) db.createObjectStore('remote', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Si otra pestaña actualiza la base de datos, cerramos para no bloquearla.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('La base de datos está bloqueada por otra pestaña.'));
  });
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transacción cancelada'));
  });
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll(store) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAll());
}

export async function get(store, key) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).get(key));
}

export async function put(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return done(tx);
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return done(tx);
}

// Guarda una canción completa (metadatos + audio + carátula) en una sola transacción,
// así nunca queda una canción a medias si algo falla (por ejemplo, falta de espacio).
export async function saveTrack(track, audioBlob, coverBlob) {
  const db = await openDB();
  const tx = db.transaction(['tracks', 'files', 'covers'], 'readwrite');
  tx.objectStore('tracks').put(track);
  tx.objectStore('files').put({ id: track.id, blob: audioBlob });
  if (coverBlob) tx.objectStore('covers').put({ id: track.id, blob: coverBlob });
  return done(tx);
}

// Borra canciones y las quita de playlists y favoritos.
export async function deleteTracks(ids) {
  const db = await openDB();
  const idSet = new Set(ids);
  const tx = db.transaction(['tracks', 'files', 'covers', 'favorites', 'playlists'], 'readwrite');
  for (const id of ids) {
    tx.objectStore('tracks').delete(id);
    tx.objectStore('files').delete(id);
    tx.objectStore('covers').delete(id);
    tx.objectStore('favorites').delete(id);
  }
  const plStore = tx.objectStore('playlists');
  const plReq = plStore.getAll();
  plReq.onsuccess = () => {
    for (const pl of plReq.result) {
      const filtered = pl.trackIds.filter((t) => !idSet.has(t));
      if (filtered.length !== pl.trackIds.length) plStore.put({ ...pl, trackIds: filtered });
    }
  };
  return done(tx);
}

export async function getAudioBlob(id) {
  const rec = await get('files', id);
  return rec ? rec.blob : null;
}

export async function getCoverBlob(id) {
  const rec = await get('covers', id);
  return rec ? rec.blob : null;
}

// Tamaño ocupado por audio y carátulas. Se guarda en los metadatos al importar,
// así no hace falta cargar los archivos para sumarlo.
export function librarySize(tracks) {
  let audio = 0;
  let art = 0;
  for (const t of tracks) {
    audio += t.size || 0;
    art += t.coverSize || 0;
  }
  return { audio, art, total: audio + art };
}

// Borra los metadatos de una canción de Jamendo si ya no está en favoritos ni en ninguna playlist.
export async function pruneRemote(id) {
  const [fav, playlists] = await Promise.all([get('favorites', id), getAll('playlists')]);
  if (fav || playlists.some((p) => p.trackIds.includes(id))) return;
  await del('remote', id);
}
