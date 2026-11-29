'use strict';
/*
  NothTune Mobile — библиотека.
  Импорт файлов в IndexedDB, плейлисты, обложки, тексты, кэш исполнителей.
*/
NT.Lib = (function () {
  const AUDIO_RE = /\.(mp3|flac|m4a|m4b|aac|ogg|oga|opus|wav|weba|mp4)$/i;
  const LRC_RE = /\.(lrc|txt)$/i;
  const IMG_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
  const sigSet = new Set();
  let importing = false, cancelled = false;
  let scanRunning = false;

  const norm = s => String(s || '').trim().toLowerCase();
  const dirOf = rel => rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const noExt = rel => rel.replace(/\.[^./]+$/, '');
  const baseName = rel => rel.slice(rel.lastIndexOf('/') + 1);

  function isAudio(f) {
    if (!f) return false;
    if (f.type && f.type.startsWith('audio/')) return true;
    if (f.type === 'video/mp4' && /\.(m4a|m4b)$/i.test(f.name)) return true;
    return AUDIO_RE.test(f.name) && !/^video\//.test(f.type || '');
  }
  function isLrc(f) { return !!f && LRC_RE.test(f.name) && !isAudio(f); }
  function isImg(f) { return !!f && (IMG_RE.test(f.name) || (f.type || '').startsWith('image/')); }

  function sortTracks(list) {
    const mode = NT.S.sort;
    const cmp = (a, b) => String(a || '').localeCompare(String(b || ''), NT.S.lang === 'ru' ? 'ru' : undefined, { sensitivity: 'base', numeric: true });
    list.sort((a, b) => {
      if (mode === 'recent') return (b.added || 0) - (a.added || 0) || cmp(a.title, b.title);
      if (mode === 'duration') return (a.dur || 0) - (b.dur || 0) || cmp(a.title, b.title);
      if (mode === 'title') return cmp(a.title, b.title) || cmp(a.artist, b.artist);
      return cmp(a.artist, b.artist) || cmp(a.album, b.album) || (a.no || 0) - (b.no || 0) || cmp(a.title, b.title);
    });
    return list;
  }

  async function init() {
    await NT.DB.open();
    const raw = await NT.DB.allTracks();
    NT.tracks = [];
    NT.byId.clear();
    sigSet.clear();
    for (const rec of raw) {
      if (!rec || !rec.id || !rec.file) continue;
      if (typeof rec.file.arrayBuffer !== 'function') continue;
      NT.tracks.push(rec);
      NT.byId.set(rec.id, rec);
      sigSet.add(rec.sig || rec.id);
    }
    sortTracks(NT.tracks);
    try {
      const pl = await NT.DB.getKV('playlists');
      NT.PL = Array.isArray(pl) ? pl.filter(p => p && p.id && Array.isArray(p.ids)) : [];
    } catch (e) { NT.PL = []; }
    try {
      const artists = await NT.DB.allArtists();
      for (const a of artists) {
        if (!a || !a.key) continue;
        NT.artistCache.set(a.key, a);
        if (a.photo) {
          try { NT.artistUrls.set(a.key, URL.createObjectURL(a.photo)); } catch (e) {}
        }
      }
    } catch (e) {}
    NT.ready = true;
    return NT.tracks.length;
  }

  /* ---------- обложки ---------- */
  function coverURL(t) {
    if (!t) return '';
    if (NT.coverCache.has(t.id)) return NT.coverCache.get(t.id);
    let url = '';
    if (t.art) {
      try { url = URL.createObjectURL(t.art); } catch (e) {}
    }
    if (!url) {
      // Одна сгенерированная обложка на альбом (или на трек, если альбома нет).
      const key = t.album
        ? 'a|' + t.album + '|' + (t.albumArtist || t.artist || '')
        : 't|' + (t.title || '') + '|' + (t.artist || '');
      if (!NT.genCache.has(key)) NT.genCache.set(key, NT.Tags.genCover(t.album || t.artist || t.title || '♪'));
      url = NT.genCache.get(key);
    }
    NT.coverCache.set(t.id, url);
    return url;
  }
  function dropCover(id) {
    const u = NT.coverCache.get(id);
    if (u && u.startsWith('blob:')) { try { URL.revokeObjectURL(u); } catch (e) {} }
    NT.coverCache.delete(id);
  }
  function mediaArtwork(t) {
    if (!t) return [];
    if (t.art) {
      const type = t.art.type || 'image/jpeg';
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.controller) {
          return [{ src: new URL('__cover/' + encodeURIComponent(t.id), location.href).href, sizes: '512x512', type }];
        }
      } catch (e) {}
      const u = coverURL(t);
      if (u && !u.startsWith('data:')) return [{ src: u, sizes: '512x512', type }];
    }
    const g = coverURL(t);
    return g ? [{ src: g, sizes: '320x320', type: 'image/png' }] : [];
  }

  /* ---------- обложки из папки ---------- */
  function pickFolderCover(images, base) {
    if (!images || !images.length) return null;
    const b = base.toLowerCase();
    const exact = images.find(f => baseName(f.name).replace(/\.[^.]+$/, '').toLowerCase() === b);
    if (exact) return exact;
    const pref = ['cover', 'folder', 'front', 'album', 'artwork', 'thumb'];
    for (const p of pref) {
      const hit = images.find(f => baseName(f.name).replace(/\.[^.]+$/, '').toLowerCase() === p);
      if (hit) return hit;
    }
    return images[0] || null;
  }

  /* ---------- импорт ---------- */
  function setProgress(cb, data) { try { cb && cb(data); } catch (e) {} }

  async function importFiles(fileList, opts) {
    opts = opts || {};
    if (importing) return { busy: true };
    importing = true; cancelled = false;
    const all = [...fileList];
    const audio = all.filter(isAudio);
    const lrcs = all.filter(isLrc);
    const images = all.filter(isImg);
    const summary = { added: 0, skipped: 0, lyrics: 0, failed: 0, cancelled: false, total: audio.length };
    if (!audio.length) {
      importing = false;
      if (lrcs.length) {
        const n = await attachLyricsFiles(lrcs);
        summary.lyrics = n;
        return summary;
      }
      return summary;
    }

    const byDir = new Map();
    for (const f of images) {
      const d = dirOf(f.webkitRelativePath || f.name);
      if (!byDir.has(d)) byDir.set(d, []);
      byDir.get(d).push(f);
    }

    let done = 0;
    let wake = null;
    try {
      if (navigator.wakeLock && navigator.wakeLock.request) wake = await navigator.wakeLock.request('screen');
    } catch (e) {}

    setProgress(opts.onProgress, { phase: 'start', done: 0, total: audio.length, added: 0, skipped: 0 });

    const queue = audio.slice();
    let cursor = 0;
    const folderCovers = new Map();

    async function coverFromImage(pick) {
      if (!pick) return null;
      if (!folderCovers.has(pick)) {
        folderCovers.set(pick, (async () => {
          try { return await NT.Tags.shrinkImage(pick, 900); } catch (e) { return pick; }
        })());
      }
      return folderCovers.get(pick);
    }

    async function one(f) {
      if (cancelled) return;
      const rel = f.webkitRelativePath || f.name;
      const sig = rel + '|' + f.size + '|' + (f.lastModified || 0);
      if (sigSet.has(sig)) { summary.skipped++; done++; setProgress(opts.onProgress, { phase: 'read', done, total: audio.length, name: f.name, added: summary.added, skipped: summary.skipped }); return; }
      let tags = {};
      try { tags = await NT.Tags.read(f); } catch (e) { tags = {}; }
      const fn = NT.Tags.fromName(f.name);
      let art = null;
      if (tags.cover) {
        try { art = await NT.Tags.shrinkImage(tags.cover, 900); } catch (e) { art = tags.cover; }
      }
      if (!art) {
        const imgs = byDir.get(dirOf(rel));
        const pick = pickFolderCover(imgs, noExt(baseName(rel)));
        if (pick) art = await coverFromImage(pick);
      }
      let dur = 0;
      try { dur = await NT.Tags.duration(f); } catch (e) {}
      if (cancelled) return;
      const id = 't' + NT.hash(sig) + (NT.byId.has('t' + NT.hash(sig)) ? NT.uid().slice(0, 3) : '');
      const rec = {
        id,
        sig,
        rel,
        name: f.name,
        size: f.size,
        mtime: f.lastModified || 0,
        title: tags.title || fn.title || 'Без названия',
        artist: tags.artist || fn.artist || '',
        album: tags.album || '',
        albumArtist: tags.albumArtist || '',
        no: tags.no || 0,
        year: tags.year || 0,
        genre: tags.genre || '',
        dur,
        file: f,
        art: art || null,
        added: Date.now(),
        playCount: 0,
        lastPlayed: 0
      };
      if (NT.byId.has(id)) return;
      NT.tracks.push(rec);
      NT.byId.set(id, rec);
      sigSet.add(sig);
      const ok = await NT.DB.putTrack(rec);
      if (ok === null && NT.DB.available) {
        summary.failed++;
        NT.tracks.pop();
        NT.byId.delete(id);
        sigSet.delete(sig);
      } else {
        summary.added++;
        if (tags.lyrics) {
          await NT.DB.putLyric({ id, text: tags.lyrics, source: 'tag', updated: Date.now() });
          summary.lyrics++;
        }
      }
      done++;
      setProgress(opts.onProgress, { phase: 'read', done, total: audio.length, name: f.name, added: summary.added, skipped: summary.skipped });
    }

    const workers = Array.from({ length: 3 }, async () => {
      while (cursor < queue.length && !cancelled) {
        const f = queue[cursor++];
        try { await one(f); } catch (e) { summary.failed++; done++; }
      }
    });
    await Promise.all(workers);
    summary.cancelled = cancelled;

    sortTracks(NT.tracks);
    if (lrcs.length) {
      setProgress(opts.onProgress, { phase: 'lyrics', done, total: audio.length, added: summary.added, skipped: summary.skipped });
      const n = await attachLyricsFiles(lrcs);
      summary.lyrics += n;
    }
    if (wake) { try { wake.release(); } catch (e) {} }
    importing = false;
    NT.saveS();
    setProgress(opts.onProgress, { phase: 'done', done: audio.length, total: audio.length, added: summary.added, skipped: summary.skipped, failed: summary.failed, cancelled: summary.cancelled });
    NT.emit('library');
    return summary;
  }

  function hasSig(sig) { return sigSet.has(sig); }
  function cancelImport() { cancelled = true; }
  function isImporting() { return importing; }

  /* ---------- тексты ---------- */
  async function getLyrics(id) {
    if (!id) return null;
    if (NT.lyricCache.has(id)) return NT.lyricCache.get(id);
    let rec = null;
    try { rec = await NT.DB.getLyric(id); } catch (e) {}
    NT.lyricCache.set(id, rec || null);
    return rec || null;
  }
  async function setLyrics(id, text, source) {
    if (!id || !text) return null;
    const rec = { id, text: String(text), source: source || 'manual', updated: Date.now() };
    NT.lyricCache.set(id, rec);
    await NT.DB.putLyric(rec);
    NT.emit('lyrics', { id });
    return rec;
  }
  async function removeLyrics(id) {
    NT.lyricCache.delete(id);
    await NT.DB.deleteLyric(id);
    NT.emit('lyrics', { id });
  }
  async function fetchLyrics(track) {
    if (!track || !NT.isOnline()) return null;
    const res = await NT.API.lyrics(track);
    if (!res || !res.text) return null;
    return setLyrics(track.id, res.text, 'lrclib');
  }
  async function attachLyricsFiles(files) {
    const list = [...files].filter(isLrc);
    if (!list.length) return 0;
    const byRel = new Map(), byName = new Map();
    for (const t of NT.tracks) {
      byRel.set(norm(noExt(t.rel || t.name)), t);
      const b = norm(noExt(baseName(t.rel || t.name)));
      if (!byName.has(b)) byName.set(b, []);
      byName.get(b).push(t);
    }
    let n = 0;
    for (const f of list) {
      const rel = f.webkitRelativePath || f.name;
      let t = byRel.get(norm(noExt(rel)));
      if (!t) {
        const hits = byName.get(norm(noExt(baseName(rel)))) || [];
        if (hits.length === 1) t = hits[0];
      }
      if (!t) continue;
      try {
        const text = await f.text();
        if (!text || !text.trim()) continue;
        await setLyrics(t.id, text, 'file');
        n++;
      } catch (e) {}
    }
    if (n) NT.emit('library');
    return n;
  }
  async function loadLyricsFile(track, file) {
    if (!track || !file) return false;
    try {
      const text = await file.text();
      if (!text.trim()) return false;
      await setLyrics(track.id, text, 'file');
      return true;
    } catch (e) { return false; }
  }

  /* ---------- удаление ---------- */
  async function removeTrack(id) {
    const t = NT.byId.get(id);
    if (!t) return { removed: false };
    const wasCur = !!(NT.cur && NT.cur.id === id);
    const i = NT.tracks.indexOf(t);
    if (i >= 0) NT.tracks.splice(i, 1);
    NT.byId.delete(id);
    sigSet.delete(t.sig || '');
    dropCover(id);
    NT.lyricCache.delete(id);
    if (NT.Q) NT.Q.purge(id);
    let plChanged = false;
    for (const p of NT.PL) {
      const before = p.ids.length;
      p.ids = p.ids.filter(x => x !== id);
      if (p.ids.length !== before) plChanged = true;
    }
    if (plChanged) savePlaylists();
    await NT.DB.deleteTrack(id);
    await NT.DB.deleteLyric(id);
    NT.emit('library');
    if (wasCur && NT.Player && NT.Player.afterCurrentRemoved) NT.Player.afterCurrentRemoved();
    return { removed: true, wasCur };
  }

  async function clearLibrary() {
    try { if (NT.Player && NT.Player.reset) NT.Player.reset(); } catch (e) {}
    for (const t of NT.tracks) dropCover(t.id);
    NT.genCache.clear();
    NT.tracks = [];
    NT.byId.clear();
    NT.PL = [];
    sigSet.clear();
    NT.lyricCache.clear();
    for (const [k, u] of NT.artistUrls) { try { URL.revokeObjectURL(u); } catch (e) {} }
    NT.artistUrls.clear();
    NT.artistCache.clear();
    await NT.DB.wipe();
    NT.emit('library');
    NT.emit('playlists');
  }

  async function saveCover(track, file) {
    if (!track || !file) return false;
    const blob = await NT.Tags.shrinkImage(file, 900);
    dropCover(track.id);
    track.art = blob;
    await NT.DB.putTrack(track);
    NT.emit('cover', { id: track.id });
    return true;
  }

  /* ---------- плейлисты ---------- */
  function savePlaylists() {
    NT.DB.putKV('playlists', NT.PL);
    NT.emit('playlists');
  }
  function createPlaylist(name) {
    const p = { id: 'p' + NT.uid(), name: String(name || '').trim() || 'Плейлист', ids: [], created: Date.now(), updated: Date.now() };
    NT.PL.unshift(p);
    savePlaylists();
    return p;
  }
  function renamePlaylist(id, name) {
    const p = NT.PL.find(x => x.id === id);
    if (!p) return false;
    p.name = String(name || '').trim() || p.name;
    p.updated = Date.now();
    savePlaylists();
    return true;
  }
  function deletePlaylist(id) {
    const i = NT.PL.findIndex(x => x.id === id);
    if (i < 0) return false;
    NT.PL.splice(i, 1);
    savePlaylists();
    return true;
  }
  function playlistTracks(p) {
    if (!p) return [];
    return p.ids.map(id => NT.byId.get(id)).filter(Boolean);
  }
  function addToPlaylist(plId, trackId) {
    const p = NT.PL.find(x => x.id === plId);
    if (!p || !NT.byId.has(trackId)) return 'missing';
    if (p.ids.includes(trackId)) return 'already';
    p.ids.push(trackId);
    p.updated = Date.now();
    savePlaylists();
    return 'added';
  }
  function removeFromPlaylist(plId, trackId) {
    const p = NT.PL.find(x => x.id === plId);
    if (!p) return false;
    const before = p.ids.length;
    p.ids = p.ids.filter(x => x !== trackId);
    if (p.ids.length === before) return false;
    p.updated = Date.now();
    savePlaylists();
    return true;
  }
  function playlistById(id) { return NT.PL.find(p => p.id === id) || null; }

  /* ---------- исполнители ---------- */
  function artistKey(name) { return norm(name); }
  function artistList() {
    const map = new Map();
    for (const t of NT.tracks) {
      const names = NT.artistsOf(t.artist);
      if (!names.length) names.push(NT.t('common.unknownArtist'));
      for (const name of names) {
        const k = artistKey(name);
        if (!map.has(k)) map.set(k, { key: k, name, tracks: [], dur: 0 });
        const a = map.get(k);
        a.tracks.push(t);
        a.dur += t.dur || 0;
      }
    }
    const list = [...map.values()];
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    return list;
  }
  function artistTracks(name) {
    const k = artistKey(name);
    return NT.tracks.filter(t => NT.artistsOf(t.artist).some(a => artistKey(a) === k));
  }
  function artistPhotoURL(name) {
    const k = artistKey(name);
    if (NT.artistUrls.has(k)) return NT.artistUrls.get(k);
    const rec = NT.artistCache.get(k);
    if (!rec) return '';
    if (rec.photo) {
      try {
        const u = URL.createObjectURL(rec.photo);
        NT.artistUrls.set(k, u);
        return u;
      } catch (e) {}
    }
    if (rec.photoUrl) { NT.artistUrls.set(k, rec.photoUrl); return rec.photoUrl; }
    return '';
  }
  function cacheArtist(rec) {
    if (!rec || !rec.key) return rec;
    const old = NT.artistCache.get(rec.key);
    if (old && old.photo && (!rec.photo || old.photo !== rec.photo)) {
      const u = NT.artistUrls.get(rec.key);
      if (u && u.startsWith('blob:')) { try { URL.revokeObjectURL(u); } catch (e) {} }
      NT.artistUrls.delete(rec.key);
    }
    NT.artistCache.set(rec.key, rec);
    return rec;
  }
  async function artistInfo(name, opts) {
    opts = opts || {};
    const lang = opts.lang || NT.S.lang;
    const k = artistKey(name);
    let rec = NT.artistCache.get(k);
    if (!rec) {
      rec = await NT.DB.getArtist(k);
      if (rec) cacheArtist(rec);
    }
    // v2 — новый поиск фото (как в десктопной версии); старые записи обновляем при следующем заходе.
    if (!opts.force && rec && rec.v === 2 && (rec.lang === lang || !NT.isOnline())) return rec;
    if (!NT.isOnline()) return rec || null;
    let info = null;
    try { info = await NT.API.artist(name, lang); } catch (e) {}
    if (!info) return rec || null;
    const merged = {
      key: k,
      name,
      title: info.title || (rec && rec.title) || name,
      desc: info.desc || (rec && rec.desc) || '',
      descLang: info.descLang || lang,
      lang,
      v: 2,
      photo: (rec && rec.customPhoto) ? rec.photo : (info.photo || (rec && rec.v === 2 && rec.photo) || null),
      photoUrl: (rec && rec.customPhoto) ? '' : (info.photoUrl || (rec && rec.v === 2 && rec.photoUrl) || ''),
      source: info.source || (rec && rec.source) || '',
      link: info.link || (rec && rec.link) || '',
      subtitle: info.subtitle || (rec && rec.subtitle) || '',
      customPhoto: !!(rec && rec.customPhoto),
      updated: Date.now()
    };
    cacheArtist(merged);
    await NT.DB.putArtist(merged);
    NT.emit('artist', { name, key: k });
    return merged;
  }
  async function saveArtistPhoto(name, file) {
    if (!name || !file) return false;
    const blob = await NT.Tags.shrinkImage(file, 900);
    const k = artistKey(name);
    let rec = NT.artistCache.get(k) || await NT.DB.getArtist(k) || { key: k, name, desc: '', lang: NT.S.lang };
    rec = Object.assign({}, rec, { key: k, name, photo: blob, photoUrl: '', customPhoto: true, updated: Date.now() });
    cacheArtist(rec);
    await NT.DB.putArtist(rec);
    NT.emit('artist', { name, key: k });
    return true;
  }

  /* ---------- прочее ---------- */
  function allIds() { return NT.tracks.map(t => t.id); }
  function get(id) { return NT.byId.get(id) || null; }
  function applySort() { sortTracks(NT.tracks); NT.emit('library'); }
  async function storage() {
    const est = await NT.DB.estimate();
    let used = 0;
    for (const t of NT.tracks) used += t.size || 0;
    return { est, used, tracks: NT.tracks.length };
  }

  return {
    init, importFiles, cancelImport, hasSig, isImporting,
    sortTracks, applySort, allIds, get,
    coverURL, dropCover, mediaArtwork, saveCover,
    getLyrics, setLyrics, removeLyrics, fetchLyrics, attachLyricsFiles, loadLyricsFile,
    removeTrack, clearLibrary,
    savePlaylists, createPlaylist, renamePlaylist, deletePlaylist, playlistTracks,
    addToPlaylist, removeFromPlaylist, playlistById,
    artistList, artistTracks, artistInfo, artistPhotoURL, saveArtistPhoto, artistKey,
    storage
  };
})();
