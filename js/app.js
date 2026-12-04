// Punto de entrada: une la base de datos, el reproductor y la interfaz.
import * as db from './db.js';
import { Player } from './player.js';
import { importFiles, storageInfo, requestPersist, formatBytes, newId } from './library.js';
import { icon, hydrateIcons } from './icons.js';
import * as jamendo from './jamendo.js';
import * as audius from './audius.js';

const SOURCE_KEY = 'musica.source';
const SOURCE_NAMES = { local: 'Tu biblioteca', jamendo: 'Jamendo', audius: 'Audius' };
const isRemote = (t) => t && t.source !== 'local';
import { escapeHTML, formatTime, normalize, toast, openSheet, confirmSheet, askText, initDialogs } from './ui.js';

const $ = (sel) => document.querySelector(sel);
const STATE_KEY = 'musica.player';
const SORT_KEY = 'musica.sort';

const state = {
  tracks: [],
  byId: new Map(),
  favorites: new Set(),
  playlists: [],
  view: 'library',
  playlistId: null,
  search: '',
  sort: localStorage.getItem(SORT_KEY) || 'recent',
  selecting: false,
  selected: new Set(),
  // Búsqueda online (Audius o Jamendo)
  source: localStorage.getItem(SOURCE_KEY) === 'jamendo' ? 'jamendo' : 'audius',
  results: [],
  resultsById: new Map(),
  query: '',
  offset: 0,
  hasMore: false,
  loading: false,
  searchError: '',
  searched: false,
};

const QUEUE_REMOTE_KEY = 'musica.queueRemote';

// Busca una canción en la biblioteca, en Jamendo guardado o en los resultados actuales.
function findTrack(id) {
  return state.byId.get(id) || state.resultsById.get(id) || null;
}

// ---------- Carátulas (URLs de objeto en caché) ----------
const coverUrls = new Map(); // id -> objectURL | null
async function coverUrl(track) {
  if (isRemote(track)) return track.image || null;
  if (!track || !track.coverSize) return null;
  if (coverUrls.has(track.id)) return coverUrls.get(track.id);
  const blob = await db.getCoverBlob(track.id);
  const url = blob ? URL.createObjectURL(blob) : null;
  coverUrls.set(track.id, url);
  return url;
}
function forgetCover(id) {
  const url = coverUrls.get(id);
  if (url) URL.revokeObjectURL(url);
  coverUrls.delete(id);
}

const coverObserver = 'IntersectionObserver' in window
  ? new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      coverObserver.unobserve(e.target);
      fillCover(e.target);
    }
  }, { rootMargin: '300px' })
  : null;

async function fillCover(img) {
  const url = await coverUrl(findTrack(img.dataset.cover));
  if (url) { img.src = url; img.classList.add('loaded'); }
}

function observeCovers(root) {
  for (const img of root.querySelectorAll('img[data-cover]')) {
    if (coverObserver) coverObserver.observe(img);
    else fillCover(img);
  }
}

// ---------- Reproductor ----------
const player = new Player($('#audio'), {
  async resolveSource(track) {
    if (track.source === 'local') {
      const blob = await db.getAudioBlob(track.id);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      return { url, revoke: () => URL.revokeObjectURL(url) };
    }
    // Solo streaming: el audio de Jamendo y Audius nunca se guarda en el iPhone.
    if (track.source === 'jamendo') return { url: jamendo.streamUrl(track) };
    if (track.source === 'audius') return { url: audius.streamUrl(track) };
    return null;
  },
  // La pantalla de bloqueo de iOS no siempre muestra URLs blob:, así que pasamos un data: URL.
  async resolveArtwork(track) {
    if (isRemote(track)) return track.image || null;
    if (!track.coverSize) return null;
    const blob = await db.getCoverBlob(track.id);
    if (!blob) return null;
    return new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  },
});

function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(player.serialize()));
    // Las canciones online de la cola no están en la base de datos: guardamos sus metadatos (sin audio).
    const remote = player.queue.filter(isRemote);
    localStorage.setItem(QUEUE_REMOTE_KEY, JSON.stringify(remote));
  } catch { /* lleno */ }
}

// ---------- Datos ----------
async function loadData() {
  const [tracks, remote, favs, playlists] = await Promise.all([
    db.getAll('tracks'), db.getAll('remote'), db.getAll('favorites'), db.getAll('playlists'),
  ]);
  state.tracks = tracks; // solo canciones locales
  state.byId = new Map([...remote, ...tracks].map((t) => [t.id, t]));
  state.favorites = new Set(favs.map((f) => f.id));
  state.playlists = playlists.sort((a, b) => a.createdAt - b.createdAt);
}

