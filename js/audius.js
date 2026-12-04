// Cliente de la API REST de Audius (plataforma gratuita de artistas independientes).
//
// Fuentes comprobadas:
//   - Host y app_name: guía "Log in with Audius" (https://docs.audius.co): "All OAuth endpoints
//     are on the Audius API at https://api.audius.co/v1" y "use app_name instead if you only
//     need read scope and don't have an API key".
//   - Rutas /tracks/search, /tracks/trending y /tracks/{track_id}/stream y campos de canción:
//     referencia antigua https://audiusproject.github.io/api-docs (puede estar desfasada).
//   - Condiciones: https://audius.co/documents/ApiTerms.pdf (2 julio 2025). Solo se permite
//     caché de sesión: aquí no se guarda nunca el audio, solo streaming.
//
// No hace falta clave: se identifica la app con app_name.

const BASE = 'https://api.audius.co/v1';
const APP_NAME = 'reproductor-musica-personal';

export class AudiusError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind; // 'network' | 'api'
  }
}

async function call(path, params = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  url.searchParams.set('app_name', APP_NAME);
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new AudiusError('No se pudo conectar con Audius (sin conexión o bloqueado por el navegador).', 'network');
  }
  if (!res.ok) throw new AudiusError(`Audius respondió con un error (HTTP ${res.status}).`, 'api');
  let data;
  try {
    data = await res.json();
  } catch {
    throw new AudiusError('Audius devolvió una respuesta no válida.', 'api');
  }
  return Array.isArray(data && data.data) ? data.data : [];
}

// Solo canciones que se pueden escuchar gratis (sin acceso restringido o de pago).
function isFreeToStream(r) {
  if (!r || r.is_streamable === false) return false;
  if (r.stream_conditions) return false;
  if (r.is_stream_gated) return false;
  return true;
}

export function toTrack(r) {
  const art = r.artwork || {};
  const user = r.user || {};
  return {
    id: `audius:${r.id}`,
    source: 'audius',
    audiusId: String(r.id),
    title: r.title || 'Sin título',
    artist: user.name || user.handle || 'Artista desconocido',
    album: '',
    genre: r.genre || '',
    duration: Number(r.duration) || 0,
    image: art['480x480'] || art['150x150'] || art['1000x1000'] || '',
    shareurl: r.permalink ? `https://audius.co${r.permalink}` : 'https://audius.co',
    license: '',
    addedAt: Date.now(),
  };
}

export async function searchTracks(query) {
  const results = await call('/tracks/search', { query });
  return results.filter(isFreeToStream).map(toTrack);
}

export async function trendingTracks() {
  const results = await call('/tracks/trending', { time: 'week' });
  return results.filter(isFreeToStream).map(toTrack);
}

export async function testConnection() {
  await call('/tracks/trending', { time: 'week' });
  return true;
}

// Ruta documentada de streaming (acepta la cabecera Range).
export function streamUrl(track) {
  const url = new URL(`${BASE}/tracks/${encodeURIComponent(track.audiusId)}/stream`);
  url.searchParams.set('app_name', APP_NAME);
  return url.toString();
}
