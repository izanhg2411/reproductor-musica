// Lector de metadatos sin librerías externas.
// Soporta:
//   - MP3: ID3v2.2 / v2.3 / v2.4 (y ID3v1 como último recurso)
//   - M4A/MP4: átomos moov > udta > meta > ilst
//   - FLAC: bloques VORBIS_COMMENT y PICTURE
// Solo lee las partes necesarias del archivo con Blob.slice(), nunca el archivo entero
// (salvo el átomo "moov" en M4A, que suele ocupar poco).
//
// Devuelve { title, artist, album, genre, cover: { data: Uint8Array, mime } | null }.
// Cualquier campo puede faltar: quien llama debe usar valores por defecto.

const ID3V1_GENRES = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'AlternRock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychadelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock'];

async function readBytes(blob, start, length) {
  const end = Math.min(blob.size, start + length);
  if (start >= end) return new Uint8Array(0);
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

function ascii(bytes, start, len) {
  let s = '';
  for (let i = start; i < start + len && i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function u32be(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
function u24be(b, o) { return (b[o] << 16) + (b[o + 1] << 8) + b[o + 2]; }
function u32le(b, o) { return b[o] + (b[o + 1] << 8) + (b[o + 2] << 16) + ((b[o + 3] << 24) >>> 0); }
function synchsafe(b, o) { return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f); }

function clean(s) {
  if (!s) return '';
  return s.replace(/\u0000+$/g, '').replace(/\u0000/g, ' / ').trim();
}

function decodeText(bytes, encoding) {
  try {
    switch (encoding) {
      case 0: return new TextDecoder('iso-8859-1').decode(bytes);
      case 1: return new TextDecoder('utf-16').decode(bytes); // con BOM
      case 2: return new TextDecoder('utf-16be').decode(bytes);
      default: return new TextDecoder('utf-8').decode(bytes);
    }
  } catch {
    return '';
  }
}

// Busca el final de una cadena terminada en 0 (o 00 en UTF-16).
function findTerminator(bytes, start, encoding) {
  if (encoding === 1 || encoding === 2) {
    for (let i = start; i + 1 < bytes.length; i += 2) if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
  } else {
    for (let i = start; i < bytes.length; i++) if (bytes[i] === 0) return i;
  }
  return bytes.length;
}

function normalizeGenre(g) {
  g = clean(g);
  if (!g) return '';
  // Formato ID3 antiguo: "(17)" o "(17)Rock" o "17".
  const m = g.match(/^\((\d+)\)(.*)$/);
  if (m) return clean(m[2]) || ID3V1_GENRES[+m[1]] || '';
  if (/^\d+$/.test(g)) return ID3V1_GENRES[+g] || '';
  return g;
}

function removeUnsync(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    out.push(bytes[i]);
    if (bytes[i] === 0xff && bytes[i + 1] === 0x00) i++;
  }
  return new Uint8Array(out);
}

// ---------- ID3v2 ----------
async function readID3v2(blob) {
  const head = await readBytes(blob, 0, 10);
  if (ascii(head, 0, 3) !== 'ID3') return null;
  const major = head[3];
  const flags = head[5];
  const size = synchsafe(head, 6);
  let tag = await readBytes(blob, 10, size);
  if ((flags & 0x80) && major < 4) tag = removeUnsync(tag);

  let pos = 0;
  if (flags & 0x40) {
    // Cabecera extendida: la saltamos.
    pos = major === 4 ? synchsafe(tag, 0) : u32be(tag, 0) + 4;
  }

  const out = {};
  const v22 = major === 2;
  const idLen = v22 ? 3 : 4;
  const headLen = v22 ? 6 : 10;
  const map = v22
    ? { TT2: 'title', TP1: 'artist', TAL: 'album', TCO: 'genre', PIC: 'cover' }
    : { TIT2: 'title', TPE1: 'artist', TALB: 'album', TCON: 'genre', APIC: 'cover' };

  while (pos + headLen <= tag.length) {
    const id = ascii(tag, pos, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break; // relleno
    let fsize;
    if (v22) fsize = u24be(tag, pos + 3);
    else if (major === 4) fsize = synchsafe(tag, pos + 4);
    else fsize = u32be(tag, pos + 4);
    const fflags = v22 ? 0 : tag[pos + 9];
    const start = pos + headLen;
    const end = start + fsize;
    if (fsize <= 0 || end > tag.length) break;
    let frame = tag.subarray(start, end);
    if (major === 4 && (fflags & 0x02)) frame = removeUnsync(frame);
    if (major === 4 && (fflags & 0x01)) frame = frame.subarray(4); // longitud de datos añadida

    const key = map[id];
    if (key === 'cover' && !out.cover) {
      out.cover = parseID3Picture(frame, v22);
    } else if (key && key !== 'cover' && !out[key]) {
      out[key] = clean(decodeText(frame.subarray(1), frame[0]));
    }
    pos = end;
  }
  if (out.genre) out.genre = normalizeGenre(out.genre);
  return out;
}

function parseID3Picture(frame, v22) {
  const enc = frame[0];
  let pos = 1;
  let mime;
  if (v22) {
    const fmt = ascii(frame, 1, 3).toLowerCase();
    mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
    pos = 4;
  } else {
    const endMime = findTerminator(frame, 1, 0);
    mime = ascii(frame, 1, endMime - 1) || 'image/jpeg';
    pos = endMime + 1;
  }
  pos += 1; // tipo de imagen
  const endDesc = findTerminator(frame, pos, enc);
  pos = endDesc + (enc === 1 || enc === 2 ? 2 : 1);
  if (pos >= frame.length) return null;
  if (!mime.includes('/')) mime = 'image/' + mime.toLowerCase();
  return { data: frame.slice(pos), mime };
}

// ---------- ID3v1 (últimos 128 bytes) ----------
async function readID3v1(blob) {
  if (blob.size < 128) return null;
  const b = await readBytes(blob, blob.size - 128, 128);
  if (ascii(b, 0, 3) !== 'TAG') return null;
  const dec = (s, l) => clean(new TextDecoder('iso-8859-1').decode(b.subarray(s, s + l)));
  return {
    title: dec(3, 30),
    artist: dec(33, 30),
    album: dec(63, 30),
    genre: ID3V1_GENRES[b[127]] || '',
  };
}

// ---------- MP4 / M4A ----------
async function readMP4(blob) {
  // Recorremos los átomos de primer nivel leyendo solo sus cabeceras.
  let pos = 0;
  let moov = null;
  let guard = 0;
  while (pos + 8 <= blob.size && guard++ < 1000) {
    const h = await readBytes(blob, pos, 16);
    let size = u32be(h, 0);
    const type = ascii(h, 4, 4);
    let headerLen = 8;
    if (size === 1) {
      size = u32be(h, 8) * 4294967296 + u32be(h, 12);
      headerLen = 16;
    } else if (size === 0) {
      size = blob.size - pos;
    }
    if (size < headerLen) break;
    if (type === 'moov') {
      if (size > 64 * 1024 * 1024) return null; // demasiado grande, no merece la pena
      moov = await readBytes(blob, pos + headerLen, size - headerLen);
      break;
    }
    pos += size;
  }
  if (!moov) return null;

  const ilst = findPath(moov, ['udta', 'meta', 'ilst']);
  if (!ilst) return {};
  const out = {};
  for (const item of children(ilst)) {
    const data = children(item.body).find((c) => c.type === 'data');
    if (!data || data.body.length < 8) continue;
    const kind = u32be(data.body, 0) & 0xffffff;
    const payload = data.body.subarray(8);
    const text = () => clean(new TextDecoder('utf-8').decode(payload));
    switch (item.type) {
      case '©nam': out.title = text(); break;
      case '©ART': out.artist = text(); break;
      case 'aART': if (!out.artist) out.artist = text(); break;
      case '©alb': out.album = text(); break;
      case '©gen': out.genre = text(); break;
      case 'gnre':
        if (!out.genre && payload.length >= 2) out.genre = ID3V1_GENRES[((payload[0] << 8) | payload[1]) - 1] || '';
        break;
      case 'covr':
        if (!out.cover) out.cover = { data: payload.slice(), mime: kind === 14 ? 'image/png' : 'image/jpeg' };
        break;
      default: break;
    }
  }
  return out;
}

// Lista los átomos hijos de un bloque de bytes.
function children(bytes) {
  const list = [];
  let pos = 0;
  while (pos + 8 <= bytes.length) {
    let size = u32be(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    let headerLen = 8;
    if (size === 1) {
      size = u32be(bytes, pos + 8) * 4294967296 + u32be(bytes, pos + 12);
      headerLen = 16;
    } else if (size === 0) {
      size = bytes.length - pos;
    }
    if (size < headerLen || pos + size > bytes.length) break;
    list.push({ type, body: bytes.subarray(pos + headerLen, pos + size) });
    pos += size;
  }
  return list;
}

function findPath(bytes, path) {
  let current = bytes;
  for (const name of path) {
    let kids = children(current);
    let found = kids.find((c) => c.type === name);
    if (!found && name === 'ilst') {
      // Algunos archivos guardan "meta" como átomo completo (4 bytes de versión/flags).
      kids = children(current.subarray(4));
      found = kids.find((c) => c.type === name);
    }
    if (!found) return null;
    current = found.body;
  }
  return current;
}

// ---------- FLAC ----------
async function readFLAC(blob) {
  let offset = 0;
  let head = await readBytes(blob, 0, 10);
  if (ascii(head, 0, 3) === 'ID3') offset = 10 + synchsafe(head, 6); // ID3 delante del FLAC
  head = await readBytes(blob, offset, 4);
  if (ascii(head, 0, 4) !== 'fLaC') return null;
  let pos = offset + 4;
  const out = {};
  for (let i = 0; i < 128; i++) {
    const bh = await readBytes(blob, pos, 4);
    if (bh.length < 4) break;
    const last = (bh[0] & 0x80) !== 0;
    const type = bh[0] & 0x7f;
    const len = u24be(bh, 1);
    if (type === 4) {
      parseVorbisComments(await readBytes(blob, pos + 4, len), out);
    } else if (type === 6 && !out.cover) {
      out.cover = parseFlacPicture(await readBytes(blob, pos + 4, len));
    }
    pos += 4 + len;
    if (last) break;
  }
  if (out.genre) out.genre = normalizeGenre(out.genre);
  return out;
}

function parseVorbisComments(b, out) {
  const dec = new TextDecoder('utf-8');
  let pos = 0;
  const vendorLen = u32le(b, pos);
  pos += 4 + vendorLen;
  const count = u32le(b, pos);
  pos += 4;
  for (let i = 0; i < count && pos + 4 <= b.length; i++) {
    const len = u32le(b, pos);
    pos += 4;
    const entry = dec.decode(b.subarray(pos, pos + len));
    pos += len;
    const eq = entry.indexOf('=');
    if (eq < 0) continue;
    const key = entry.slice(0, eq).toUpperCase();
    const value = clean(entry.slice(eq + 1));
    if (key === 'TITLE' && !out.title) out.title = value;
    else if (key === 'ARTIST' && !out.artist) out.artist = value;
    else if (key === 'ALBUMARTIST' && !out.artist) out.artist = value;
    else if (key === 'ALBUM' && !out.album) out.album = value;
    else if (key === 'GENRE' && !out.genre) out.genre = value;
  }
}

function parseFlacPicture(b) {
  let pos = 4; // tipo de imagen
  const mimeLen = u32be(b, pos); pos += 4;
  const mime = ascii(b, pos, mimeLen) || 'image/jpeg'; pos += mimeLen;
  const descLen = u32be(b, pos); pos += 4 + descLen;
  pos += 16; // ancho, alto, profundidad, colores
  const dataLen = u32be(b, pos); pos += 4;
  if (pos + dataLen > b.length) return null;
  return { data: b.slice(pos, pos + dataLen), mime };
}

// ---------- Punto de entrada ----------
export async function readTags(file) {
  const name = (file.name || '').toLowerCase();
  const head = await readBytes(file, 0, 12);
  const sig4 = ascii(head, 0, 4);
  const sig8 = ascii(head, 4, 4);
  try {
    if (sig4 === 'fLaC' || name.endsWith('.flac')) {
      const r = await readFLAC(file);
      if (r) return r;
    }
    if (sig8 === 'ftyp' || /\.(m4a|mp4|aac|alac)$/.test(name)) {
      const r = await readMP4(file);
      if (r) return r;
    }
    if (ascii(head, 0, 3) === 'ID3') {
      const r = await readID3v2(file);
      if (r && (r.title || r.artist)) return r;
      const v1 = await readID3v1(file);
      return { ...v1, ...stripEmpty(r || {}) };
    }
    return (await readID3v1(file)) || {};
  } catch (err) {
    console.warn('No se pudieron leer los metadatos de', file.name, err);
    return {};
  }
}

function stripEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v) out[k] = v;
  return out;
}