function sortedTracks(list) {
  const arr = list.slice();
  const coll = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
  if (state.sort === 'title') arr.sort((a, b) => coll.compare(a.title, b.title));
  else if (state.sort === 'artist') arr.sort((a, b) => coll.compare(a.artist, b.artist) || coll.compare(a.album, b.album) || coll.compare(a.title, b.title));
  else arr.sort((a, b) => b.addedAt - a.addedAt);
  return arr;
}

function filteredLibrary() {
  const q = normalize(state.search.trim());
  let list = state.tracks;
  if (q) {
    const words = q.split(/\s+/);
    list = list.filter((t) => {
      const hay = normalize(`${t.title} ${t.artist} ${t.album} ${t.genre}`);
      return words.every((w) => hay.includes(w));
    });
  }
  return sortedTracks(list);
}

// ---------- Plantillas ----------
function trackRow(t, { index, removable = false, selectable = false, showSize = false } = {}) {
  const playing = player.current && player.current.id === t.id;
  const sel = state.selected.has(t.id);
  const sub = showSize
    ? `${escapeHTML(t.artist)} · ${formatBytes((t.size || 0) + (t.coverSize || 0))}`
    : `${isRemote(t) ? `<span class="badge">${SOURCE_NAMES[t.source]}</span>` : ''}${escapeHTML(t.artist)}${t.album ? ' · ' + escapeHTML(t.album) : ''}`;
  return `
    <li class="track${playing ? ' playing' : ''}${sel ? ' selected' : ''}" data-id="${escapeHTML(t.id)}" data-index="${index}">
      ${selectable ? `<span class="check" aria-hidden="true">${sel ? '✓' : ''}</span>` : ''}
      <div class="cover-sm"><img data-cover="${escapeHTML(t.id)}" alt=""></div>
      <div class="track-text">
        <div class="title">${state.favorites.has(t.id) ? icon('heartFill', 'heart') : ''}${escapeHTML(t.title)}</div>
        <div class="sub">${sub}</div>
      </div>
      <span class="dur">${formatTime(t.duration)}</span>
      ${selectable ? '' : `<button class="icon-btn more" type="button" data-action="${removable ? 'more-pl' : 'more'}" aria-label="Más opciones">${icon('more')}</button>`}
    </li>`;
}

function renderList(el, tracks, opts = {}) {
  el.innerHTML = tracks.map((t, i) => trackRow(t, { ...opts, index: i })).join('');
  observeCovers(el);
}

// ---------- Vistas ----------
const SORT_LABELS = { recent: 'Recientes', title: 'Título', artist: 'Artista' };

function renderLibrary() {
  const list = filteredLibrary();
  renderList($('#library-list'), list, { selectable: state.selecting });
  const total = state.tracks.length;
  $('#library-count').textContent = state.search ? `${list.length} de ${total}` : `${total} canciones`;
  $('#library-empty').classList.toggle('hidden', total > 0);
  $('#btn-sort').innerHTML = `${icon('sort')}<span>${SORT_LABELS[state.sort]}</span>`;
  $('#select-bar').classList.toggle('hidden', !state.selecting);
  $('#select-count').textContent = `${state.selected.size} seleccionadas`;
  $('#btn-select').classList.toggle('hidden', state.selecting);
}

function renderPlaylists() {
  const el = $('#playlists-list');
  $('#playlists-count').textContent = `${state.playlists.length} playlists`;
  if (!state.playlists.length) {
    el.innerHTML = '<li class="empty"><p>No tienes playlists.</p><p class="muted">Crea una con «Nueva playlist».</p></li>';
    return;
  }
  el.innerHTML = state.playlists.map((pl) => {
    const tracks = pl.trackIds.map((id) => state.byId.get(id)).filter(Boolean);
    const dur = tracks.reduce((s, t) => s + (t.duration || 0), 0);
    const first = tracks.find((t) => t.coverSize);
    return `
      <li class="card" data-id="${escapeHTML(pl.id)}">
        <div class="cover-sm">${first ? `<img data-cover="${escapeHTML(first.id)}" alt="">` : ''}</div>
        <div class="track-text">
          <div class="title">${escapeHTML(pl.name)}</div>
          <div class="sub">${tracks.length} canciones · ${formatTime(dur)}</div>
        </div>
        <span class="chev" aria-hidden="true">›</span>
      </li>`;
  }).join('');
  observeCovers(el);
}

function currentPlaylist() {
  return state.playlists.find((p) => p.id === state.playlistId) || null;
}
function playlistTracks(pl) {
  return pl ? pl.trackIds.map((id) => findTrack(id)).filter(Boolean) : [];
}

function renderPlaylist() {
  const pl = currentPlaylist();
  if (!pl) { showView('playlists'); return; }
  $('#view-title').textContent = pl.name;
  const tracks = playlistTracks(pl);
  renderList($('#playlist-tracks'), tracks, { removable: true });
  $('#playlist-empty').classList.toggle('hidden', tracks.length > 0);
}

