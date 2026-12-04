// Reproductor: cola, aleatorio, repetir, velocidad y Media Session.
// Usa un único <audio> del documento: en iOS es lo que permite seguir sonando
// en segundo plano (Web Audio se corta al bloquear la pantalla).

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const REPEAT_MODES = ['off', 'all', 'one'];

// WAV de silencio muy corto, para "desbloquear" el audio en iOS con el primer toque.
function silentWavUrl() {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); view.setUint32(4, 36 + samples, true); str(8, 'WAVE');
  str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  str(36, 'data'); view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return 'data:audio/wav;base64,' + btoa(bin);
}

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Player extends EventTarget {
  /**
   * @param {HTMLAudioElement} audio
   * @param {{ resolveSource: (track) => Promise<{url: string, revoke?: () => void}>,
   *           resolveArtwork: (track) => Promise<string|null> }} hooks
   */
  constructor(audio, hooks) {
    super();
    this.audio = audio;
    this.hooks = hooks;
    this.queue = [];      // orden actual (puede estar barajado)
    this.original = [];   // orden original, para desactivar el aleatorio
    this.index = -1;
    this.shuffle = false;
    this.repeat = 'off';
    this.rate = 1;
    this.unlocked = false;
    this.currentSource = null;
    this.loadToken = 0;
    this.errorStreak = 0;
    this.lastPositionUpdate = 0;

    audio.addEventListener('play', () => this.emitState());
    audio.addEventListener('pause', () => this.emitState());
    audio.addEventListener('ended', () => this.onEnded());
    audio.addEventListener('error', () => this.onError());
    audio.addEventListener('loadedmetadata', () => {
      audio.playbackRate = this.rate;
      this.updatePositionState(true);
      this.emit('time');
    });
    audio.addEventListener('timeupdate', () => {
      this.emit('time');
      this.updatePositionState(false);
    });
    audio.addEventListener('ratechange', () => this.updatePositionState(true));
    audio.addEventListener('seeked', () => this.updatePositionState(true));
    audio.addEventListener('playing', () => { this.errorStreak = 0; });

    this.setupMediaSession();
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  emitState() {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = this.audio.paused ? 'paused' : 'playing';
    this.emit('state');
  }

  get current() { return this.queue[this.index] || null; }
  get isPlaying() { return !this.audio.paused; }

  // Llamar de forma síncrona dentro de un toque del usuario, antes de cualquier await.
  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    if (!this.audio.src) {
      this.audio.src = silentWavUrl();
      const p = this.audio.play();
      if (p) p.catch(() => {});
    }
  }

  // ---------- Cola ----------
  async playList(tracks, startIndex = 0, { shuffle = this.shuffle } = {}) {
    if (!tracks.length) return;
    this.unlock();
    this.original = tracks.slice();
    this.shuffle = shuffle;
    if (shuffle) {
      const first = startIndex >= 0 ? tracks[startIndex] : tracks[Math.floor(Math.random() * tracks.length)];
      this.queue = [first, ...shuffled(tracks.filter((t) => t !== first))];
      this.index = 0;
    } else {
      this.queue = tracks.slice();
      this.index = Math.max(0, startIndex);
    }
    this.emit('queue');
    await this.load(this.index, true);
  }

  addToQueue(track) {
    this.queue.push(track);
    if (this.shuffle) this.original.push(track);
    else this.original = this.queue.slice();
    if (this.index < 0) this.index = 0;
    this.emit('queue');
  }

  playNext(track) {
    const pos = this.index < 0 ? 0 : this.index + 1;
    this.queue.splice(pos, 0, track);
    if (this.shuffle) {
      const cur = this.current;
      const oi = cur ? this.original.indexOf(cur) : -1;
      this.original.splice(oi + 1, 0, track);
    } else {
      this.original = this.queue.slice();
    }
    if (this.index < 0) this.index = 0;
    this.emit('queue');
  }

  async jumpTo(i) {
    if (i < 0 || i >= this.queue.length) return;
    this.unlock();
    this.index = i;
    this.emit('queue');
    await this.load(i, true);
  }

  removeFromQueue(i) {
    if (i === this.index || i < 0 || i >= this.queue.length) return;
    const [t] = this.queue.splice(i, 1);
    const oi = this.original.indexOf(t);
    if (oi >= 0) this.original.splice(oi, 1);
    if (i < this.index) this.index--;
    this.emit('queue');
  }

  clearUpcoming() {
    const keep = this.queue.slice(0, this.index + 1);
    this.queue = keep;
    this.original = keep.slice();
    this.emit('queue');
  }

  // Quita de la cola canciones borradas de la biblioteca.
  removeTracks(ids) {
    const set = new Set(ids);
    const cur = this.current;
    const wasCurrentRemoved = cur && set.has(cur.id);
    if (wasCurrentRemoved) this.stop();
    this.queue = this.queue.filter((t) => !set.has(t.id));
    this.original = this.original.filter((t) => !set.has(t.id));
    this.index = wasCurrentRemoved ? -1 : (cur ? this.queue.indexOf(cur) : -1);
    this.emit('queue');
    if (wasCurrentRemoved) this.emit('track');
  }

  // Actualiza los datos de una canción (por ejemplo, tras editarla).
  replaceTrack(track) {
    for (const list of [this.queue, this.original]) {
      for (let i = 0; i < list.length; i++) if (list[i].id === track.id) list[i] = track;
    }
  }

  // ---------- Carga y reproducción ----------
  async load(i, autoplay) {
    const token = ++this.loadToken;
    const track = this.queue[i];
    if (!track) return;
    this.emit('track');
    this.updateMetadata(track);
    let src;
    try {
      src = await this.hooks.resolveSource(track);
    } catch (err) {
      console.error(err);
      src = null;
    }
    if (token !== this.loadToken) { src?.revoke?.(); return; }
    if (!src) { this.onError(); return; }
    this.currentSource?.revoke?.();
    this.currentSource = src;
    this.audio.src = src.url;
    this.audio.playbackRate = this.rate;
    this.audio.defaultPlaybackRate = this.rate;
    if (autoplay) {
      try { await this.audio.play(); } catch (err) {
        if (err.name !== 'AbortError') console.warn('play() rechazado:', err.name);
        this.emitState();
      }
    }
  }

  async play() {
    this.unlock();
    if (this.index < 0 && this.queue.length) this.index = 0;
    if (!this.current) return;
    if (!this.currentSource) { await this.load(this.index, true); return; }
    try { await this.audio.play(); } catch (err) { console.warn(err); }
  }

  pause() { this.audio.pause(); }
  toggle() { return this.audio.paused ? this.play() : this.pause(); }

  stop() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.currentSource?.revoke?.();
    this.currentSource = null;
  }

  async next(fromEnded = false) {
    if (!this.queue.length) return;
    this.unlock();
    if (fromEnded && this.repeat === 'one') {
      this.audio.currentTime = 0;
      try { await this.audio.play(); } catch { /* nada */ }
      return;
    }
    let i = this.index + 1;
    if (i >= this.queue.length) {
      if (this.repeat === 'all') i = 0;
      else {
        // Fin de la cola: paramos al principio de la última canción.
        this.audio.pause();
        if (fromEnded) this.audio.currentTime = 0;
        this.emitState();
        return;
      }
    }
    this.index = i;
    this.emit('queue');
    await this.load(i, true);
  }

  async prev() {
    if (!this.queue.length) return;
    this.unlock();
    if (this.audio.currentTime > 3 || (this.index === 0 && this.repeat !== 'all')) {
      this.audio.currentTime = 0;
      return;
    }
    let i = this.index - 1;
    if (i < 0) i = this.queue.length - 1;
    this.index = i;
    this.emit('queue');
    await this.load(i, true);
  }

  seek(seconds) {
    if (!Number.isFinite(this.audio.duration)) return;
    this.audio.currentTime = Math.max(0, Math.min(seconds, this.audio.duration));
  }

  onEnded() {
    if (this.audio.src.startsWith('data:')) return; // fin del audio de desbloqueo
    this.emit('ended', { track: this.current });
    this.next(true);
  }

  onError() {
    if (!this.current) return;
    if (!this.audio.getAttribute('src') || this.audio.src.startsWith('data:')) return;
    this.errorStreak++;
    this.emit('error', { track: this.current });
    if (this.errorStreak < this.queue.length) setTimeout(() => this.next(), 800);
  }

  // ---------- Modos ----------
  setShuffle(on) {
    if (on === this.shuffle) return;
    const cur = this.current;
    this.shuffle = on;
    if (on) {
      this.original = this.queue.slice();
      const rest = this.queue.filter((_, i) => i !== this.index);
      this.queue = cur ? [cur, ...shuffled(rest)] : shuffled(rest);
      this.index = cur ? 0 : -1;
    } else {
      this.queue = this.original.slice();
      this.index = cur ? this.queue.indexOf(cur) : -1;
    }
    this.emit('queue');
    this.emit('modes');
  }

  cycleRepeat() {
    this.repeat = REPEAT_MODES[(REPEAT_MODES.indexOf(this.repeat) + 1) % REPEAT_MODES.length];
    this.emit('modes');
  }

  setRate(rate) {
    this.rate = rate;
    this.audio.playbackRate = rate;
    this.audio.defaultPlaybackRate = rate;
    this.emit('modes');
  }

  cycleRate() {
    const i = SPEEDS.indexOf(this.rate);
    this.setRate(SPEEDS[(i + 1) % SPEEDS.length]);
  }

  // ---------- Media Session (pantalla de bloqueo, auriculares) ----------
  setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (action, handler) => {
      try { ms.setActionHandler(action, handler); } catch { /* acción no soportada */ }
    };
    set('play', () => this.play());
    set('pause', () => this.pause());
    set('previoustrack', () => this.prev());
    set('nexttrack', () => this.next());
    set('seekto', (e) => {
      if (e.fastSeek && 'fastSeek' in this.audio) this.audio.fastSeek(e.seekTime);
      else this.seek(e.seekTime);
    });
    // No registramos seekbackward/seekforward a propósito: en iOS sustituyen
    // los botones de anterior/siguiente por "±10 s" en la pantalla de bloqueo.
  }

  async updateMetadata(track) {
    if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
    const base = { title: track.title, artist: track.artist, album: track.album || '' };
    navigator.mediaSession.metadata = new MediaMetadata(base);
    try {
      const art = await this.hooks.resolveArtwork(track);
      if (art && this.current === track) {
        navigator.mediaSession.metadata = new MediaMetadata({
          ...base,
          artwork: [{ src: art, sizes: '512x512', type: art.startsWith('data:image/png') ? 'image/png' : 'image/jpeg' }],
        });
      }
    } catch { /* sin carátula */ }
  }

  updatePositionState(force) {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const now = Date.now();
    if (!force && now - this.lastPositionUpdate < 5000) return;
    this.lastPositionUpdate = now;
    const d = this.audio.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: d,
        playbackRate: this.audio.playbackRate || 1,
        position: Math.min(this.audio.currentTime, d),
      });
    } catch { /* valores fuera de rango */ }
  }

  // ---------- Guardar y restaurar estado ----------
  serialize() {
    return {
      queue: this.queue.map((t) => t.id),
      original: this.original.map((t) => t.id),
      index: this.index,
      shuffle: this.shuffle,
      repeat: this.repeat,
      rate: this.rate,
    };
  }

  restore(state, tracksById) {
    if (!state) return;
    const pick = (ids) => (ids || []).map((id) => tracksById.get(id)).filter(Boolean);
    this.queue = pick(state.queue);
    this.original = pick(state.original);
    if (!this.original.length) this.original = this.queue.slice();
    const curId = state.queue?.[state.index];
    this.index = curId ? this.queue.findIndex((t) => t.id === curId) : -1;
    if (this.index < 0 && this.queue.length) this.index = 0;
    this.shuffle = !!state.shuffle;
    this.repeat = REPEAT_MODES.includes(state.repeat) ? state.repeat : 'off';
    this.rate = SPEEDS.includes(state.rate) ? state.rate : 1;
    this.emit('queue');
    this.emit('modes');
    if (this.current) {
      this.emit('track');
      this.updateMetadata(this.current);
    }
  }
}
