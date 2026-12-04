// Punto de entrada: une la base de datos, el reproductor y la interfaz.
import * as db from './db.js';
import { Player } from './player.js';
import { importFiles, storageInfo, requestPersist, formatBytes, newId } from './library.js';
import { icon, hydrateIcons } from './icons.js';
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
};

// ---------- Carátulas (URLs de objeto en caché) ----------
const coverUrls = new Map(); // id -> objectURL | null
async function coverUrl(track) {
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
  const url = await coverUrl(state.byId.get(img.dataset.cover));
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
    return null; // Jamendo llegará en la fase 3
  },
  // La pantalla de bloqueo de iOS no siempre muestra URLs blob:, así que pasamos un data: URL.
  async resolveArtwork(track) {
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
  try { localStorage.setItem(STATE_KEY, JSON.stringify(player.serialize())); } catch { /* lleno */ }
}

// ---------- Datos ----------
async function loadData() {
  const [tracks, favs, playlists] = await Promise.all([db.getAll('tracks'), db.getAll('favorites'), db.getAll('playlists')]);
  state.tracks = tracks;
  state.byId = new Map(tracks.map((t) => [t.id, t]));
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
    : `${escapeHTML(t.artist)}${t.album ? ' · ' + escapeHTML(t.album) : ''}`;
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
  return pl ? pl.trackIds.map((id) => state.byId.get(id)).filter(Boolean) : [];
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
  return sortedTracks(state.tracks.filter((t) => state.favorites.has(t.id)));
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
    toast('Quitada de favoritos');
  } else {
    state.favorites.add(t.id);
    await db.put('favorites', { id: t.id });
    toast('Añadida a favoritos');
  }
  renderCurrentView();
  renderNowPlaying();
}

async function addToPlaylist(tracks) {
  const items = state.playlists.map((pl) => ({
    label: pl.name,
    action: async () => {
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
        renderCurrentView();
      },
    });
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
  renderCurrentView();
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
    const t = state.byId.get(li.dataset.id);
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
    player.restore(JSON.parse(localStorage.getItem(STATE_KEY) || 'null'), state.byId);
  } catch { /* estado guardado inválido */ }
  renderModes();
  renderPlayState();
  renderNowPlaying();
  showView('library');
}

init();