function favoriteTracks() {
  return sortedTracks([...state.byId.values()].filter((t) => state.favorites.has(t.id)));
}

function renderFavorites() {
  const tracks = favoriteTracks();
  renderList($('#favorites-list'), tracks);
  $('#favorites-count').textContent = `${tracks.length} favoritas`;
  $('#favorites-empty').classList.toggle('hidden', tracks.length > 0);
}

async function renderStorage() {
  const size = db.librarySize(state.tracks);
  $('#st-library').textContent = `${formatBytes(size.total)} (${state.tracks.length} canciones)`;
  const info = await storageInfo();
  $('#st-usage').textContent = formatBytes(info.usage);
  $('#st-quota').textContent = formatBytes(info.quota);
  $('#st-persist').textContent = info.persisted == null ? 'No disponible' : info.persisted ? 'Sí' : 'No';
  $('#btn-persist').classList.toggle('hidden', info.persisted !== false);
  $('#st-note').textContent = info.persisted
    ? 'Safari ha aceptado no borrar estos datos automáticamente.'
    : 'Sin almacenamiento persistente, iOS puede borrar la biblioteca si el iPhone se queda sin espacio o si no abres la app en mucho tiempo. Instala la app en la pantalla de inicio para que sea más probable que lo acepte.';
  const biggest = state.tracks.slice().sort((a, b) => (b.size + (b.coverSize || 0)) - (a.size + (a.coverSize || 0))).slice(0, 50);
  renderList($('#storage-list'), biggest, { showSize: true });
}

function renderCurrentView() {
  if (state.view === 'library') renderLibrary();
  else if (state.view === 'playlists') renderPlaylists();
  else if (state.view === 'playlist') renderPlaylist();
  else if (state.view === 'favorites') renderFavorites();
  else if (state.view === 'storage') renderStorage();
  else if (state.view === 'search') renderSearch();
}

function showView(name) {
  state.view = name;
  for (const sec of document.querySelectorAll('.view')) sec.classList.toggle('hidden', sec.id !== `view-${name}`);
  const tab = name === 'playlist' ? 'playlists' : name;
  for (const b of document.querySelectorAll('#tabbar button')) b.classList.toggle('active', b.dataset.view === tab);
  $('#view-title').textContent = $(`#view-${name}`).dataset.title;
  if (name !== 'library' && state.selecting) exitSelect();
  renderCurrentView();
  window.scrollTo(0, 0);
}

// ---------- Reproductor en pantalla ----------
async function renderNowPlaying() {
  const t = player.current;
  $('#mini').classList.toggle('hidden', !t);
  document.body.classList.toggle('has-mini', !!t);
  if (!t) { closePlayer(); return; }
  $('#mini-title').textContent = t.title;
  $('#mini-artist').textContent = t.artist;
  $('#player-title').textContent = t.title;
  $('#player-artist').textContent = t.album ? `${t.artist} — ${t.album}` : t.artist;
  $('#player-fav').innerHTML = icon(state.favorites.has(t.id) ? 'heartFill' : 'heart');
  const credit = $('#player-credit');
  credit.classList.toggle('hidden', !isRemote(t));
  $('#player-source').textContent = isRemote(t) ? `${SOURCE_NAMES[t.source]} · streaming` : 'Tu biblioteca';
  if (isRemote(t)) {
    credit.innerHTML = `${escapeHTML(t.artist)} en <a href="${escapeHTML(t.shareurl)}" target="_blank" rel="noopener">${SOURCE_NAMES[t.source]}</a>`
      + (t.license ? ` · <a href="${escapeHTML(t.license)}" target="_blank" rel="noopener">licencia</a>` : '');
  }
  $('#player-fav').classList.toggle('on', state.favorites.has(t.id));
  const url = await coverUrl(t);
  if (player.current !== t) return;
  for (const img of [$('#mini-cover'), $('#player-cover')]) {
    if (url) { img.src = url; img.classList.add('loaded'); } else { img.removeAttribute('src'); img.classList.remove('loaded'); }
  }
  // Marcar la canción que suena en las listas visibles.
  for (const li of document.querySelectorAll('.track')) li.classList.toggle('playing', li.dataset.id === t.id);
}

function renderPlayState() {
  const svg = icon(player.isPlaying ? 'pause' : 'play');
  $('#btn-play').innerHTML = svg;
  $('#mini-play').innerHTML = svg;
  $('#btn-play').setAttribute('aria-label', player.isPlaying ? 'Pausa' : 'Reproducir');
  $('#mini-play').setAttribute('aria-label', player.isPlaying ? 'Pausa' : 'Reproducir');
}

