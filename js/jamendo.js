// Cliente de la API v3.0 de Jamendo (música con licencias Creative Commons).
// Documentación: https://developer.jamendo.com/v3.0/tracks
//
// Condiciones de uso (https://devportal.jamendo.com/api_terms_of_use):
//   - Uso no comercial gratuito.
//   - Hay que acreditar al artista y a Jamendo y enlazar a la página de cada canción.
//   - Prohibido diseñar la app para cachear la música u ofrecerla offline.
// Por eso aquí solo se hace streaming: el audio de Jamendo nunca se guarda.

const BASE = 'https://api.jamendo.com/v3.0';
const KEY = 'musica.jamendo.clientId';
const PAGE = 30;

export function getClientId() {
  return localStorage.getItem(KEY) || '';
}

export function setClientId(id) {
  const clean = (id || '').trim();
  if (clean) localStorage.setItem(KEY, clean);
  else localStorage.removeItem(KEY);
}

export class JamendoError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind; // 'network' | 'api' | 'config'
  }
}

async function call(path, params) {
  const clientId = getClientId();
  if (!clientId) throw new JamendoError('Falta tu client_id de Jamendo.', 'config');
  const url = new URL(BASE + path);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('format', 'json');
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch (err) {
    // fetch() lanza TypeError sin más detalle si no hay red o si el servidor no permite CORS.
    throw new JamendoError('No se pudo conectar con Jamendo (sin conexión o bloqueado por el navegador).', 'network');
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new JamendoError(`Jamendo respondió con un error (HTTP ${res.status}).`, 'api');
  }
  const h = data && data.headers;
  if (!h || h.status !== 'success') {
    throw new JamendoError(`Jamendo: ${(h && h.error_message) || 'respuesta no válida'}`, 'api');
  }
  return data.results || [];
}

// Convierte un resultado de la API en el formato de canción de la app.
export function toTrack(r) {
  const genres = r.musicinfo && r.musicinfo.tags && r.musicinfo.tags.genres;
  return {
    id: `jamendo:${r.id}`,
    source: 'jamendo',
    jamendoId: String(r.id),
    title: r.name || 'Sin título',
    artist: r.artist_name || 'Artista desconocido',
    album: r.album_name || '',
    genre: Array.isArray(genres) && genres.length ? genres[0] : '',
    duration: Number(r.duration) || 0,
    image: r.image || r.album_image || '',
    audio: r.audio || '',
    shareurl: r.shareurl || `https://www.jamendo.com/track/${r.id}`,
    license: r.license_ccurl || '',
    addedAt: Date.now(),
  };
}

const COMMON = { include: 'musicinfo', audioformat: 'mp32', imagesize: 300, limit: PAGE };

// Búsqueda libre por canción, artista, álbum o etiquetas.
export async function searchTracks(query, offset = 0) {
  const results = await call('/tracks/', { ...COMMON, search: query, boost: 'popularity_total', offset });
  return results.map(toTrack);
}

// Lo más escuchado de la semana, para cuando no hay búsqueda.
export async function popularTracks(offset = 0) {
  const results = await call('/tracks/', { ...COMMON, order: 'popularity_week', offset });
  return results.map(toTrack);
}

export async function testConnection() {
  await call('/tracks/', { limit: 1 });
  return true;
}

// URL de audio para el <audio>. Usamos la de la búsqueda; si falta, el método
// documentado /tracks/file con action=stream (redirige al archivo).
export function streamUrl(track) {
  if (track.audio) return track.audio;
  const url = new URL(BASE + '/tracks/file/');
  url.searchParams.set('client_id', getClientId());
  url.searchParams.set('id', track.jamendoId);
  url.searchParams.set('action', 'stream');
  url.searchParams.set('audioformat', 'mp32');
  return url.toString();
}

export const PAGE_SIZE = PAGE;
