// Importación de archivos y gestión de la biblioteca local.
import * as db from './db.js';
import { readTags } from './tags.js';

const COVER_MAX = 512; // px. Reducimos las carátulas para ahorrar espacio.

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function guessMime(file) {
  if (file.type) return file.type;
  const n = file.name.toLowerCase();
  if (n.endsWith('.mp3')) return 'audio/mpeg';
  if (n.endsWith('.m4a') || n.endsWith('.mp4') || n.endsWith('.aac')) return 'audio/mp4';
  if (n.endsWith('.flac')) return 'audio/flac';
  return 'application/octet-stream';
}

function titleFromFileName(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Sin título';
}

// Duración leyendo solo la cabecera con un <audio> temporal.
function readDuration(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const a = new Audio();
    a.preload = 'metadata';
    let finished = false;
    const end = (value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      a.removeAttribute('src');
      a.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => end(0), 8000);
    a.onloadedmetadata = () => end(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => end(-1); // el navegador no puede reproducir este formato
    a.src = url;
  });
}

// Reduce la carátula a COVER_MAX px en JPEG. Si algo falla, guarda la original.
async function shrinkCover(cover) {
  const original = new Blob([cover.data], { type: cover.mime });
  try {
    const bmp = await createImageBitmap(original);
    const scale = Math.min(1, COVER_MAX / Math.max(bmp.width, bmp.height));
    if (scale === 1 && original.size < 150 * 1024) {
      bmp.close?.();
      return original;
    }
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const small = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    return small && small.size < original.size ? small : original;
  } catch {
    return original;
  }
}

function isAudioFile(file) {
  return /^audio\//.test(file.type) || /\.(mp3|m4a|mp4|aac|flac)$/i.test(file.name);
}

// Importa una lista de File. Llama a onProgress(hechos, total, nombre).
// Devuelve { added, skipped: [{name, reason}] }.
export async function importFiles(files, existingTracks, onProgress) {
  const existing = new Set(existingTracks.map((t) => `${t.fileName}|${t.size}`));
  const added = [];
  const skipped = [];
  let i = 0;
  for (const file of files) {
    i++;
    onProgress?.(i, files.length, file.name);
    if (!isAudioFile(file)) {
      skipped.push({ name: file.name, reason: 'no es un archivo de audio' });
      continue;
    }
    if (existing.has(`${file.name}|${file.size}`)) {
      skipped.push({ name: file.name, reason: 'ya estaba en la biblioteca' });
      continue;
    }
    try {
      const mime = guessMime(file);
      // Copiamos el archivo a un Blob propio: guardar el File directamente da problemas en algunos Safari.
      const audioBlob = new Blob([await file.arrayBuffer()], { type: mime });
      const [tags, duration] = await Promise.all([readTags(file), readDuration(audioBlob)]);
      if (duration < 0) {
        skipped.push({ name: file.name, reason: 'este navegador no puede reproducir el formato' });
        continue;
      }
      const coverBlob = tags.cover ? await shrinkCover(tags.cover) : null;
      const track = {
        id: newId(),
        source: 'local',
        title: tags.title || titleFromFileName(file.name),
        artist: tags.artist || 'Artista desconocido',
        album: tags.album || '',
        genre: tags.genre || '',
        duration: duration || 0,
        size: audioBlob.size,
        coverSize: coverBlob ? coverBlob.size : 0,
        mime,
        fileName: file.name,
        addedAt: Date.now(),
      };
      await db.saveTrack(track, audioBlob, coverBlob);
      existing.add(`${file.name}|${file.size}`);
      added.push(track);
    } catch (err) {
      console.error('Error al importar', file.name, err);
      const quota = err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''));
      skipped.push({ name: file.name, reason: quota ? 'no queda espacio' : 'error al guardar' });
      if (quota) {
        // Sin espacio no tiene sentido seguir con el resto.
        for (const rest of Array.from(files).slice(i)) skipped.push({ name: rest.name, reason: 'no queda espacio' });
        break;
      }
    }
  }
  return { added, skipped };
}

// ---------- Utilidades de almacenamiento ----------
export async function storageInfo() {
  const info = { usage: null, quota: null, persisted: null, supported: !!navigator.storage };
  if (navigator.storage?.estimate) {
    try {
      const e = await navigator.storage.estimate();
      info.usage = e.usage ?? null;
      info.quota = e.quota ?? null;
    } catch { /* no disponible */ }
  }
  if (navigator.storage?.persisted) {
    try { info.persisted = await navigator.storage.persisted(); } catch { /* no disponible */ }
  }
  return info;
}

export async function requestPersist() {
  if (!navigator.storage?.persist) return null;
  try { return await navigator.storage.persist(); } catch { return false; }
}

export function formatBytes(n) {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