let seeking = false;
function renderTime() {
  const a = player.audio;
  const dur = Number.isFinite(a.duration) ? a.duration : (player.current?.duration || 0);
  const seek = $('#seek');
  seek.max = String(dur || 0);
  if (!seeking) {
    seek.value = String(a.currentTime || 0);
    $('#time-cur').textContent = formatTime(a.currentTime);
  }
  $('#time-total').textContent = formatTime(dur);
  const pct = dur ? (a.currentTime / dur) * 100 : 0;
  $('#mini-progress-bar').style.width = `${pct}%`;
  seek.style.setProperty('--pct', `${dur ? (Number(seek.value) / dur) * 100 : 0}%`);
}

function renderModes() {
  $('#btn-shuffle').classList.toggle('on', player.shuffle);
  const r = $('#btn-repeat');
  r.classList.toggle('on', player.repeat !== 'off');
  r.innerHTML = icon(player.repeat === 'one' ? 'repeatOne' : 'repeat');
  r.setAttribute('aria-label', { off: 'Repetir: no', all: 'Repetir: todo', one: 'Repetir: una' }[player.repeat]);
  $('#btn-speed').textContent = `${player.rate}×`;
}

function renderQueue() {
  if ($('#queue').classList.contains('hidden')) return;
  const el = $('#queue-list');
  el.innerHTML = player.queue.map((t, i) => `
    <li class="track${i === player.index ? ' playing' : ''}${i < player.index ? ' past' : ''}" data-qindex="${i}">
      <div class="cover-sm"><img data-cover="${escapeHTML(t.id)}" alt=""></div>
      <div class="track-text">
        <div class="title">${escapeHTML(t.title)}</div>
        <div class="sub">${escapeHTML(t.artist)}</div>
      </div>
      ${i === player.index ? `<span class="dur now">${icon('music')}</span>` : `<button class="icon-btn more" type="button" data-action="qremove" aria-label="Quitar de la cola">${icon('close')}</button>`}
    </li>`).join('');
  observeCovers(el);
  el.querySelector('.playing')?.scrollIntoView({ block: 'center' });
}

function openPlayer() {
  $('#player').classList.remove('hidden');
  $('#player').setAttribute('aria-hidden', 'false');
  document.body.classList.add('player-open');
}
function closePlayer() {
  $('#player').classList.add('hidden');
  $('#player').setAttribute('aria-hidden', 'true');
  document.body.classList.remove('player-open');
  $('#queue').classList.add('hidden');
  $('#player-body').classList.remove('hidden');
}

// ---------- Acciones sobre canciones ----------
async function toggleFavorite(t) {
  if (state.favorites.has(t.id)) {
    state.favorites.delete(t.id);
    await db.del('favorites', t.id);
    if (isRemote(t)) await db.pruneRemote(t.id);
    toast('Quitada de favoritos');
  } else {
    await rememberRemote([t]);
    state.favorites.add(t.id);
    await db.put('favorites', { id: t.id });
    toast('Añadida a favoritos');
  }
  await loadData();
  renderCurrentView();
  renderNowPlaying();
}

async function addToPlaylist(tracks) {
  const items = state.playlists.map((pl) => ({
    label: pl.name,
    action: async () => {
      await rememberRemote(tracks);
      const ids = tracks.map((t) => t.id).filter((id) => !pl.trackIds.includes(id));
      pl.trackIds.push(...ids);
      await db.put('playlists', pl);
      toast(ids.length ? `Añadida a «${pl.name}»` : 'Ya estaba en la playlist');
      renderCurrentView();
    },
  }));
  items.push({
    label: 'Nueva playlist…',
    action: async () => {
      const pl = await createPlaylist();
      if (!pl) return;
      await rememberRemote(tracks);
      pl.trackIds.push(...tracks.map((t) => t.id));
      await db.put('playlists', pl);
      toast(`Añadida a «${pl.name}»`);
      renderCurrentView();
    },
  });
  openSheet('Añadir a playlist', items);
}

async function createPlaylist() {
  const name = await askText('Nombre de la playlist');
  if (!name) return null;
  const pl = { id: newId(), name, trackIds: [], createdAt: Date.now() };
  await db.put('playlists', pl);
  state.playlists.push(pl);
  return pl;
}

async function deleteTracks(ids) {
  if (!ids.length) return;
  await db.deleteTracks(ids);
  for (const id of ids) forgetCover(id);
  player.removeTracks(ids);
  await loadData();
  state.selected.clear();
  toast(ids.length === 1 ? 'Canción borrada' : `${ids.length} canciones borradas`);
  renderCurrentView();
  renderNowPlaying();
}

