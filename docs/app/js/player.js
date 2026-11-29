'use strict';
/*
  NothTune Mobile — воспроизведение.
  Один <audio>, очередь NothCore, Media Session для экрана блокировки,
  сохранение позиции и очереди между запусками.
*/
NT.Player = (function () {
  const audio = new Audio();
  audio.preload = 'metadata';
  audio.setAttribute('playsinline', '');
  audio.style.display = 'none';

  let objectUrl = '';
  let pendingSeek = 0;
  let errorShown = 0;
  let startedFor = null;
  let saveTimer = 0;
  let posTimer = 0;
  let initialized = false;

  const saveQueueSoon = NT.debounce(() => {
    if (!NT.Q) return;
    try { NT.DB.putKV('queue', NT.Q.serialize()); } catch (e) {}
  }, 450);

  function emitState() {
    NT.emit('state', { playing: isPlaying(), track: NT.cur });
  }
  function isPlaying() { return !audio.paused && !audio.ended && !!NT.cur; }

  /* ---------- медиа-сессия ---------- */
  function setPositionState() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    try {
      if (!audio.duration || !isFinite(audio.duration) || audio.duration <= 0) return;
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(Math.max(audio.currentTime, 0), audio.duration)
      });
    } catch (e) {}
  }
  function updateMetadata(t) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t ? t.title : NT.t('common.nothingPlaying'),
        artist: t ? NT.artistName(t) : NT.t('common.chooseTrack'),
        album: t ? (t.album || '') : '',
        artwork: t ? NT.Lib.mediaArtwork(t) : []
      });
    } catch (e) {}
  }
  function bindMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) {} };
    set('play', () => play());
    set('pause', () => pause());
    set('stop', () => { pause(); seek(0); });
    set('previoustrack', () => prev());
    set('nexttrack', () => next(true));
    set('seekbackward', d => seekBy(-(d && d.seekOffset || 10)));
    set('seekforward', d => seekBy(d && d.seekOffset || 10));
    set('seekto', d => { if (d && typeof d.seekTime === 'number') seek(d.seekTime); });
  }

  /* ---------- загрузка трека ---------- */
  function load(t, autoplay, opts) {
    opts = opts || {};
    if (!t || !t.file) return false;
    try { audio.pause(); } catch (e) {}
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (e) {} objectUrl = ''; }
    try {
      objectUrl = URL.createObjectURL(t.file);
      audio.src = objectUrl;
      audio.load();
    } catch (e) {
      NT.toast(NT.t('toast.fileFail'), 'err');
      return false;
    }
    NT.cur = t;
    startedFor = null;
    pendingSeek = Math.max(0, Number(opts.seek) || 0);
    if (!opts.keepPos) NT.S.lastPos = 0;
    NT.S.lastId = t.id;
    NT.saveS();
    updateMetadata(t);
    emitState();
    NT.emit('track', { track: t, autoplay: !!autoplay });
    if (autoplay) play();
    return true;
  }

  function play() {
    if (!NT.cur) {
      const id = NT.Q && NT.Q.current();
      if (id && NT.byId.has(id)) return load(NT.byId.get(id), true, { seek: NT.S.lastPos || 0 });
      if (NT.tracks.length) return playTrack(NT.tracks[0].id);
      NT.toast(NT.t('toast.noTracks'));
      return;
    }
    if (audio.ended || (audio.duration && audio.currentTime >= audio.duration - 0.05)) {
      try { audio.currentTime = 0; } catch (e) {}
    }
    const p = audio.play();
    if (p && p.catch) p.catch(err => {
      if (err && (err.name === 'AbortError')) return;
      if (err && err.name === 'NotAllowedError') NT.toast(NT.t('player.autoplayBlocked'));
      else if (Date.now() - errorShown > 2500) { errorShown = Date.now(); NT.toast(NT.t('player.playbackError'), 'err'); }
    });
  }
  function pause() {
    try { audio.pause(); } catch (e) {}
    saveState();
  }
  function toggle() {
    if (isPlaying()) pause();
    else play();
  }
  function seek(t) {
    if (!NT.cur) return;
    try {
      const d = audio.duration;
      audio.currentTime = NT.clamp(Number(t) || 0, 0, isFinite(d) && d > 0 ? d : Number(t) || 0);
    } catch (e) {}
    setPositionState();
    emitTime();
  }
  function seekBy(delta) {
    if (!NT.cur) return;
    seek(audio.currentTime + delta);
  }
  function emitTime() {
    NT.emit('time', {
      position: audio.currentTime || 0,
      duration: isFinite(audio.duration) ? audio.duration : (NT.cur ? NT.cur.dur : 0),
      buffered: audio.buffered && audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0
    });
  }

  /* ---------- очередь ---------- */
  function playTrack(id, opts) {
    opts = opts || {};
    const t = NT.byId.get(id);
    if (!t) { NT.toast(NT.t('trm.notFound'), 'err'); return false; }
    if (Array.isArray(opts.queue) && opts.queue.length) {
      NT.Q.start(opts.queue, id, opts.ctx || '');
    } else {
      const pool = NT.Q.state.pool;
      if (pool.includes(id)) {
        if (NT.Q.current() !== id) NT.Q.jump(id);
      } else {
        NT.Q.start(NT.Lib.allIds(), id, 'library');
      }
    }
    load(t, true, { seek: Math.max(0, Number(opts.seek) || 0) });
    return true;
  }
  function playList(ids, startId, ctx, shuffle) {
    ids = [...new Set((ids || []).filter(id => NT.byId.has(id)))];
    if (!ids.length) { NT.toast(NT.t('toast.playlistEmpty')); return false; }
    if (shuffle) NT.Q.setShuffle(true);
    const start = startId && ids.includes(startId) ? startId : (shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]);
    NT.Q.start(ids, start, ctx || 'list');
    return load(NT.byId.get(start), true, { seek: 0 });
  }
  function next(manual) {
    if (!NT.Q) return;
    const r = NT.Q.next({ manual: !!manual });
    if (r && r.id != null) {
      if (r.replay) { try { audio.currentTime = 0; } catch (e) {} play(); }
      else {
        const t = NT.byId.get(r.id);
        if (t) load(t, true, { seek: 0 });
        else if (NT.Q.state.failStreak < 10) next(manual);
      }
    } else if (r && r.end) {
      saveState();
      emitState();
      NT.toast(NT.t('player.endOfQueue'));
    }
  }
  function prev() {
    if (!NT.Q || !NT.cur) return;
    if (audio.currentTime > 4) { seek(0); return; }
    const r = NT.Q.prev();
    if (r && r.id != null) {
      if (r.restart) { seek(0); play(); }
      else {
        const t = NT.byId.get(r.id);
        if (t) load(t, true, { seek: 0 });
      }
    }
  }
  function queueJump(id) {
    if (!NT.Q || !NT.byId.has(id)) return;
    const r = NT.Q.jump(id);
    if (r && r.replay) { seek(0); play(); }
    else if (r && r.id != null) load(NT.byId.get(r.id), true, { seek: 0 });
  }
  function pinNext(id) { return NT.Q && NT.Q.pinNext(id); }
  function pinLast(id) { return NT.Q && NT.Q.pinLast(id); }
  function dequeue(id) { return NT.Q && NT.Q.dequeue(id); }
  function reshuffleUpcoming() { if (NT.Q) NT.Q.reshuffleUpcoming(); }
  function setShuffle(on) { if (NT.Q) NT.Q.setShuffle(!!on); }
  function cycleRepeat() {
    if (!NT.Q) return 'off';
    const cur = NT.Q.state.repeat;
    const nx = cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off';
    NT.Q.setRepeat(nx);
    NT.toast(nx === 'off' ? NT.t('q.repeatOff') : nx === 'all' ? NT.t('q.repeatAll') : NT.t('q.repeatOne'));
    return nx;
  }

  /* ---------- восстановление и сброс ---------- */
  async function restore() {
    let data = null;
    try { data = await NT.DB.getKV('queue'); } catch (e) {}
    const libSet = new Set(NT.byId.keys());
    let restored = false;
    if (data && data.v === 1 && Array.isArray(data.pool)) {
      try { restored = NT.Q.restore(data, { lib: libSet }); } catch (e) { restored = false; }
    }
    if (!restored) {
      NT.Q.setPool([...libSet]);
      NT.Q.setShuffle(false);
      NT.Q.setRepeat('off');
    }
    let id = NT.Q.current();
    if (!id && NT.S.lastId && NT.byId.has(NT.S.lastId)) {
      const pool = NT.Q.state.pool.length ? NT.Q.state.pool : [...libSet];
      if (pool.length) { NT.Q.start(pool, NT.S.lastId, NT.Q.state.ctx || 'library'); id = NT.S.lastId; }
    }
    if (id && NT.byId.has(id)) {
      const tr = NT.byId.get(id);
      let pos = (NT.S.lastId === id && NT.S.resume) ? (NT.S.lastPos || 0) : 0;
      // Не восстанавливаем позицию в самом конце: иначе плеер выглядит завершённым.
      if (pos > 0 && tr.dur && pos >= tr.dur - 1) pos = 0;
      load(tr, false, { seek: pos, keepPos: true });
    } else {
      updateMetadata(null);
      NT.emit('track', { track: null, autoplay: false });
    }
    emitState();
    NT.emit('queue');
  }

  function afterCurrentRemoved() {
    if (NT.cur && NT.byId.has(NT.cur.id)) return;
    const wasPlaying = isPlaying();
    try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (e) {}
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (e) {} objectUrl = ''; }
    NT.cur = null;
    updateMetadata(null);
    const r = NT.Q ? NT.Q.next({ manual: true }) : null;
    if (r && r.id != null && NT.byId.has(r.id)) load(NT.byId.get(r.id), wasPlaying, { seek: 0 });
    else { emitState(); NT.emit('track', { track: null, autoplay: false }); }
  }

  function reset() {
    try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (e) {}
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (e) {} objectUrl = ''; }
    NT.cur = null;
    NT.S.lastId = null; NT.S.lastPos = 0;
    NT.saveS();
    if (NT.Q) {
      NT.Q = NothCore.createPlayQueue({ smart: NT.S.smart });
      NT.Q.setListener(queueChanged);
    }
    updateMetadata(null);
    if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'none'; } catch (e) {} }
    NT.emit('track', { track: null, autoplay: false });
    NT.emit('state', { playing: false, track: null });
    NT.emit('queue');
    try { NT.DB.deleteKV('queue'); } catch (e) {}
  }

  /* ---------- события audio ---------- */
  function queueChanged() {
    saveQueueSoon();
    NT.emit('queue');
    emitState();
  }
  function saveState() {
    if (NT.cur) {
      NT.S.lastId = NT.cur.id;
      NT.S.lastPos = audio.currentTime || 0;
    }
    NT.S.lastAt = Date.now();
    NT.saveS();
    saveQueueSoon();
  }

  function bindAudio() {
    audio.addEventListener('playing', () => {
      if (NT.cur) {
        NT.Q.markStarted(NT.cur.id);
        if (startedFor !== NT.cur.id) {
          startedFor = NT.cur.id;
          NT.cur.playCount = (NT.cur.playCount || 0) + 1;
          NT.cur.lastPlayed = Date.now();
          try { NT.DB.putTrack(NT.cur); } catch (e) {}
        }
      }
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'playing'; } catch (e) {} }
      setPositionState();
      emitState();
    });
    audio.addEventListener('pause', () => {
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {} }
      saveState();
      emitState();
    });
    audio.addEventListener('timeupdate', () => {
      emitTime();
      if (Date.now() - posTimer > 1000) { posTimer = Date.now(); setPositionState(); }
      if (Date.now() - saveTimer > 5000) { saveTimer = Date.now(); saveState(); }
    });
    audio.addEventListener('loadedmetadata', () => {
      if (pendingSeek > 0) {
        try { audio.currentTime = Math.min(pendingSeek, audio.duration || pendingSeek); } catch (e) {}
        pendingSeek = 0;
      }
      if (NT.cur && isFinite(audio.duration) && audio.duration > 0 && Math.abs((NT.cur.dur || 0) - audio.duration) > 1) {
        NT.cur.dur = audio.duration;
        try { NT.DB.putTrack(NT.cur); } catch (e) {}
        NT.emit('duration', { id: NT.cur.id, dur: audio.duration });
      }
      setPositionState();
      emitTime();
    });
    audio.addEventListener('ended', () => {
      if (!NT.cur) return;
      const r = NT.Q.ended(NT.cur.id);
      if (r && r.id != null && NT.byId.has(r.id)) load(NT.byId.get(r.id), true, { seek: 0 });
      else {
        saveState();
        emitState();
        NT.emit('ended');
      }
    });
    audio.addEventListener('error', () => {
      // Старое событие после смены src не должно переключать трек.
      if (!NT.cur || !audio.src) return;
      if (!audio.error || audio.error.code === 1) return;
      if (Date.now() - errorShown < 2500) return;
      errorShown = Date.now();
      NT.toast(NT.t('player.playbackError'), 'err');
      const r = NT.Q ? NT.Q.fail(NT.cur.id) : null;
      if (r && r.id != null && NT.byId.has(r.id)) load(NT.byId.get(r.id), true, { seek: 0 });
      else { emitState(); NT.emit('ended'); }
    });
    audio.addEventListener('seeked', () => { setPositionState(); emitTime(); saveState(); });
  }

  function init() {
    if (initialized) return;
    initialized = true;
    document.body.appendChild(audio);
    NT.Q = NothCore.createPlayQueue({ smart: NT.S.smart });
    NT.Q.setListener(queueChanged);
    bindAudio();
    bindMediaSession();
    NT.S.smart = NT.S.smart !== false;
    restore();
    window.addEventListener('pagehide', saveState);
    document.addEventListener('visibilitychange', () => { if (document.hidden) saveState(); });
  }

  return {
    init, load, play, pause, toggle, seek, seekBy, next, prev,
    playTrack, playList, queueJump, pinNext, pinLast, dequeue, reshuffleUpcoming,
    setShuffle, cycleRepeat, restore, reset, afterCurrentRemoved, saveState,
    isPlaying, isCurrent: id => !!(NT.cur && NT.cur.id === id),
    get audio() { return audio; },
    get current() { return NT.cur; },
    position: () => audio.currentTime || 0,
    duration: () => (isFinite(audio.duration) ? audio.duration : (NT.cur ? NT.cur.dur : 0))
  };
})();