function trackMenu(t, { playlist = null } = {}) {
  const items = [
    {
      label: 'Reproducir ahora',
      action: () => {
        const target = player.index < 0 ? 0 : player.index + 1;
        player.playNext(t);
        player.jumpTo(target);
      },
    },
    { label: 'Reproducir a continuación', action: () => { player.playNext(t); toast('Sonará a continuación'); } },
    { label: 'Añadir a la cola', action: () => { player.addToQueue(t); toast('Añadida a la cola'); } },
    { label: 'Añadir a playlist…', action: () => addToPlaylist([t]) },
    { label: state.favorites.has(t.id) ? 'Quitar de favoritos' : 'Añadir a favoritos', action: () => toggleFavorite(t) },
  ];
  if (playlist) {
    items.push({
      label: 'Quitar de esta playlist',
      action: async () => {
        playlist.trackIds = playlist.trackIds.filter((id) => id !== t.id);
        await db.put('playlists', playlist);
        if (isRemote(t)) await db.pruneRemote(t.id);
        await loadData();
        renderCurrentView();
      },
    });
  }
  if (isRemote(t)) {
    items.push({ label: `Ver en ${SOURCE_NAMES[t.source]}`, action: () => window.open(t.shareurl, '_blank', 'noopener') });
    if (t.license) items.push({ label: 'Ver licencia', action: () => window.open(t.license, '_blank', 'noopener') });
  }
  if (t.source === 'local') {
    items.push({
      label: `Borrar del iPhone (${formatBytes((t.size || 0) + (t.coverSize || 0))})`,
      danger: true,
      action: async () => {
        if (await confirmSheet(`¿Borrar «${t.title}»?`, 'Sí, borrar canción')) deleteTracks([t.id]);
      },
    });
  }
  openSheet(`${t.title} — ${t.artist}`, items);
}

// ---------- Selección múltiple ----------
function enterSelect() {
  state.selecting = true;
  state.selected.clear();
  renderLibrary();
}
function exitSelect() {
  state.selecting = false;
  state.selected.clear();
  if (state.view === 'library') renderLibrary();
}

// ---------- Importar ----------
async function handleImport(files) {
  if (!files.length) return;
  const wasEmpty = state.tracks.length === 0;
  const { added, skipped } = await importFiles(files, state.tracks, (i, n, name) => toast(`Importando ${i}/${n}: ${name}`, 60000));
  await loadData();
  if (added.length && state.view !== 'library') showView('library');
  else renderCurrentView();
  let msg = `${added.length} canciones importadas`;
  if (skipped.length) {
    const reasons = [...new Set(skipped.map((s) => s.reason))].join(', ');
    msg += `. ${skipped.length} omitidas (${reasons})`;
  }
  toast(msg, 5000);
  if (wasEmpty && added.length) {
    // Pedimos almacenamiento persistente al añadir la primera música.
    await requestPersist();
  }
}

// ---------- Eventos ----------
function bindEvents() {
  $('#btn-import').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await handleImport(files);
  });

  for (const b of document.querySelectorAll('#tabbar button')) {
    b.addEventListener('click', () => showView(b.dataset.view));
  }

  // Búsqueda
  let searchTimer = null;
  $('#search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.search = e.target.value; renderLibrary(); }, 150);
  });

  // Barra de la biblioteca
  $('#btn-play-all').addEventListener('click', () => player.playList(filteredLibrary(), 0, { shuffle: false }).then(saveState));
  $('#btn-shuffle-all').addEventListener('click', () => player.playList(filteredLibrary(), -1, { shuffle: true }).then(saveState));
  $('#btn-sort').addEventListener('click', () => {
    const order = ['recent', 'title', 'artist'];
    state.sort = order[(order.indexOf(state.sort) + 1) % order.length];
    localStorage.setItem(SORT_KEY, state.sort);
    renderLibrary();
  });
  $('#btn-select').addEventListener('click', enterSelect);
  $('#btn-select-cancel').addEventListener('click', exitSelect);
  $('#btn-select-all').addEventListener('click', () => {
    const list = filteredLibrary();
    if (state.selected.size === list.length) state.selected.clear();
    else list.forEach((t) => state.selected.add(t.id));
    renderLibrary();
  });
  $('#btn-delete-selected').addEventListener('click', async () => {
    const ids = [...state.selected];
    if (!ids.length) { toast('No has seleccionado nada'); return; }
    const bytes = ids.reduce((s, id) => s + (state.byId.get(id)?.size || 0) + (state.byId.get(id)?.coverSize || 0), 0);
    if (await confirmSheet(`¿Borrar ${ids.length} canciones (${formatBytes(bytes)})?`, 'Sí, borrar')) {
      await deleteTracks(ids);
      exitSelect();
    }
  });

  // Listas de canciones (delegación de eventos)
  const listHandler = (getTracks, opts = {}) => (e) => {
    const li = e.target.closest('li.track');
    if (!li) return;
    const tracks = getTracks();
    const t = findTrack(li.dataset.id);
    if (!t) return;
    if (opts.selectable?.()) {
      if (state.selected.has(t.id)) state.selected.delete(t.id); else state.selected.add(t.id);
      renderLibrary();
      return;
    }
    if (e.target.closest('[data-action]')) {
      trackMenu(t, { playlist: opts.playlist?.() });
      return;
    }
    player.playList(tracks, Number(li.dataset.index), { shuffle: player.shuffle }).then(saveState);
  };
  $('#library-list').addEventListener('click', listHandler(filteredLibrary, { selectable: () => state.selecting }));
  $('#favorites-list').addEventListener('click', listHandler(favoriteTracks));
  $('#playlist-tracks').addEventListener('click', listHandler(() => playlistTracks(currentPlaylist()), { playlist: currentPlaylist }));
  $('#storage-list').addEventListener('click', (e) => {
    const li = e.target.closest('li.track');
    const t = li && state.byId.get(li.dataset.id);
    if (t) trackMenu(t);
  });

  // Playlists
  $('#btn-new-playlist').addEventListener('click', async () => {
    const pl = await createPlaylist();
    if (pl) renderPlaylists();
  });
  $('#playlists-list').addEventListener('click', (e) => {
    const li = e.target.closest('li.card');
    if (!li) return;
    state.playlistId = li.dataset.id;
    showView('playlist');
  });
  $('#btn-playlist-back').addEventListener('click', () => showView('playlists'));
  $('#btn-playlist-play').addEventListener('click', () => {
    const tracks = playlistTracks(currentPlaylist());
    if (tracks.length) player.playList(tracks, 0, { shuffle: player.shuffle }).then(saveState);
  });
  $('#btn-playlist-more').addEventListener('click', () => {
    const pl = currentPlaylist();
    if (!pl) return;
    openSheet(pl.name, [
      { label: 'Reproducir en aleatorio', action: () => player.playList(playlistTracks(pl), -1, { shuffle: true }).then(saveState) },
      { label: 'Añadir todo a la cola', action: () => { playlistTracks(pl).forEach((t) => player.addToQueue(t)); toast('Añadida a la cola'); } },
      {
        label: 'Renombrar',
        action: async () => {
          const name = await askText('Nuevo nombre', pl.name);
          if (!name) return;
          pl.name = name;
          await db.put('playlists', pl);
          renderPlaylist();
        },
      },
      {
        label: 'Borrar playlist (no borra las canciones)',
        danger: true,
        action: async () => {
          if (!(await confirmSheet(`¿Borrar la playlist «${pl.name}»?`, 'Sí, borrar playlist'))) return;
          await db.del('playlists', pl.id);
          state.playlists = state.playlists.filter((p) => p.id !== pl.id);
          showView('playlists');
        },
      },
    ]);
  });

  // Favoritos
  $('#btn-favorites-play').addEventListener('click', () => {
    const tracks = favoriteTracks();
    if (tracks.length) player.playList(tracks, 0, { shuffle: player.shuffle }).then(saveState);
  });

  // Espacio
  $('#btn-persist').addEventListener('click', async () => {
    const ok = await requestPersist();
    toast(ok ? 'Safari ha aceptado el almacenamiento persistente' : 'Safari no lo ha concedido por ahora');
    renderStorage();
  });
  $('#btn-delete-all').addEventListener('click', async () => {
    if (!state.tracks.length) { toast('La biblioteca ya está vacía'); return; }
    const size = db.librarySize(state.tracks).total;
    if (await confirmSheet(`¿Borrar las ${state.tracks.length} canciones (${formatBytes(size)})? Las playlists se quedarán vacías.`, 'Sí, borrar todo')) {
      await deleteTracks(state.tracks.map((t) => t.id));
    }
  });

  // Mini reproductor
  $('#mini').addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    openPlayer();
  });
  $('#mini-play').addEventListener('click', () => player.toggle());
  $('#mini-next').addEventListener('click', () => player.next());

  // Reproductor completo
  $('#player-close').addEventListener('click', closePlayer);
  $('#btn-play').addEventListener('click', () => player.toggle());
  $('#btn-next').addEventListener('click', () => player.next());
  $('#btn-prev').addEventListener('click', () => player.prev());
  $('#btn-shuffle').addEventListener('click', () => player.setShuffle(!player.shuffle));
  $('#btn-repeat').addEventListener('click', () => player.cycleRepeat());
  $('#btn-speed').addEventListener('click', () => player.cycleRate());
  $('#player-fav').addEventListener('click', () => player.current && toggleFavorite(player.current));
  $('#btn-track-more').addEventListener('click', () => player.current && trackMenu(player.current));
  $('#player-queue-btn').addEventListener('click', () => {
    const q = $('#queue');
    const show = q.classList.contains('hidden');
    q.classList.toggle('hidden', !show);
    $('#player-body').classList.toggle('hidden', show);
    renderQueue();
  });
  $('#queue-list').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-qindex]');
    if (!li) return;
    const i = Number(li.dataset.qindex);
    if (e.target.closest('[data-action="qremove"]')) player.removeFromQueue(i);
    else player.jumpTo(i);
  });
  $('#btn-clear-queue').addEventListener('click', () => player.clearUpcoming());

  // Barra de progreso: "input" mueve el número; "change" (al soltar) salta.
  const seek = $('#seek');
  seek.addEventListener('input', () => {
    seeking = true;
    $('#time-cur').textContent = formatTime(Number(seek.value));
    const max = Number(seek.max) || 0;
    seek.style.setProperty('--pct', `${max ? (Number(seek.value) / max) * 100 : 0}%`);
  });
  seek.addEventListener('change', () => {
    player.seek(Number(seek.value));
    seeking = false;
  });

  // Eventos del reproductor
  player.addEventListener('track', renderNowPlaying);
  player.addEventListener('state', renderPlayState);
  player.addEventListener('time', renderTime);
  player.addEventListener('modes', () => { renderModes(); saveState(); });
  player.addEventListener('queue', () => { renderQueue(); saveState(); });
  player.addEventListener('error', (e) => toast(`No se puede reproducir «${e.detail.track.title}». Paso a la siguiente.`));

  // Teclado (útil al probar en el ordenador)
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea') || document.querySelector('dialog[open]')) return;
    if (e.code === 'Space') { e.preventDefault(); player.toggle(); }
    else if (e.code === 'ArrowRight' && e.shiftKey) player.next();
    else if (e.code === 'ArrowLeft' && e.shiftKey) player.prev();
    else if (e.code === 'Escape') closePlayer();
  });
}


// ---------- Jamendo ----------
async function rememberRemote(tracks) {
  for (const t of tracks) {
    if (isRemote(t)) await db.put('remote', t);
  }
}

function setResults(list, append) {
  state.results = append ? state.results.concat(list) : list;
  state.resultsById = new Map(state.results.map((t) => [t.id, t]));
  // Solo Jamendo documenta paginación (offset); Audius devuelve una sola página.
  state.hasMore = state.source === 'jamendo' && list.length >= jamendo.PAGE_SIZE;
}

async function runSearch(append = false) {
  if (state.loading) return;
  state.loading = true;
  state.searchError = '';
  if (!append) state.offset = 0;
  renderSearch();
  const source = state.source;
  try {
    const q = state.query.trim();
    let list;
    if (source === 'audius') list = q ? await audius.searchTracks(q) : await audius.trendingTracks();
    else list = q ? await jamendo.searchTracks(q, state.offset) : await jamendo.popularTracks(state.offset);
    if (source !== state.source) return; // el usuario cambió de fuente mientras tanto
    setResults(list, append);
    state.offset += list.length;
    state.searched = true;
  } catch (err) {
    if (source !== state.source) return;
    state.searchError = err.kind === 'api' && source === 'jamendo' ? `${err.message}. Revisa el Client ID en Ajustes.` : err.message;
    if (!append) setResults([], false);
  } finally {
    state.loading = false;
    renderSearch();
  }
}

const ATTRIBUTION = {
  jamendo: 'Música de <a href="https://www.jamendo.com" target="_blank" rel="noopener">Jamendo</a>, con licencias Creative Commons. Cada canción enlaza a su página y a su licencia desde el menú ⋯.',
  audius: 'Música de <a href="https://audius.co" target="_blank" rel="noopener">Audius</a>, subida por sus artistas. Cada canción enlaza a su página desde el menú ⋯. Solo se muestran canciones gratuitas.',
};

function renderSearch() {
  for (const b of document.querySelectorAll('#source-switch button')) b.classList.toggle('active', b.dataset.source === state.source);
  $('#jamendo-q').placeholder = `Buscar en ${SOURCE_NAMES[state.source]}`;
  $('#search-attribution').innerHTML = ATTRIBUTION[state.source];
  $('#quick-searches').classList.toggle('hidden', state.source !== 'audius');
  const ready = state.source === 'audius' || !!jamendo.getClientId();
  $('#jamendo-setup').classList.toggle('hidden', ready);
  $('#jamendo-search').classList.toggle('hidden', !ready);
  if (!ready) return;
  if (!state.searched && !state.loading && !state.searchError) { runSearch(false); return; }
  const status = $('#jamendo-status');
  if (state.loading && !state.results.length) status.textContent = 'Buscando…';
  else if (state.searchError) status.textContent = state.searchError;
  else if (!state.results.length) status.textContent = state.query ? 'Sin resultados' : '';
  else status.textContent = state.query.trim() ? `${state.results.length} resultados` : (state.source === 'audius' ? 'Tendencias de la semana' : 'Populares esta semana');
  status.classList.toggle('error', !!state.searchError);
  renderList($('#jamendo-list'), state.results);
  $('#btn-jamendo-more').classList.toggle('hidden', !state.hasMore || !!state.searchError);
  $('#btn-jamendo-more').textContent = state.loading ? 'Cargando…' : 'Cargar más';
  $('#btn-jamendo-play').classList.toggle('hidden', !state.results.length);
}

function renderClientId() {
  const id = jamendo.getClientId();
  $('#st-clientid').textContent = id ? `${id.slice(0, 4)}…${id.slice(-2)}` : 'No configurado';
}

function bindJamendo() {
  for (const form of document.querySelectorAll('[data-clientid-form]')) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = form.elements.clientId.value.trim();
      if (!value) { toast('Pega primero tu Client ID'); return; }
      jamendo.setClientId(value);
      form.reset();
      state.searched = false;
      state.searchError = '';
      toast('Client ID guardado en este iPhone');
      renderClientId();
      renderCurrentView();
    });
  }

  $('#btn-jamendo-test').addEventListener('click', async () => {
    const out = $('#jamendo-test-result');
    out.textContent = 'Probando…';
    try {
      await jamendo.testConnection();
      out.textContent = '✓ Conexión correcta con Jamendo.';
    } catch (err) {
      out.textContent = `✗ ${err.message}`;
    }
  });

  let timer = null;
  $('#jamendo-q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.query = e.target.value;
      runSearch(false);
    }, 450);
  });
  $('#jamendo-form').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    state.query = $('#jamendo-q').value;
    $('#jamendo-q').blur(); // cierra el teclado en iOS
    runSearch(false);
  });
  $('#btn-jamendo-more').addEventListener('click', () => runSearch(true));
  for (const b of document.querySelectorAll('#source-switch button')) {
    b.addEventListener('click', () => {
      if (state.source === b.dataset.source) return;
      state.source = b.dataset.source;
      localStorage.setItem(SOURCE_KEY, state.source);
      state.query = $('#jamendo-q').value;
      state.searched = false;
      state.searchError = '';
      setResults([], false);
      renderSearch();
    });
  }
  $('#quick-searches').addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (!b) return;
    $('#jamendo-q').value = b.dataset.q;
    state.query = b.dataset.q;
    runSearch(false);
  });
  $('#btn-audius-test').addEventListener('click', async () => {
    const out = $('#audius-test-result');
    out.textContent = 'Probando…';
    try {
      await audius.testConnection();
      out.textContent = '✓ Conexión correcta con Audius.';
    } catch (err) {
      out.textContent = `✗ ${err.message}`;
    }
  });
  $('#btn-jamendo-play').addEventListener('click', () => {
    if (state.results.length) player.playList(state.results, 0, { shuffle: player.shuffle }).then(saveState);
  });
  $('#jamendo-list').addEventListener('click', (e) => {
    const li = e.target.closest('li.track');
    if (!li) return;
    const t = findTrack(li.dataset.id);
    if (!t) return;
    if (e.target.closest('[data-action]')) { trackMenu(t); return; }
    player.playList(state.results, Number(li.dataset.index), { shuffle: player.shuffle }).then(saveState);
  });
  renderClientId();
}


// ---------- PWA: service worker y actualizaciones ----------
function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function showUpdate(worker) {
  const bar = $('#update-bar');
  bar.classList.remove('hidden');
  $('#btn-update').onclick = () => {
    $('#btn-update').disabled = true;
    worker.postMessage('SKIP_WAITING');
  };
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    const hadController = !!navigator.serviceWorker.controller;
    if (reg.waiting && hadController) showUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener('statechange', () => {
        // Solo avisamos si ya había una versión anterior funcionando.
        if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(w);
      });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    });
    // iOS apenas busca actualizaciones en apps instaladas: lo pedimos al volver a la app.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  } catch (err) {
    console.warn('No se pudo registrar el service worker:', err);
  }
}

// ---------- Arranque ----------
async function init() {
  hydrateIcons();
  initDialogs();
  bindEvents();
  try {
    await loadData();
  } catch (err) {
    console.error(err);
    toast('No se pudo abrir la base de datos. ¿Estás en modo privado?', 8000);
  }
  try {
    const remoteQueue = JSON.parse(localStorage.getItem(QUEUE_REMOTE_KEY) || '[]');
    const known = new Map(state.byId);
    for (const t of remoteQueue) if (!known.has(t.id)) known.set(t.id, t);
    player.restore(JSON.parse(localStorage.getItem(STATE_KEY) || 'null'), known);
  } catch { /* estado guardado inválido */ }
  renderModes();
  renderPlayState();
  renderNowPlaying();
  bindJamendo();
  $('#install-hint').classList.toggle('hidden', isInstalled());
  registerServiceWorker();
  // Sin canciones locales, empezamos en Buscar.
  showView(state.tracks.length ? 'library' : 'search');
}

init();
