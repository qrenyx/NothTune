'use strict';
/*
  NothTune Mobile — интерфейс.
  Экраны: библиотека, исполнители, плейлисты, настройки, поиск,
  полноэкранный плеер, шторки (очередь, действия, тексты, импорт).
*/
NT.UI = (function () {
  const $ = NT.el;
  const t = NT.t;
  const esc = NT.esc;
  const icon = NT.icon;
  const main = () => $('#main');

  let listLimit = 80;
  let searchOpen = false, playerOpen = false, sheetOpen = false, sheetKind = '';
  let searchQ = '', searchTracks = [];
  let sheetTrackId = null, sheetPlaylistId = null;
  let pendingPhoto = null, lyricsFileMode = null;
  let artistLoading = new Set();
  let lastArtistAuto = '';
  let lyricsState = { id: null, rec: null, parsed: null, loading: false, active: -1, userScroll: 0 };
  const lyricsFetching = new Set();
  let dialogState = null;
  let seeking = false;
  let glowToken = 0;
  let storageToken = 0;
  let longTimer = 0, longFiredAt = 0, longStart = null;
  let programScroll = false;
  let plData = null, plIdx = -2, plPos = 0;
  const domCache = new Map();
  let shownId = null, coverToken = 0;
  let idleTimer = 0;
  function base64ToBytes(b64) {
    const bin = atob(String(b64 || '').replace(/^data:[^,]*,/, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  /* ---------- утилиты ---------- */
  const sumDur = list => list.reduce((a, x) => a + (x.dur || 0), 0);
  const standalone = () => {
    try {
      return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    } catch (e) { return false; }
  };
  const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function setIcon(btn, name) {
    if (!btn) return;
    const u = btn.querySelector('use');
    if (u) u.setAttribute('href', '#i-' + name);
  }
  function coverImg(tr, cls) {
    return `<img${cls ? ' class="' + cls + '"' : ''} src="${esc(NT.Lib.coverURL(tr))}" alt="" loading="lazy" decoding="async">`;
  }
  function avatar(tr) {
    const u = NT.Lib.coverURL(tr);
    return `<div class="row-art">${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : ''}</div>`;
  }
  function eqHTML() { return '<div class="eq"><i></i><i></i><i></i></div>'; }
  function trackRow(tr, opts) {
    opts = opts || {};
    const cur = NT.cur && NT.cur.id === tr.id;
    const playing = cur && NT.Player.isPlaying();
    const dur = tr.dur ? NT.fmt(tr.dur) : '–:––';
    return `<div class="row${cur ? ' cur' : ''}${playing ? ' playing' : ''}" data-track="${esc(tr.id)}" data-act="play" data-id="${esc(tr.id)}" data-ctx="${esc(opts.ctx || 'library')}" role="button" tabindex="0">
      <div class="row-art">${coverImg(tr)}${eqHTML()}</div>
      <div class="row-main">
        <div class="row-title">${esc(tr.title)}</div>
        <div class="row-sub">${esc(NT.artistName(tr))}${tr.album ? ' · ' + esc(tr.album) : ''}</div>
      </div>
      <span class="row-dur" data-dur="${esc(tr.id)}">${dur}</span>
      <button class="row-more" data-act="trackMenu" data-id="${esc(tr.id)}" aria-label="${esc(t('common.more'))}">${icon('more')}</button>
    </div>`;
  }
  function pagehead(title, right) {
    return `<div class="pagehead">
      <button class="iconbtn" data-act="back" aria-label="${esc(t('common.back'))}">${icon('left')}</button>
      <div class="ptitle">${esc(title)}</div>
      ${right || '<span class="spacer"></span>'}
    </div>`;
  }
  function emptyBlock(ic, title, text, buttons) {
    return `<div class="empty">
      <div class="empty-art">${icon(ic)}</div>
      <h2>${esc(title)}</h2>
      <p>${esc(text)}</p>
      ${buttons ? `<div class="hero-actions">${buttons}</div>` : ''}
    </div>`;
  }
  function updateBanner() {
    if (!NT.updateReady) return '';
    return `<div class="bio" style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px">
      <div><b style="font-size:13px">${esc(t('set.updateFound'))}</b></div>
      <button class="btn sm primary" data-act="applyUpdate">${esc(t('set.applyUpdate'))}</button>
    </div>`;
  }
  function mosaicInner(tracks) {
    if (!tracks.length) return `<span class="mosaic-empty">${icon('playlists')}</span>`;
    const four = tracks.slice(0, 4);
    while (four.length < 4) four.push(four[four.length % tracks.length]);
    return four.map(x => `<img src="${esc(NT.Lib.coverURL(x))}" alt="" loading="lazy">`).join('');
  }
  function artistAvatar(name, cls) {
    const u = NT.Lib.artistPhotoURL(name);
    const c = NT.artistColors(name);
    return `<div class="${cls || 'artist-ava'}" style="--c1:${c.c1};--c2:${c.c2};background:linear-gradient(135deg,${c.c1},${c.c2})">
      <span class="initials" aria-hidden="true">${esc(NT.initial(name))}</span>
      ${u ? `<img src="${esc(u)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
    </div>`;
  }

  /* ---------- очередь текущего экрана ---------- */
  function viewQueue() {
    const r = NT.route;
    if (r && r.name === 'artist') {
      const tracks = NT.Lib.artistTracks(r.id);
      return { ids: tracks.map(x => x.id), ctx: 'artist:' + NT.Lib.artistKey(r.id), tracks };
    }
    if (r && r.name === 'playlist') {
      const p = NT.Lib.playlistById(r.id);
      const tracks = p ? NT.Lib.playlistTracks(p) : [];
      return { ids: tracks.map(x => x.id), ctx: 'pl:' + r.id, tracks };
    }
    if (r && r.name === 'album') {
      const tracks = albumTracks(r.album, r.artist);
      return { ids: tracks.map(x => x.id), ctx: 'album', tracks };
    }
    if (searchOpen) return { ids: searchTracks.map(x => x.id), ctx: 'search', tracks: searchTracks };
    return { ids: NT.Lib.allIds(), ctx: 'library', tracks: NT.tracks };
  }
  function queueForContext(ctx) {
    if (!ctx) return viewQueue().ids;
    if (ctx === 'search') return searchTracks.map(x => x.id);
    if (ctx === 'library') return NT.Lib.allIds();
    if (ctx === 'album') {
      const r = NT.route;
      return r && r.name === 'album' ? albumTracks(r.album, r.artist).map(x => x.id) : NT.Lib.allIds();
    }
    if (ctx.startsWith('artist:')) {
      const key = ctx.slice(7);
      const a = NT.Lib.artistList().find(x => x.key === key);
      return a ? a.tracks.map(x => x.id) : [];
    }
    if (ctx.startsWith('pl:')) {
      const p = NT.Lib.playlistById(ctx.slice(3));
      return p ? p.ids.filter(id => NT.byId.has(id)) : [];
    }
    return viewQueue().ids;
  }

  /* ---------- библиотека ---------- */
  const SORTS = [
    ['artist', 'lib.sortArtist'],
    ['title', 'lib.sortTitle'],
    ['recent', 'lib.sortRecent'],
    ['duration', 'lib.sortDuration']
  ];
  function sortChips() {
    return SORTS.map(([v, key]) => `<button class="chip${NT.S.sort === v ? ' on' : ''}" data-act="setSort" data-v="${v}">${esc(t(key))}</button>`).join('');
  }
  function viewLibrary() {
    const n = NT.tracks.length;
    const total = sumDur(NT.tracks);
    const hero = `<section class="hero">
      <span class="eyebrow">${esc(t('lib.eyebrow'))}</span>
      <h1>${esc(t('lib.title'))}</h1>
      <div class="hero-sub">
        <b>${esc(NT.trackCount(n))}</b>
        ${n ? `<i class="dot"></i><span>${esc(NT.fmtLong(total))}</span>` : ''}
        ${!NT.isOnline() ? `<i class="dot"></i><span class="offline-pill">${esc(t('common.offline'))}</span>` : ''}
      </div>
      <div class="hero-actions">
        <button class="btn primary" data-act="playShuffle" ${n ? '' : 'disabled'}>${icon('shuffle')}${esc(t('lib.shuffleAll'))}</button>
        <button class="btn ghost" data-act="importMenu">${icon('plus')}${esc(t('lib.import'))}</button>
      </div>
    </section>`;
    if (!n) {
      return `<div class="page">${hero}${updateBanner()}
        ${emptyBlock('music', t('lib.emptyTitle'), t('lib.emptyText'),
          `<button class="btn primary" data-act="importFolder">${icon('folder-plus')}${esc(hasScan() ? t('scan.title') : t('lib.importFolder'))}</button>
           <button class="btn ghost" data-act="importFiles">${icon('music')}${esc(t('lib.importFiles'))}</button>`)}
      </div>`;
    }
    const shown = NT.tracks.slice(0, listLimit);
    return `<div class="page">${hero}${updateBanner()}
      <div class="toolrow">
        <div class="chips">${sortChips()}</div>
        <button class="iconbtn" data-act="sortMenu" aria-label="${esc(t('lib.sort'))}">${icon('sort')}</button>
      </div>
      <div class="section-head"><h2>${esc(t('lib.allTracks'))}</h2><span class="muted" style="font-size:11px">${esc(NT.trackCount(n))}</span></div>
      <div class="list">${shown.map(tr => trackRow(tr, { ctx: 'library' })).join('')}</div>
      ${listLimit < n ? `<button class="loadmore" data-act="showMore">${esc(t('lib.showMore'))} · ${n - listLimit}</button>` : ''}
    </div>`;
  }

  /* ---------- исполнители ---------- */
  function viewArtists() {
    const list = NT.Lib.artistList();
    const hero = `<section class="hero">
      <span class="eyebrow">${esc(t('art.eyebrow'))}</span>
      <h1>${esc(t('art.title'))}</h1>
      <div class="hero-sub"><b>${list.length} ${esc(NT.artistsWord(list.length))}</b><i class="dot"></i><span>${esc(t('art.subtitle'))}</span></div>
    </section>`;
    if (!list.length) {
      return `<div class="page">${hero}${emptyBlock('artists', t('art.emptyTitle'), t('art.emptyText'),
        `<button class="btn primary" data-act="importFolder">${icon('folder-plus')}${esc(hasScan() ? t('scan.title') : t('lib.importFolder'))}</button>`)}</div>`;
    }
    return `<div class="page">${hero}
      <div class="grid-artists">${list.map(a => `<button class="artist-card" data-act="openArtist" data-name="${esc(a.name)}">
        ${artistAvatar(a.name)}
        <div class="artist-name">${esc(a.name)}</div>
        <div class="artist-count">${esc(NT.trackCount(a.tracks.length))}</div>
      </button>`).join('')}</div>
    </div>`;
  }

  function artistBio(rec, name, loading) {
    if (loading) {
      return `<div class="bio"><div class="loading-row" style="padding:4px 0"><span class="spinner"></span>${esc(t('art.loadingAbout'))}</div></div>`;
    }
    if (rec && rec.desc) {
      return `<div class="bio">
        <p>${esc(rec.desc)}</p>
        <button class="bio-more" data-act="bioMore">${esc(t('common.readMore'))}</button>
        <span class="bio-src">${esc(t('art.photoFrom', { src: rec.source || 'Wikipedia' }))}${rec.link ? ' · ' + esc(rec.title || '') : ''}</span>
      </div>`;
    }
    return `<div class="bio" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
      <div style="min-width:0"><b style="font-size:12.5px">${esc(t('art.about'))}</b>
      <div class="muted" style="font-size:10.5px;margin-top:3px;line-height:1.4">${esc(NT.isOnline() ? t('art.onlineHint') : t('lyr.offline'))}</div></div>
      <button class="btn sm soft" data-act="loadArtist" data-name="${esc(name)}">${esc(t('art.loadAbout'))}</button>
    </div>`;
  }
  function viewArtist(name) {
    const key = NT.Lib.artistKey(name);
    const all = NT.Lib.artistList();
    const a = all.find(x => x.key === key);
    const tracks = a ? a.tracks : NT.Lib.artistTracks(name);
    const display = a ? a.name : name;
    if (!tracks.length) {
      return `<div class="page">${pagehead(display)}${emptyBlock('artists', t('art.emptyTitle'), t('art.emptyText'), '')}</div>`;
    }
    const rec = NT.artistCache.get(key);
    const loading = artistLoading.has(key);
    const photo = NT.Lib.artistPhotoURL(display);
    const c = NT.artistColors(display);
    const total = sumDur(tracks);
    scheduleArtistLoad(display, key);
    return `<div class="page">
      ${pagehead(display, `<button class="iconbtn" data-act="artistMenu" data-name="${esc(display)}" aria-label="${esc(t('common.more'))}">${icon('more')}</button>`)}
      <div class="detail-hero">
        <div class="artist-photo-edit">
          <div class="detail-art" style="position:relative;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,${c.c1},${c.c2})">
            <span aria-hidden="true" style="font-family:var(--display);font-size:44px;color:#fff">${esc(NT.initial(display))}</span>
            ${photo ? `<img src="${esc(photo)}" alt="" loading="lazy" onerror="this.remove()" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">` : ''}
          </div>
          <button class="edit-badge" data-act="artistPhoto" data-name="${esc(display)}" aria-label="${esc(t('art.changePhoto'))}">${icon('image')}</button>
        </div>
        <div class="detail-info">
          <span class="eyebrow">${esc(t('art.title'))}</span>
          <h1>${esc(display)}</h1>
          <div class="meta"><span>${esc(NT.trackCount(tracks.length))}</span><i class="dot"></i><span>${esc(NT.fmtLong(total))}</span></div>
        </div>
      </div>
      ${artistBio(rec, display, loading)}
      <div class="detail-actions">
        <button class="btn primary" data-act="playAll">${icon('play')}${esc(t('art.playAll'))}</button>
        <button class="btn ghost" data-act="playShuffle">${icon('shuffle')}${esc(t('art.shuffle'))}</button>
      </div>
      <div class="section-head"><h2>${esc(t('art.allTracks'))}</h2></div>
      <div class="list">${tracks.map(tr => trackRow(tr, { ctx: 'artist:' + key })).join('')}</div>
    </div>`;
  }
  function scheduleArtistLoad(name, key) {
    if (!NT.S.autoArtist || !NT.isOnline() || artistLoading.has(key)) return;
    const rec = NT.artistCache.get(key);
    if (rec && rec.v === 2 && rec.desc && rec.lang === NT.S.lang) return;
    if (lastArtistAuto === key) return;
    lastArtistAuto = key;
    setTimeout(() => {
      const r = NT.route;
      if (r && r.name === 'artist' && NT.Lib.artistKey(r.id) === key) loadArtist(name, false);
    }, 380);
  }

  /* ---------- плейлисты ---------- */
  function viewPlaylists() {
    const hero = `<section class="hero">
      <span class="eyebrow">${esc(t('pl.eyebrow'))}</span>
      <h1>${esc(t('pl.title'))}</h1>
      <div class="hero-sub"><b>${NT.PL.length} ${esc(NT.playlistsWord(NT.PL.length))}</b><i class="dot"></i><span>${esc(t('pl.subtitle'))}</span></div>
      <div class="hero-actions"><button class="btn primary" data-act="newPlaylist">${icon('plus')}${esc(t('pl.create'))}</button></div>
    </section>`;
    if (!NT.PL.length) {
      return `<div class="page">${hero}${emptyBlock('playlists', t('pl.emptyTitle'), t('pl.emptyText'),
        `<button class="btn primary" data-act="newPlaylist">${icon('plus')}${esc(t('pl.create'))}</button>`)}</div>`;
    }
    return `<div class="page">${hero}<div class="pl-list">${NT.PL.map(p => {
      const tracks = NT.Lib.playlistTracks(p);
      return `<button class="pl-card" data-act="openPlaylist" data-id="${esc(p.id)}">
        <div class="mosaic">${mosaicInner(tracks)}</div>
        <div class="pl-main"><b>${esc(p.name)}</b><span>${esc(NT.trackCount(tracks.length))}${tracks.length ? ' · ' + esc(NT.fmtLong(sumDur(tracks))) : ''}</span></div>
        <span class="muted">${icon('right')}</span>
      </button>`;
    }).join('')}</div></div>`;
  }
  function viewPlaylist(id) {
    const p = NT.Lib.playlistById(id);
    if (!p) { NT.route = null; return viewPlaylists(); }
    const tracks = NT.Lib.playlistTracks(p);
    const first = tracks[0];
    const art = first ? `<img src="${esc(NT.Lib.coverURL(first))}" alt="">` : `<span class="muted" style="display:flex;align-items:center;justify-content:center;height:100%">${icon('playlists')}</span>`;
    return `<div class="page">
      ${pagehead(t('pl.title'), `<button class="iconbtn" data-act="playlistMenu" data-id="${esc(p.id)}" aria-label="${esc(t('common.more'))}">${icon('more')}</button>`)}
      <div class="detail-hero">
        <div class="detail-art">${art}</div>
        <div class="detail-info">
          <span class="eyebrow">${esc(t('pl.title'))}</span>
          <h1>${esc(p.name)}</h1>
          <div class="meta"><span>${esc(NT.trackCount(tracks.length))}</span>${tracks.length ? `<i class="dot"></i><span>${esc(NT.fmtLong(sumDur(tracks)))}</span>` : ''}</div>
        </div>
      </div>
      <div class="detail-actions">
        <button class="btn primary" data-act="playAll" ${tracks.length ? '' : 'disabled'}>${icon('play')}${esc(t('art.playAll'))}</button>
        <button class="btn ghost" data-act="playShuffle" ${tracks.length ? '' : 'disabled'}>${icon('shuffle')}${esc(t('art.shuffle'))}</button>
        <button class="btn ghost" data-act="addTracksToPlaylist">${icon('plus')}${esc(t('pl.addTracks'))}</button>
      </div>
      ${tracks.length ? `<div class="list">${tracks.map(tr => trackRow(tr, { ctx: 'pl:' + p.id })).join('')}</div>`
        : emptyBlock('playlists', t('pl.empty'), t('pl.emptyHint'), `<button class="btn primary" data-act="addTracksToPlaylist">${icon('plus')}${esc(t('pl.addTracks'))}</button>`)}
    </div>`;
  }

  /* ---------- альбомы ---------- */
  function albumTracks(album, artist) {
    return NT.tracks.filter(tr => (tr.album || '') === (album || '') && (tr.albumArtist || tr.artist || '') === (artist || ''));
  }
  function albumGroups() {
    const map = new Map();
    for (const tr of NT.tracks) {
      const album = tr.album || '', artist = tr.albumArtist || tr.artist || '';
      const k = album + '\u0001' + artist;
      if (!map.has(k)) map.set(k, { album, artist, tracks: [], year: tr.year || 0 });
      const g = map.get(k);
      g.tracks.push(tr);
      if (!g.year && tr.year) g.year = tr.year;
    }
    return [...map.values()];
  }
  function viewAlbum(album, artist) {
    const tracks = albumTracks(album, artist);
    if (!tracks.length) { NT.route = null; return viewLibrary(); }
    const first = tracks[0];
    const total = sumDur(tracks);
    return `<div class="page">
      ${pagehead(t('lib.resultsAlbums'))}
      <div class="detail-hero">
        <div class="detail-art">${coverImg(first)}</div>
        <div class="detail-info">
          <span class="eyebrow">${esc(t('common.album'))}${first.year ? ' · ' + first.year : ''}</span>
          <h1>${esc(album || t('common.unknownAlbum'))}</h1>
          <div class="meta"><span>${esc(artist || t('common.unknownArtist'))}</span><i class="dot"></i><span>${esc(NT.trackCount(tracks.length))}</span><i class="dot"></i><span>${esc(NT.fmtLong(total))}</span></div>
        </div>
      </div>
      <div class="detail-actions">
        <button class="btn primary" data-act="playAll">${icon('play')}${esc(t('lib.playAll'))}</button>
        <button class="btn ghost" data-act="playShuffle">${icon('shuffle')}${esc(t('art.shuffle'))}</button>
      </div>
      <div class="list">${tracks.map(tr => trackRow(tr, { ctx: 'album' })).join('')}</div>
    </div>`;
  }

  /* ---------- настройки ---------- */
  function seg(langKey, values, current) {
    return `<div class="seg">${values.map(([v, key]) => `<button class="${current === v ? 'on' : ''}" data-act="${langKey}" data-v="${v}">${esc(t(key))}</button>`).join('')}</div>`;
  }
  const ACCENTS = ['#d71921', '#ff6a00', '#f2c200', '#28c76f', '#3d9bff', '#a855f7', '#ff4d8d'];
  function settingRow(ic, title, sub, control, extra) {
    return `<div class="set-row" ${extra || ''}>
      <span class="set-ic">${icon(ic)}</span>
      <div class="set-main"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>
      ${control || ''}
    </div>`;
  }
  function toggleRow(key, ic, title, sub, on) {
    return `<button class="set-row" data-act="toggleSetting" data-key="${key}">
      <span class="set-ic">${icon(ic)}</span>
      <div class="set-main"><b>${esc(title)}</b><span>${esc(sub)}</span></div>
      <span class="switch${on ? ' on' : ''}" aria-hidden="true"></span>
    </button>`;
  }
  function viewSettings() {
    const installed = standalone();
    const langSeg = `<div class="seg">${[['ru', 'RU'], ['en', 'EN'], ['be', 'BY']].map(([v, label]) => `<button class="${NT.S.lang === v ? 'on' : ''}" data-act="setLang" data-v="${v}">${label}</button>`).join('')}</div>`;
    const themeSeg = seg('setTheme', [['dark', 'set.themeDark'], ['light', 'set.themeLight'], ['auto', 'set.themeAuto']], NT.S.theme);
    const accents = `<div class="swatches">${ACCENTS.map(c => `<button class="swatch${NT.S.accent.toLowerCase() === c ? ' on' : ''}" style="background:${c}" data-act="setAccent" data-v="${c}" aria-label="${c}"></button>`).join('')}</div>`;
    const installValue = installed ? `<span class="badge on">${esc(t('set.installed'))}</span>`
      : `<span class="set-value">${esc(NT.installPrompt ? t('set.install') : t('set.installDesc'))}${icon('right')}</span>`;
    const updateValue = NT.updateReady ? `<span class="badge on">${esc(t('set.available'))}</span>` : `<span class="set-value">${icon('right')}</span>`;
    const offlineValue = NT.offlineReady ? `<span class="badge on">${esc(t('set.offlineReady'))}</span>` : `<span class="badge">${esc(t('common.loading'))}</span>`;
    return `<div class="page settings">
      <section class="hero">
        <span class="eyebrow">${esc(t('set.eyebrow'))}</span>
        <h1>${esc(t('set.title'))}</h1>
        <div class="hero-sub"><span>${esc(t('set.aboutText'))}</span></div>
      </section>

      <div class="set-card"><h3>${esc(t('set.appearance'))}</h3>
        ${settingRow('globe', t('set.language'), t('set.languageDesc'), langSeg)}
        ${settingRow('settings', t('set.theme'), '', themeSeg)}
        ${settingRow('sparkle', t('set.accent'), '', accents)}
      </div>

      <div class="set-card"><h3>${esc(t('set.playback'))}</h3>
        ${toggleRow('smart', 'sparkle', t('set.smart'), t('set.smartDesc'), NT.S.smart !== false)}
        ${toggleRow('resume', 'clock', t('set.resume'), t('set.resumeDesc'), NT.S.resume !== false)}
        ${toggleRow('autoLyrics', 'lyrics', t('set.autoLyrics'), t('set.autoLyricsDesc'), NT.S.autoLyrics !== false)}
        ${toggleRow('autoArtist', 'artists', t('set.autoArtist'), t('set.autoArtistDesc'), NT.S.autoArtist !== false)}
        <button class="set-row" data-act="findPhotos">
          <span class="set-ic">${icon('image')}</span>
          <div class="set-main"><b>${esc(t('set.findPhotos'))}</b><span>${esc(t('set.findPhotosDesc'))}</span></div>
          <span class="set-value">${icon('search')}</span>
        </button>
      </div>

      <div class="set-card"><h3>${esc(t('set.data'))}</h3>
        <div class="set-row">
          <span class="set-ic">${icon('disc')}</span>
          <div class="set-main"><b>${esc(t('set.storage'))}</b><span id="storageText">${esc(t('set.storageCalc'))}</span>
            <div class="storage-bar"><i id="storageBar" style="width:0"></i></div>
            <span id="storedText" style="margin-top:6px">${esc(t('set.storedTracks', { n: NT.trackCount(NT.tracks.length) }))}</span>
          </div>
        </div>
        <button class="set-row" data-act="importFolder">
          <span class="set-ic">${icon('folder-plus')}</span>
          <div class="set-main"><b>${esc(hasScan() ? t('scan.title') : t('lib.importFolder'))}</b><span>${esc(hasScan() ? t('scan.hint') : t('lib.importFolderHint'))}</span></div>
          <span class="set-value">${icon('plus')}</span>
        </button>
        <button class="set-row" data-act="importFiles">
          <span class="set-ic">${icon('music')}</span>
          <div class="set-main"><b>${esc(t('lib.importFiles'))}</b><span>${esc(t('lib.importFilesHint'))}</span></div>
          <span class="set-value">${icon('plus')}</span>
        </button>
        <button class="set-row" data-act="importLyrics">
          <span class="set-ic">${icon('lyrics')}</span>
          <div class="set-main"><b>${esc(t('lib.importLyrics'))}</b><span>${esc(t('lib.importLyricsHint'))}</span></div>
          <span class="set-value">${icon('plus')}</span>
        </button>
        <button class="set-row danger" data-act="clearLibrary">
          <span class="set-ic" style="color:#ff5a60">${icon('trash')}</span>
          <div class="set-main"><b>${esc(t('set.clear'))}</b><span>${esc(t('set.clearDesc'))}</span></div>
        </button>
      </div>

      <div class="set-card"><h3>${esc(t('set.app'))}</h3>
        <button class="set-row" data-act="install">
          <span class="set-ic">${icon('download')}</span>
          <div class="set-main"><b>${esc(t('set.install'))}</b><span>${esc(t('set.installDesc'))}</span></div>
          ${installValue}
        </button>
        <button class="set-row" data-act="checkUpdate">
          <span class="set-ic">${icon('refresh')}</span>
          <div class="set-main"><b>${esc(t('set.update'))}</b><span>${esc(t('set.version', { v: NT.APP_VER }))}</span></div>
          ${updateValue}
        </button>
        <div class="set-row">
          <span class="set-ic">${icon('download')}</span>
          <div class="set-main"><b>${esc(t('set.cache'))}</b><span>${esc(t('set.cacheDesc'))}</span></div>
          ${offlineValue}
        </div>
        <div class="set-row">
          <span class="set-ic">${icon('info')}</span>
          <div class="set-main"><b>${esc(t('set.about'))}</b><span>${esc(t('set.privacy'))}</span></div>
        </div>
      </div>

      <div class="set-card about">
        <div class="orb"></div>
        <b>NOTHTUNE</b>
        <p>${esc(t('set.aboutText'))}</p>
        <div class="ver">${esc(t('set.version', { v: NT.APP_VER }))} · MOBILE PWA</div>
      </div>
    </div>`;
  }

  /* ---------- поиск ---------- */
  function openSearch() {
    searchOpen = true;
    const v = $('#searchView');
    v.classList.add('open');
    v.setAttribute('aria-hidden', 'false');
    renderSearch();
    setTimeout(() => { const i = $('#searchInput'); if (i) i.focus(); }, 120);
  }
  function closeSearch() {
    searchOpen = false;
    const v = $('#searchView');
    v.classList.remove('open');
    v.setAttribute('aria-hidden', 'true');
    const i = $('#searchInput');
    if (i) i.blur();
  }
  function renderSearch() {
    const box = $('#searchResults');
    if (!box) return;
    const q = searchQ.trim().toLowerCase();
    if (!q) {
      const recent = [...NT.tracks].sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 8);
      searchTracks = recent;
      box.innerHTML = `<div class="search-empty">${icon('search')}<p>${esc(t('lib.searchHint'))}</p></div>
        ${recent.length ? `<section class="search-sec"><h3>${esc(t('lib.recentlyAdded'))}</h3>${recent.map(tr => trackRow(tr, { ctx: 'search' })).join('')}</section>` : ''}`;
      return;
    }
    const tracks = NT.tracks.filter(tr => (tr.title + ' ' + tr.artist + ' ' + tr.album).toLowerCase().includes(q)).slice(0, 40);
    searchTracks = tracks;
    const artists = NT.Lib.artistList().filter(a => a.name.toLowerCase().includes(q)).slice(0, 6);
    const albums = albumGroups().filter(g => (g.album + ' ' + g.artist).toLowerCase().includes(q)).slice(0, 6);
    const pls = NT.PL.filter(p => p.name.toLowerCase().includes(q)).slice(0, 6);
    if (!tracks.length && !artists.length && !albums.length && !pls.length) {
      box.innerHTML = `<div class="search-empty">${icon('search')}<p>${esc(t('lib.searchEmpty'))}</p></div>`;
      return;
    }
    let html = '';
    if (tracks.length) html += `<section class="search-sec"><h3>${esc(t('lib.resultsTracks'))}</h3>${tracks.map(tr => trackRow(tr, { ctx: 'search' })).join('')}</section>`;
    if (artists.length) html += `<section class="search-sec"><h3>${esc(t('lib.resultsArtists'))}</h3>${artists.map(a => {
      const u = NT.Lib.artistPhotoURL(a.name), c = NT.artistColors(a.name);
      return `<button class="qrow" data-act="openArtist" data-name="${esc(a.name)}">
        <span class="qart" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,${c.c1},${c.c2})">${u ? `<img src="${esc(u)}" alt="" loading="lazy" onerror="this.remove()">` : `<b aria-hidden="true" style="font-size:15px;color:#fff">${esc(NT.initial(a.name))}</b>`}</span>
        <span class="qmain"><b>${esc(a.name)}</b><span>${esc(NT.trackCount(a.tracks.length))}</span></span>
        ${icon('right')}
      </button>`;
    }).join('')}</section>`;
    if (albums.length) html += `<section class="search-sec"><h3>${esc(t('lib.resultsAlbums'))}</h3>${albums.map(g => {
      const first = g.tracks[0];
      return `<button class="qrow" data-act="openAlbum" data-album="${esc(g.album)}" data-aartist="${esc(g.artist)}">
        <span class="qart">${first ? `<img src="${esc(NT.Lib.coverURL(first))}" alt="" loading="lazy">` : ''}</span>
        <span class="qmain"><b>${esc(g.album || t('common.unknownAlbum'))}</b><span>${esc(g.artist || t('common.unknownArtist'))} · ${esc(NT.trackCount(g.tracks.length))}</span></span>
        ${icon('right')}
      </button>`;
    }).join('')}</section>`;
    if (pls.length) html += `<section class="search-sec"><h3>${esc(t('lib.resultsPlaylists'))}</h3>${pls.map(p => {
      const tracks2 = NT.Lib.playlistTracks(p);
      return `<button class="qrow" data-act="openPlaylist" data-id="${esc(p.id)}">
        <span class="qart" style="display:flex;align-items:center;justify-content:center">${icon('playlists')}</span>
        <span class="qmain"><b>${esc(p.name)}</b><span>${esc(NT.trackCount(tracks2.length))}</span></span>
        ${icon('right')}
      </button>`;
    }).join('')}</section>`;
    box.innerHTML = html;
  }

  /* ---------- рендер ---------- */
  function render() {
    const view = $('#view');
    if (!view) return;
    if (!NT.ready) {
      view.innerHTML = `<div class="page"><div class="loading-row"><span class="spinner"></span>${esc(t('common.loading'))}</div></div>`;
      return;
    }
    const r = NT.route;
    if (r && r.name === 'artist') view.innerHTML = viewArtist(r.id);
    else if (r && r.name === 'playlist') view.innerHTML = viewPlaylist(r.id);
    else if (r && r.name === 'album') view.innerHTML = viewAlbum(r.album, r.artist);
    else if (NT.tab === 'artists') view.innerHTML = viewArtists();
    else if (NT.tab === 'playlists') view.innerHTML = viewPlaylists();
    else if (NT.tab === 'settings') view.innerHTML = viewSettings();
    else view.innerHTML = viewLibrary();
    updateTabbar();
    updateMini();
    if (NT.tab === 'settings' && !r) refreshStorage();
  }
  function updateTabbar() {
    const tab = NT.route ? (NT.route.name === 'artist' ? 'artists' : NT.route.name === 'playlist' ? 'playlists' : 'library') : NT.tab;
    NT.els('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  }
  function scrollTop() { try { main().scrollTop = 0; } catch (e) {} }

  /* ---------- плеер: обновление ---------- */
  function getParsed(id) {
    const rec = NT.lyricCache.get(id);
    if (!rec || !rec.text) return null;
    if (!rec._parsed) rec._parsed = NothCore.parseLyrics(rec.text);
    return rec._parsed;
  }
  function contextLabel() {
    const ctx = NT.Q ? NT.Q.state.ctx : '';
    if (ctx && ctx.startsWith('pl:')) {
      const p = NT.Lib.playlistById(ctx.slice(3));
      if (p) return p.name;
    }
    if (ctx && ctx.startsWith('artist:')) {
      const key = ctx.slice(7);
      const a = NT.Lib.artistList().find(x => x.key === key);
      if (a) return a.name;
    }
    if (ctx === 'album' && NT.cur && NT.cur.album) return NT.cur.album;
    if (ctx === 'search') return t('common.search');
    return t('common.nowPlaying');
  }
  function updatePlayerTrack() {
    const tr = NT.cur;
    const player = $('#player');
    if (!tr) {
      $('#playerTitle').textContent = t('common.nothingPlaying');
      $('#playerArtist').textContent = t('common.chooseTrack');
      $('#playerAlbum').textContent = '';
      $('#playerCover').removeAttribute('src');
      $('#playerFallback').style.display = 'flex';
      $('#playerCtx').textContent = t('common.nowPlaying');
      document.title = 'NothTune — ' + t('lib.title');
      updateMini();
      return;
    }
    const src = NT.Lib.coverURL(tr);
    const changed = shownId !== null && shownId !== tr.id;
    shownId = tr.id;
    const animate = changed && playerOpen && !reduceMotion();
    const setText = (sel, text) => {
      const el = $(sel);
      if (el.textContent === text) return;
      el.textContent = text;
      if (animate && el.animate) el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: FLIP_EASE });
    };
    setText('#playerTitle', tr.title || '');
    setText('#playerArtist', NT.artistName(tr));
    setText('#playerAlbum', (tr.album || '') + (tr.year ? (tr.album ? ' · ' : '') + tr.year : ''));
    $('#playerCtx').textContent = contextLabel();
    const img = $('#playerCover');
    const token = ++coverToken;
    const showCover = () => {
      if (token !== coverToken || NT.cur !== tr) return;
      if (src) {
        if (img.getAttribute('src') !== src) {
          img.src = src;
          if (animate && img.animate) img.animate([{ opacity: 0, transform: 'scale(1.05)' }, { opacity: 1, transform: 'none' }], { duration: 460, easing: FLIP_EASE });
        }
        img.style.display = 'block'; $('#playerFallback').style.display = 'none';
      } else { img.removeAttribute('src'); img.style.display = 'none'; $('#playerFallback').style.display = 'flex'; }
    };
    // сначала декодируем новую обложку, потом подменяем: без мигания и подвисания
    if (src && animate && img.getAttribute('src') !== src) {
      const pre = new Image();
      pre.src = src;
      (pre.decode ? pre.decode() : Promise.resolve()).then(showCover, showCover);
    } else showCover();
    vizSeed = vizSeedFor(tr);
    if (playerOpen) vizEnsure();
    updatePlayerLyric();
    document.title = `${tr.title || t('common.chooseTrack')} — ${NT.artistName(tr)} · NothTune`;
    updateGlow(tr);
    updateMini();
  }
  /* Палитра фона как в десктопной версии: 12 цветовых корзин по 32×32 пикселям, почти чёрные, почти белые
     и серые пиксели не считаются; берём 4 самых «весомых» цвета, недостающие добираем смесью с чёрным.
     Для светлых обложек это даёт светлые цвета, а не искусственно затемнённые. */
  function coverPalette(src) {
    return new Promise(res => {
      const im = new Image();
      im.onload = () => {
        try {
          const N = 32, c = document.createElement('canvas');
          c.width = c.height = N;
          const x = c.getContext('2d', { willReadFrequently: true });
          x.drawImage(im, 0, 0, N, N);
          const d = x.getImageData(0, 0, N, N).data;
          const bk = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
          let R = 0, G = 0, B = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) {
            R += d[i]; G += d[i + 1]; B += d[i + 2]; n++;
            const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
            const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn;
            if (l < 0.1 || l > 0.93 || dd < 0.12) continue;
            let h = mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
            h = (h * 60 + 360) % 360;
            const w = dd * (1 - Math.abs(2 * l - 1)) + 0.05, k = bk[Math.floor(h / 30) % 12];
            k.w += w; k.r += d[i] * w; k.g += d[i + 1] * w; k.b += d[i + 2] * w;
          }
          const cols = bk.filter(k => k.w > 0).sort((a, b) => b.w - a.w).slice(0, 4)
            .map(k => `rgb(${k.r / k.w | 0},${k.g / k.w | 0},${k.b / k.w | 0})`);
          res({ cols, avg: `rgb(${R / n | 0},${G / n | 0},${B / n | 0})` });
        } catch (e) { res(null); }
      };
      im.onerror = () => res(null);
      im.src = src;
    });
  }
  function padCover(cols, avg) {
    const out = cols.slice(0, 4), base = out.length ? out.slice() : [avg];
    const mixes = [b => `color-mix(in srgb,${b} 60%,#000000)`, b => `color-mix(in srgb,${b} 38%,#000000)`, b => `color-mix(in srgb,${b} 22%,#000000)`];
    let k = 0;
    while (out.length < 4) { const b = base[k % base.length]; out.push(mixes[Math.floor(k / base.length) % 3](b)); k++; }
    return out;
  }
  function themePalette() {
    const a = NT.S.accent || '#d71921';
    return [a, `color-mix(in srgb,${a} 65%,#000000)`, `color-mix(in srgb,${a} 40%,#000000)`, `color-mix(in srgb,${a} 22%,#000000)`];
  }
  async function updateGlow(tr) {
    const token = ++glowToken;
    const player = $('#player');
    if (!player) return;
    const src = tr ? NT.Lib.coverURL(tr) : '';
    let pal = null;
    if (src) {
      if (domCache.has(tr.id)) pal = domCache.get(tr.id);
      else {
        pal = await coverPalette(src);
        domCache.set(tr.id, pal);
        if (domCache.size > 40) domCache.delete(domCache.keys().next().value);
      }
    }
    if (token !== glowToken) return;
    player.style.setProperty('--glow', (pal && pal.cols[0]) || NT.S.accent);
    setBgPalette(pal ? padCover(pal.cols, pal.avg) : themePalette());
  }
  /* Три слоя фона по кругу: новый проявляется поверх старого, старый уходит только после этого (без чёрных просадок). */
  function setBgPalette(cols) {
    const bg = $('#playerBg');
    if (!bg) return;
    const layers = [...bg.children];
    const key = cols.join('|');
    const cur = layers.find(l => l.classList.contains('on'));
    if (cur && cur.dataset.c === key) return;
    const next = layers.find(l => !l.classList.contains('on') && !l.classList.contains('out')) || layers.find(l => l.classList.contains('out'));
    if (!next) return;
    clearTimeout(next._t);
    next.classList.remove('out', 'on');
    void next.offsetWidth;                 // перезапуск анимации появления
    cols.forEach((c, i) => next.style.setProperty('--c' + (i + 1), c));
    next.dataset.c = key;
    next.classList.add('on');
    if (cur) {
      cur.classList.remove('on');
      cur.classList.add('out');
      clearTimeout(cur._t);
      cur._t = setTimeout(() => cur.classList.remove('out'), 1000);
    }
  }
  function updatePlayerLyric() {
    const box = $('#playerLyrics'), track = $('#playerLyricsTrack');
    if (!box || !track) return;
    const tr = NT.cur;
    const setOn = on => {
      if (box.classList.contains('on') === on) return;
      flip(() => {
        box.classList.toggle('on', on);
        box.setAttribute('aria-hidden', on ? 'false' : 'true');
        $('#player').classList.toggle('haslyr', on);
      });
    };
    const reset = () => {
      box.classList.remove('loading');
      setOn(false);
      if (plData) { track.innerHTML = ''; plData = null; plIdx = -2; }
    };
    if (!tr) { reset(); return; }
    if (!NT.lyricCache.has(tr.id) && !lyricsFetching.has(tr.id)) {
      lyricsFetching.add(tr.id);
      const job = NT.S.autoLyrics && NT.isOnline()
        ? NT.Lib.fetchLyrics(tr)
        : NT.Lib.getLyrics(tr.id);
      job.then(rec => {
        lyricsFetching.delete(tr.id);
        // Запоминаем и неудачный поиск, чтобы не повторять его при каждом обновлении плеера.
        if (!rec) NT.lyricCache.set(tr.id, null);
        if (NT.cur && NT.cur.id === tr.id) updatePlayerLyric();
      }).catch(() => lyricsFetching.delete(tr.id));
    }
    const parsed = getParsed(tr.id);
    // Как в десктопной версии: бегущий текст показываем только для LRC с таймкодами.
    if (!parsed || !parsed.synced || !parsed.lines.length) {
      // Текст нового трека ещё ищется: не схлопываем блок (иначе экран «дёргается»), а прячем старые строки.
      const pending = !NT.lyricCache.has(tr.id) || lyricsFetching.has(tr.id);
      if (pending && box.classList.contains('on')) { box.classList.add('loading'); return; }
      reset();
      return;
    }
    box.classList.remove('loading');
    setOn(true);
    let snap = false;
    if (plData !== parsed) {
      plData = parsed; plIdx = -2; snap = true;
      track.innerHTML = parsed.lines.map((l, i) =>
        `<p data-i="${i}"${l.text ? '' : ' class="gap"'}>${l.text ? esc(l.text) : '···'}</p>`).join('');
    }
    const posNow = NT.Player.position();
    let idx = NothCore.lyricIndexAt(parsed.lines, posNow);
    // Дрожание времени на границе строк не должно «откатывать» подсветку назад и обратно (это и мерцало).
    if (!snap && plIdx >= 0 && idx === plIdx - 1 && plPos - posNow >= 0 && plPos - posNow < 0.6) idx = plIdx;
    plPos = posNow;
    if (!snap && idx === plIdx) return;
    plIdx = idx;
    const ps = track.children;
    for (let i = 0; i < ps.length; i++) {
      const d = Math.abs(i - idx);
      const cls = (parsed.lines[i].text ? '' : 'gap ') + (i === idx ? 'on' : d === 1 ? 'n1' : d === 2 ? 'n2' : '');
      if (ps[i].className !== cls) ps[i].className = cls;
      // слои заранее у ближайших строк: текст не перерастрируется посреди перехода
      const near = i >= idx - 2 && i <= idx + 5;
      if (ps[i]._wc !== near) { ps[i].style.willChange = near ? 'transform, opacity' : ''; ps[i]._wc = near; }
    }
    const h = parseFloat(getComputedStyle(box).getPropertyValue('--plh')) || 100;
    const cur = idx >= 0 ? ps[idx] : null;
    const y = cur ? Math.max(0, cur.offsetTop - h * 0.3) : 0;
    if (snap) track.style.transition = 'none';
    track.style.transform = `translateY(${-y}px)`;
    if (snap) { void track.offsetHeight; track.style.transition = ''; }
  }
  function updatePlayerButtons() {
    const playing = NT.Player.isPlaying();
    setIcon($('#playerPlay'), playing ? 'pause' : 'play');
    setIcon($('#miniPlay'), playing ? 'pause' : 'play');
    $('#playerPlay').setAttribute('aria-label', playing ? t('common.pause') : t('common.play'));
    $('#miniPlay').setAttribute('aria-label', playing ? t('common.pause') : t('common.play'));
    const st = NT.Q ? NT.Q.state : { shuffle: false, repeat: 'off' };
    $('#playerShuffle').classList.toggle('on', !!st.shuffle);
    const rep = $('#playerRepeat');
    rep.classList.toggle('on', st.repeat !== 'off');
    rep.classList.toggle('one', st.repeat === 'one');
    NT.els('.row.cur').forEach(r => r.classList.toggle('playing', playing));
  }
  function updateTime(detail) {
    const pos = detail ? detail.position : NT.Player.position();
    const dur = detail && detail.duration ? detail.duration : NT.Player.duration();
    const d = dur || (NT.cur ? NT.cur.dur : 0) || 0;
    const seek = $('#playerSeek');
    if (seek && !seeking) {
      seek.value = d ? Math.round(NT.clamp(pos / d, 0, 1) * 1000) : 0;
      seek.style.setProperty('--p', (d ? NT.clamp(pos / d, 0, 1) * 100 : 0) + '%');
    }
    $('#playerCur').textContent = NT.fmt(pos);
    $('#playerDur').textContent = d ? NT.fmt(d) : '0:00';
    const mp = $('#miniProgress');
    if (mp) mp.style.width = d ? (NT.clamp(pos / d, 0, 1) * 100) + '%' : '0%';
    updatePlayerLyric();
    updateLyricsActive();
  }
  function updateMini() {
    const mini = $('#mini');
    if (!mini) return;
    if (!NT.cur) { mini.hidden = true; return; }
    mini.hidden = false;
    const tr = NT.cur;
    const src = NT.Lib.coverURL(tr);
    const img = $('#miniCover');
    if (src) { img.src = src; img.style.display = 'block'; $('#miniFallback').style.display = 'none'; }
    else { img.removeAttribute('src'); img.style.display = 'none'; $('#miniFallback').style.display = 'flex'; }
    $('#miniTitle').textContent = tr.title || t('common.chooseTrack');
    $('#miniArtist').textContent = NT.artistName(tr);
    const d = NT.Player.duration() || tr.dur || 0;
    $('#miniProgress').style.width = d ? (NT.clamp(NT.Player.position() / d, 0, 1) * 100) + '%' : '0%';
    setIcon($('#miniPlay'), NT.Player.isPlaying() ? 'pause' : 'play');
  }
  function updatePlayerAll() {
    updatePlayerTrack();
    updatePlayerButtons();
    updateTime();
  }
  function openPlayer() {
    playerOpen = true;
    const p = $('#player');
    p.classList.add('open');
    p.setAttribute('aria-hidden', 'false');
    updatePlayerAll();
    wakePlayerUI();
    scheduleIdle();
    vizStart();
  }
  function closePlayer() {
    playerOpen = false;
    clearTimeout(idleTimer);
    const p = $('#player');
    p.classList.remove('open');
    p.classList.remove('idle');
    p.classList.remove('dim');
    relayoutPending = false; touchOnCard = false;
    p.setAttribute('aria-hidden', 'true');
  }
  /* Верх и низ плеера гаснут, если экран не трогают 3 секунды */
  /* FLIP: раскладка меняется сразу, а к прежнему положению элементы «возвращаются» через transform.
     Так переход плавный и не пересчитывает раскладку на каждом кадре. */
  const FLIP_MS = 560, FLIP_EASE = 'cubic-bezier(.22,.8,.2,1)';
  const reduceMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  function flip(change) {
    const art = $('#playerArt'), lyr = $('#playerLyrics'), card = $('#playerCard');
    const els = [art, lyr, card].filter(Boolean);
    if (!playerOpen || reduceMotion() || !els[0].animate) { change(); return; }
    const first = els.map(e => e.getBoundingClientRect());
    els.forEach(e => e.getAnimations().forEach(a => { if (a.id === 'flip') a.cancel(); }));
    change();
    els.forEach((e, i) => {
      const f = first[i], l = e.getBoundingClientRect();
      if (!l.width) return;
      const dx = f.left - l.left, dy = f.top - l.top;
      let from, to = { transform: 'none' };
      if (e === art) {
        const sc = f.width / l.width;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sc - 1) < 0.01) return;
        from = { transformOrigin: '0 0', transform: `translate(${dx}px,${dy}px) scale(${sc})` };
        to = { transformOrigin: '0 0', transform: 'none' };
      } else {
        const grow = l.height - f.height;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(grow) < 1) return;
        from = { transform: `translate(${dx}px,${dy}px)` };
        if (e === lyr && grow > 1) { from.clipPath = `inset(0 0 ${grow}px 0)`; to.clipPath = 'inset(0 0 0 0)'; }   // блок с текстом раскрывается, а не «выскакивает»
      }
      const a = e.animate([from, to], { duration: FLIP_MS, easing: FLIP_EASE });
      a.id = 'flip';
    });
  }
  /* Два класса: dim — панели сверху и снизу гаснут/возвращаются сразу по касанию;
     idle — раскладка (обложка и текст растянуты). Если палец лёг на рамку плеера (ползунок, кнопки),
     раскладку возвращаем только после отпускания, чтобы элементы не уезжали из-под пальца. */
  let touchOnCard = false, relayoutPending = false;
  function relayoutLyrics() {
    plIdx = -2;            // высота блока с текстом меняется — пересчитываем положение строки
    updatePlayerLyric();
  }
  function setIdle(on) {
    const p = $('#player');
    if (on) {
      relayoutPending = false;
      p.classList.add('dim');
      if (!p.classList.contains('idle')) { flip(() => p.classList.add('idle')); relayoutLyrics(); }
      return;
    }
    p.classList.remove('dim');
    if (!p.classList.contains('idle')) return;
    if (touchOnCard) { relayoutPending = true; return; }
    flip(() => p.classList.remove('idle'));
    relayoutLyrics();
  }
  function touchEnded() {
    touchOnCard = false;
    const p = $('#player');
    if (relayoutPending) {
      relayoutPending = false;
      if (p.classList.contains('idle') && !p.classList.contains('dim')) { flip(() => p.classList.remove('idle')); relayoutLyrics(); }
    }
    scheduleIdle();
  }
  function wakePlayerUI() {
    clearTimeout(idleTimer);
    setIdle(false);
  }
  function scheduleIdle() {
    clearTimeout(idleTimer);
    if (!playerOpen) return;
    idleTimer = setTimeout(() => {
      if (!playerOpen || sheetOpen || searchOpen || !$('#modal').hidden) { scheduleIdle(); return; }
      setIdle(true);
    }, 3000);
  }
  /* Точки внизу экрана, как в полноэкранном режиме на ПК.
     Живой анализатор на <audio> в Android WebView ломает фоновое воспроизведение, поэтому спектр
     считается заранее: файл один раз декодируется отдельно (OfflineAudioContext), по нему строятся
     кадры спектра, а при воспроизведении точки берут кадр по текущей позиции трека. */
  const SPEC_RATE = 22050, SPEC_FFT = 256, SPEC_BINS = 96, SPEC_FPS = 30, SPEC_MAX_BYTES = 90 * 1024 * 1024;
  const specCache = new Map();           // id -> { n, data, fps } | null (не удалось)
  let specBusy = null;

  /* Расчёт спектра: самодостаточная функция, которая целиком уходит в Web Worker
     (раньше он шёл в главном потоке порциями и давал ~3 секунды подвисаний). */
  function specCompute(mono, rate, FFT, BINS, FPS) {
    var win = new Float32Array(FFT), rev = new Uint16Array(FFT);
    var cosT = new Float32Array(FFT / 2), sinT = new Float32Array(FFT / 2);
    var bits = Math.round(Math.log(FFT) / Math.LN2), i, k;
    for (i = 0; i < FFT; i++) {                      // окно Блэкмана, как у AnalyserNode
      var x = i / FFT;
      win[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
      var r = 0, v = i;
      for (k = 0; k < bits; k++) { r = (r << 1) | (v & 1); v >>= 1; }
      rev[i] = r;
    }
    for (i = 0; i < FFT / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / FFT); sinT[i] = -Math.sin(2 * Math.PI * i / FFT); }
    var re = new Float32Array(FFT), im = new Float32Array(FFT);
    var hop = Math.round(rate / FPS), n = Math.max(1, Math.floor(mono.length / hop));
    var data = new Uint8Array(n * BINS), prev = new Float32Array(BINS), norm = 1 / FFT;
    for (var f = 0; f < n; f++) {
      var start = f * hop;
      for (i = 0; i < FFT; i++) {
        var sv = start + i < mono.length ? mono[start + i] : 0;
        re[rev[i]] = sv * win[i]; im[rev[i]] = 0;
      }
      for (var size = 2; size <= FFT; size <<= 1) {
        var half = size >> 1, step = FFT / size;
        for (var a0 = 0; a0 < FFT; a0 += size) {
          for (var j = 0, kk = 0; j < half; j++, kk += step) {
            var l = a0 + j, q = l + half;
            var tr = re[q] * cosT[kk] - im[q] * sinT[kk];
            var ti = re[q] * sinT[kk] + im[q] * cosT[kk];
            re[q] = re[l] - tr; im[q] = im[l] - ti;
            re[l] += tr; im[l] += ti;
          }
        }
      }
      for (k = 0; k < BINS; k++) {
        var mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * norm * 2;
        prev[k] = 0.65 * prev[k] + 0.35 * mag;                                   // сглаживание по времени
        var db = 20 * Math.log(prev[k] + 1e-9) / Math.LN10;
        var bv = Math.round((db + 100) / 70 * 255);                              // как getByteFrequencyData
        data[f * BINS + k] = bv < 0 ? 0 : bv > 255 ? 255 : bv;
      }
    }
    return { n: n, data: data, fps: rate / hop };
  }
  let specWorker = null, specSeq = 0;
  const specWait = new Map();
  function getSpecWorker() {
    if (specWorker !== null) return specWorker || null;
    try {
      const src = 'self.onmessage=function(e){var d=e.data;var r=(' + specCompute.toString() + ')(d.mono,d.rate,d.fft,d.bins,d.fps);' +
        'self.postMessage({id:d.id,n:r.n,fps:r.fps,data:r.data},[r.data.buffer]);};';
      specWorker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      specWorker.onmessage = e => { const w = specWait.get(e.data.id); if (w) { specWait.delete(e.data.id); w(e.data); } };
      specWorker.onerror = () => { specWait.forEach(w => w(null)); specWait.clear(); };
    } catch (e) { specWorker = false; }
    return specWorker || null;
  }
  async function analyzeTrack(tr) {
    if (!tr || !tr.file || specCache.has(tr.id) || specBusy === tr.id) return;
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const wk = getSpecWorker();
    if ((tr.file.size || 0) > SPEC_MAX_BYTES || !Ctx || !wk) { specCache.set(tr.id, null); return; }
    specBusy = tr.id;
    const alive = () => NT.cur && NT.cur.id === tr.id;
    try {
      const buf = await tr.file.arrayBuffer();
      if (!alive()) return;
      const ab = await new Ctx(1, 1, SPEC_RATE).decodeAudioData(buf);   // декодирование идёт вне главного потока
      if (!alive()) return;
      // в моно — короткими порциями, чтобы не занимать главный поток
      const ch = ab.numberOfChannels, len = ab.length;
      const mono = new Float32Array(len);
      for (let c = 0; c < ch; c++) {
        const d = ab.getChannelData(c);
        for (let from = 0; from < len; from += 1000000) {
          const to = Math.min(len, from + 1000000);
          for (let i = from; i < to; i++) mono[i] += d[i] / ch;
          if (to < len) { await new Promise(r => setTimeout(r, 0)); if (!alive()) return; }
        }
      }
      const res = await new Promise(resolve => {
        const id = ++specSeq;
        specWait.set(id, resolve);
        wk.postMessage({ id, mono, rate: ab.sampleRate, fft: SPEC_FFT, bins: SPEC_BINS, fps: SPEC_FPS }, [mono.buffer]);
      });
      specCache.set(tr.id, res ? { n: res.n, data: res.data, fps: res.fps } : null);   // результат годится, даже если трек уже сменился
      if (specCache.size > 4) specCache.delete(specCache.keys().next().value);
    } catch (e) {
      if (alive()) specCache.set(tr.id, null);                          // не декодируется: запасной режим
    } finally {
      if (specBusy === tr.id) specBusy = null;
    }
  }
  let vizRun = false, vizH = [], vizV = [], vizLast = 0, vizIdle = false, vizSeed = 1, vizTimer = 0;
  const vizBins = new Float32Array(SPEC_BINS);
  function vizSeedFor(tr) {
    const k = String((tr && tr.id) || 'x');
    let h = 7;
    for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0;
    return h;
  }
  function vizEnsure() {
    clearTimeout(vizTimer);
    const tr = NT.cur;
    if (!tr || specCache.has(tr.id)) return;
    vizTimer = setTimeout(() => { if (playerOpen) analyzeTrack(NT.cur); }, 700);
  }
  /* Спектр текущего кадра по позиции трека: true, если реальные данные есть. */
  function vizSpectrum() {
    const tr = NT.cur, sp = tr && specCache.get(tr.id);
    if (!sp) return false;
    const x = Math.max(0, NT.Player.position()) * sp.fps;
    const i0 = Math.min(sp.n - 1, Math.floor(x)), i1 = Math.min(sp.n - 1, i0 + 1), fr = x - Math.floor(x);
    for (let k = 0; k < SPEC_BINS; k++) {
      vizBins[k] = sp.data[i0 * SPEC_BINS + k] * (1 - fr) + sp.data[i1 * SPEC_BINS + k] * fr;
    }
    return true;
  }
  function vizLoop(now) {
    if (!playerOpen) { vizRun = false; return; }
    requestAnimationFrame(vizLoop);
    if (document.hidden || now - vizLast < 22) return;      // не чаще ~45 кадров/с
    const cv = $('#playerViz');
    if (!cv) return;
    const dt = Math.min(3, Math.max(0.2, (now - vizLast) / 16.7 || 1));
    vizLast = now;
    const au = NT.Player.audio;
    const playing = NT.Player.isPlaying() && au.readyState >= 3 && !au.seeking;   // пока трек грузится, точки опускаются, а не замирают
    if (!playing && vizIdle) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    const pitch = Math.round(14 * dpr);
    const cols = Math.floor(W / pitch), rows = Math.max(3, Math.floor(H / pitch));
    const r = pitch * 0.22, ox = (W - cols * pitch) / 2;
    if (vizH.length !== cols) { vizH = new Array(cols).fill(0); vizV = new Array(cols).fill(0); }
    const real = playing && vizSpectrum();
    const tsec = now / 1000, seed = (vizSeed % 997) / 997 * 6.28;
    const bpm = 96 + (vizSeed % 41);
    const pulse = Math.pow(Math.max(0, Math.sin(tsec * Math.PI * bpm / 60)), 2);
    let moving = false;
    const parts = [];
    g.fillStyle = 'rgba(255,255,255,.7)';
    g.beginPath();
    for (let i = 0; i < cols; i++) {
      let target = 0;
      if (real) {
        // та же раскладка столбцов по частотам, что в десктопной версии
        const pos = Math.pow(i / cols, 1.25) * (SPEC_BINS * 0.9);
        const a = Math.floor(pos), b = Math.min(SPEC_BINS - 1, a + 1), f = pos - a;
        const v = (vizBins[Math.min(a, SPEC_BINS - 1)] * (1 - f) + vizBins[b] * f) / 255;
        target = Math.min(rows, Math.pow(v, 1.15) * rows * 1.15);
      } else if (playing) {
        // пока трек анализируется (или не декодируется) — временная имитация
        const x = i / cols;
        const env = Math.pow(1 - x, 0.9) * 0.7 + 0.3;
        const n = (Math.sin(tsec * (1.3 + (i % 5) * 0.37) + i * 1.7 + seed)
          + 0.6 * Math.sin(tsec * (2.1 + (i % 3) * 0.5) - i * 0.9 + seed * 2) + 1.6) / 3.2;
        const beat = (1 - x) * 0.55;
        const v = env * n * (1 - beat + beat * pulse);
        target = Math.min(rows, Math.pow(NT.clamp(v, 0, 1), 1.15) * rows * 1.15);
      }
      let h = vizH[i], vel = vizV[i];
      if (target >= h) { h += (target - h) * (1 - Math.pow(0.55, dt)); vel = 0; }
      else { vel += 0.022 * dt; h = Math.max(target, h - vel * dt); }
      if (h < 0.01 && target === 0) h = 0;
      vizH[i] = h; vizV[i] = vel;
      if (h > 0) moving = true;
      const full = Math.floor(h), part = h - full;
      const cx = ox + i * pitch + pitch / 2, rr = r * 1.2;
      for (let j = 0; j < full; j++) {
        const cy = H - (j * pitch + pitch / 2);
        g.moveTo(cx + rr, cy); g.arc(cx, cy, rr, 0, 6.3);     // все точки: одним путём и одной заливкой
      }
      if (part > 0.03 && full < rows) parts.push(cx, H - (full * pitch + pitch / 2), part);
    }
    g.fill();
    for (let k = 0; k < parts.length; k += 3) {
      g.fillStyle = 'rgba(255,255,255,' + (0.7 * parts[k + 2]).toFixed(3) + ')';
      g.beginPath(); g.arc(parts[k], parts[k + 1], r * 1.2 * (0.55 + 0.45 * parts[k + 2]), 0, 6.3); g.fill();
    }
    vizIdle = !playing && !moving;
  }
  function vizStart() {
    vizSeed = vizSeedFor(NT.cur);
    vizEnsure();
    if (vizRun || !playerOpen) return;
    vizRun = true; vizIdle = false;
    requestAnimationFrame(vizLoop);
  }
  /* Системная кнопка «Назад» / свайп назад: закрывает верхний слой.
     Возвращает true, если что-то закрыто; false — значит, можно выходить из приложения. */
  function handleBack() {
    if (!$('#modal').hidden) { closeDialog(false); return true; }
    if (sheetOpen) { closeSheet(); return true; }
    if (searchOpen) { closeSearch(); return true; }
    if (playerOpen) { closePlayer(); return true; }
    if (NT.route) { goBack(); return true; }
    if (NT.tab && NT.tab !== 'library') { goTab('library'); return true; }
    return false;
  }

  /* ---------- шторки ---------- */
  function openSheet(title, html, opts) {
    opts = opts || {};
    sheetOpen = true;
    sheetKind = opts.kind || '';
    $('#sheetTitle').textContent = title;
    $('#sheetBody').innerHTML = html;
    $('#sheet').classList.toggle('full', !!opts.full);
    $('#sheet').classList.add('open');
    $('#sheet').setAttribute('aria-hidden', 'false');
    const scrim = $('#scrim');
    scrim.hidden = false;
    requestAnimationFrame(() => scrim.classList.add('show'));
    $('#sheetBody').scrollTop = 0;
    if (!opts.keep) { sheetTrackId = null; sheetPlaylistId = null; }
  }
  function closeSheet() {
    if (!sheetOpen) return;
    const wasKind = sheetKind;
    sheetOpen = false;
    sheetKind = '';
    sheetTrackId = null;
    sheetPlaylistId = null;
    $('#sheet').classList.remove('open');
    $('#sheet').setAttribute('aria-hidden', 'true');
    $('#sheet').style.transform = '';
    const scrim = $('#scrim');
    scrim.classList.remove('show');
    setTimeout(() => { if (!sheetOpen) scrim.hidden = true; }, 260);
    lyricsState = { id: null, rec: null, parsed: null, loading: false, active: -1, userScroll: 0 };
    if (wasKind === 'plpicker') render();
    if (playerOpen) { wakePlayerUI(); scheduleIdle(); }
  }
  function sheetAction(ic, title, sub, act, attrs, danger) {
    return `<button class="sheet-action${danger ? ' danger' : ''}" data-act="${act}" ${attrs || ''}>
      <span class="sa-ic">${icon(ic)}</span>
      <span class="sa-main"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span>
      ${icon('right', 'chev')}
    </button>`;
  }
  function openMenu() {
    const rows = [
      sheetAction('search', t('common.search'), '', 'openSearch'),
      folderAction(),
      sheetAction('music', t('lib.importFiles'), t('lib.importFilesHint'), 'importFiles'),
      sheetAction('lyrics', t('lib.importLyrics'), t('lib.importLyricsHint'), 'importLyrics'),
      sheetAction('settings', t('nav.settings'), '', 'openSettings')
    ];
    if (NT.installPrompt && !standalone()) rows.unshift(sheetAction('download', t('set.install'), t('set.installDesc'), 'install'));
    if (NT.updateReady) rows.unshift(sheetAction('refresh', t('set.updateFound'), '', 'applyUpdate'));
    openSheet(t('common.menu'), rows.join(''), { kind: 'menu' });
  }
  function openImportMenu() {
    openSheet(t('lib.importMenu'), [
      folderAction(),
      sheetAction('music', t('lib.importFiles'), t('lib.importFilesHint'), 'importFiles'),
      sheetAction('lyrics', t('lib.importLyrics'), t('lib.importLyricsHint'), 'importLyrics')
    ].join(''), { kind: 'import' });
  }

  function openTrackMenu(id, plId) {
    const tr = NT.Lib.get(id);
    if (!tr) return;
    sheetTrackId = id;
    sheetPlaylistId = plId || null;
    const inPl = plId && (() => { const p = NT.Lib.playlistById(plId); return p && p.ids.includes(id); })();
    const head = `<div class="sheet-track"><div class="row-art">${coverImg(tr)}</div><div class="row-main"><div class="row-title">${esc(tr.title)}</div><div class="row-sub">${esc(NT.artistName(tr))}</div></div></div>`;
    const rows = [
      sheetAction('play', t('trm.play'), '', 'playOne', `data-id="${esc(id)}"`),
      sheetAction('next', t('trm.playNext'), '', 'playNext', `data-id="${esc(id)}"`),
      sheetAction('queue', t('trm.addQueue'), '', 'queueLast', `data-id="${esc(id)}"`),
      sheetAction('playlists', t('trm.addPlaylist'), '', 'openAddPlaylist', `data-id="${esc(id)}"`),
      sheetAction('lyrics', t('trm.lyrics'), '', 'openLyrics', `data-id="${esc(id)}"`),
      sheetAction('artists', t('trm.artist'), '', 'openArtistFromTrack', `data-id="${esc(id)}"`),
      sheetAction('image', t('trm.cover'), '', 'changeCover', `data-id="${esc(id)}"`),
      inPl ? sheetAction('x', t('pl.remove'), '', 'removeFromPlaylist', `data-id="${esc(id)}" data-pl="${esc(plId)}"`) : '',
      sheetAction('trash', t('trm.delete'), '', 'deleteTrack', `data-id="${esc(id)}"`, true)
    ];
    openSheet(t('trm.title'), head + rows.join(''), { kind: 'track', keep: true });
  }

  function openAddPlaylist(id) {
    sheetTrackId = id;
    const rows = NT.PL.map(p => {
      const has = p.ids.includes(id);
      return `<button class="sheet-action" data-act="addToPlaylist" data-pl="${esc(p.id)}" data-id="${esc(id)}">
        <span class="sa-ic">${icon('playlists')}</span>
        <span class="sa-main"><b>${esc(p.name)}</b><span>${esc(NT.trackCount(p.ids.length))}</span></span>
        ${has ? `<span class="badge on">${icon('check')}</span>` : icon('plus')}
      </button>`;
    }).join('');
    const html = `<button class="sheet-action" data-act="newPlaylistForTrack" data-id="${esc(id)}">
      <span class="sa-ic">${icon('plus')}</span>
      <span class="sa-main"><b>${esc(t('pl.newInline'))}</b></span>
      ${icon('right', 'chev')}
    </button>` + rows;
    openSheet(t('pl.addTo'), html, { kind: 'addpl', keep: true });
  }

  function openPlaylistMenu(id) {
    sheetPlaylistId = id;
    const p = NT.Lib.playlistById(id);
    if (!p) return;
    openSheet(p.name, [
      sheetAction('edit', t('common.rename'), '', 'renamePlaylist', `data-id="${esc(id)}"`),
      sheetAction('plus', t('pl.addTracks'), '', 'addTracksToPlaylist'),
      sheetAction('trash', t('common.delete'), '', 'deletePlaylist', `data-id="${esc(id)}"`, true)
    ].join(''), { kind: 'plmenu', keep: true });
  }

  /* ---------- выбор треков для плейлиста ---------- */
  function openPlaylistPicker(plId) {
    const p = NT.Lib.playlistById(plId);
    if (!p) return;
    sheetPlaylistId = plId;
    openSheet(t('pl.addTracks'), '', { kind: 'plpicker', keep: true });
    renderPlaylistPicker();
  }
  function renderPlaylistPicker() {
    if (sheetKind !== 'plpicker') return;
    const p = NT.Lib.playlistById(sheetPlaylistId);
    if (!p) return;
    const body = $('#sheetBody');
    const top = body.scrollTop;
    if (!NT.tracks.length) {
      body.innerHTML = emptyBlock('music', t('lib.emptyTitle'), t('lib.emptyText'), '');
      return;
    }
    const rows = NT.tracks.map(tr => {
      const has = p.ids.includes(tr.id);
      const cover = NT.Lib.coverURL(tr);
      return `<button class="sheet-action" data-act="togglePlaylistTrack" data-pl="${esc(p.id)}" data-id="${esc(tr.id)}">
        <span class="sa-ic" style="padding:0;overflow:hidden">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover">` : icon('music')}</span>
        <span class="sa-main"><b>${esc(tr.title)}</b><span>${esc(NT.artistName(tr))}</span></span>
        <i class="badge${has ? ' on' : ''}">${has ? icon('check') : icon('plus')}</i>
      </button>`;
    }).join('');
    body.innerHTML = `<div class="lyr-note">${esc(t('pl.pickerHint'))}</div>${rows}`;
    body.scrollTop = top;
  }

  /* ---------- очередь ---------- */
  function openQueue() {
    openSheet(t('q.title'), '', { kind: 'queue' });
    renderQueue();
  }
  function qrowHTML(tr, opts) {
    opts = opts || {};
    const cur = NT.cur && NT.cur.id === tr.id;
    return `<div class="qrow${cur ? ' cur' : ''}">
      <span class="qart">${coverImg(tr)}</span>
      <button class="qmain" data-act="${opts.current ? 'openPlayer' : 'queueJump'}" data-id="${esc(tr.id)}">
        <b>${esc(tr.title)}</b><span>${esc(NT.artistName(tr))}</span>
      </button>
      ${opts.current ? `<button class="iconbtn" data-act="togglePlay" aria-label="${esc(t('common.pause'))}">${icon(NT.Player.isPlaying() ? 'pause' : 'play')}</button>`
        : opts.remove ? `<button class="iconbtn" data-act="queueRemove" data-id="${esc(tr.id)}" aria-label="${esc(t('q.remove'))}">${icon('x')}</button>` : ''}
    </div>`;
  }
  function renderQueue() {
    if (sheetKind !== 'queue') return;
    const body = $('#sheetBody');
    if (!NT.Q) { body.innerHTML = `<div class="sheet-empty">${esc(t('q.empty'))}</div>`; return; }
    const L = NT.Q.list();
    const cur = NT.cur && NT.cur.id === L.current ? NT.cur : (L.current ? NT.Lib.get(L.current) : null);
    const upcoming = L.upcoming.map(id => NT.Lib.get(id)).filter(Boolean);
    const past = L.past.map(id => NT.Lib.get(id)).filter(Boolean).slice(-10).reverse();
    let html = `<div class="lyr-tools">
      <button class="btn ghost" data-act="queueShuffle">${icon('shuffle')}${esc(t('q.shuffleUp'))}</button>
      <button class="btn ghost" data-act="queueClear">${icon('trash')}${esc(t('q.clear'))}</button>
    </div>`;
    if (!cur && !upcoming.length) {
      body.innerHTML = html + emptyBlock('queue', t('q.empty'), t('q.emptyHint'), '');
      return;
    }
    if (cur) html += `<div class="qsec"><h4>${esc(t('q.now'))}</h4>${qrowHTML(cur, { current: true })}</div>`;
    if (upcoming.length) html += `<div class="qsec"><h4><span>${esc(t('q.next'))}</span><span>${esc(NT.trackCount(upcoming.length))}</span></h4>${upcoming.map(tr => qrowHTML(tr, { remove: true })).join('')}</div>`;
    if (past.length) html += `<div class="qsec"><h4>${esc(t('q.history'))}</h4>${past.map(tr => qrowHTML(tr, {})).join('')}</div>`;
    body.innerHTML = html;
  }

  /* ---------- тексты ---------- */
  function sourceLabel(src) {
    if (src === 'file') return t('lyr.sourceFile');
    if (src === 'tag') return t('lyr.sourceTag');
    if (src === 'lrclib') return t('lyr.sourceLrclib');
    return t('lyr.sourceManual');
  }
  function openLyrics(id) {
    const tr = NT.Lib.get(id);
    if (!tr) { NT.toast(t('lyr.noTrack')); return; }
    lyricsState = { id, rec: NT.lyricCache.get(id) || null, parsed: null, loading: false, active: -1, userScroll: 0 };
    openSheet(t('lyr.title'), '', { kind: 'lyrics', full: true });
    loadLyricsSheet(false);
  }
  async function loadLyricsSheet(forceSearch) {
    const id = lyricsState.id;
    if (!id) return;
    const tr = NT.Lib.get(id);
    if (!tr) return;
    lyricsState.loading = true;
    renderLyricsSheet();
    let rec = await NT.Lib.getLyrics(id);
    if (!rec && (forceSearch || NT.S.autoLyrics) && NT.isOnline()) {
      try { rec = await NT.Lib.fetchLyrics(tr); } catch (e) { rec = null; }
    }
    if (!sheetOpen || sheetKind !== 'lyrics' || lyricsState.id !== id) { lyricsState.loading = false; return; }
    lyricsState.loading = false;
    lyricsState.rec = rec || null;
    lyricsState.parsed = rec && rec.text ? NothCore.parseLyrics(rec.text) : null;
    lyricsState.active = -1;
    renderLyricsSheet();
  }
  function renderLyricsSheet() {
    if (sheetKind !== 'lyrics') return;
    const body = $('#sheetBody');
    const id = lyricsState.id;
    const tr = id ? NT.Lib.get(id) : null;
    if (!tr) { body.innerHTML = `<div class="sheet-empty">${esc(t('lyr.noTrack'))}</div>`; return; }
    const tools = `<div class="lyr-tools">
      <button class="btn ghost" data-act="lyricsSearch">${icon('globe')}${esc(t('lyr.search'))}</button>
      <button class="btn ghost" data-act="lyricsLoad">${icon('download')}${esc(t('lyr.load'))}</button>
      <button class="btn ghost" data-act="lyricsPaste">${icon('edit')}${esc(t('lyr.paste'))}</button>
    </div>`;
    if (lyricsState.loading) {
      body.innerHTML = tools + `<div class="lyr-empty"><span class="spinner lg"></span><p style="margin-top:14px">${esc(t('lyr.searching'))}</p></div>`;
      return;
    }
    const rec = lyricsState.rec;
    if (!rec || !rec.text) {
      body.innerHTML = tools + `<div class="lyr-empty">${icon('lyrics')}
        <h2 style="font-size:17px;margin-bottom:8px">${esc(t('lyr.emptyTitle'))}</h2>
        <p>${esc(NT.isOnline() ? t('lyr.emptyText') : t('lyr.offline'))}</p>
        <button class="btn primary" data-act="lyricsSearch">${icon('globe')}${esc(t('lyr.search'))}</button>
        ${!NT.isOnline() ? `<p style="margin-top:14px;font-size:11px">${esc(t('lyr.offline'))}</p>` : ''}
      </div>`;
      return;
    }
    const parsed = lyricsState.parsed || NothCore.parseLyrics(rec.text);
    lyricsState.parsed = parsed;
    let inner = '';
    if (parsed.synced) {
      inner = parsed.lines.map((l, i) => `<div class="lyr-line" data-act="lyricsLine" data-i="${i}" data-t="${l.t}">${esc(l.text) || '♪'}</div>`).join('');
    } else {
      inner = parsed.lines.map(l => l.text ? `<div class="lyr-line" data-act="lyricsLine">${esc(l.text)}</div>` : '<div class="lyr-gap"></div>').join('');
    }
    body.innerHTML = tools +
      `<div class="lyr-src">${esc(sourceLabel(rec.source))} · ${esc(parsed.synced ? t('lyr.synced') : t('lyr.plain'))}</div>` +
      `<div class="lyrics${parsed.synced ? '' : ' plain'}" id="lyricsBox">${inner}</div>`;
    body.scrollTop = 0;
    updateLyricsActive();
  }
  function updateLyricsActive() {
    if (!sheetOpen || sheetKind !== 'lyrics' || !lyricsState.parsed || !lyricsState.parsed.synced) return;
    if (!NT.cur || NT.cur.id !== lyricsState.id) return;
    const idx = NothCore.lyricIndexAt(lyricsState.parsed.lines, NT.Player.position());
    if (idx === lyricsState.active) return;
    lyricsState.active = idx;
    const box = $('#lyricsBox');
    if (!box) return;
    const lines = box.querySelectorAll('.lyr-line');
    lines.forEach((el, i) => el.classList.toggle('on', i === idx));
    const el = idx >= 0 ? lines[idx] : null;
    if (!el) return;
    if (Date.now() - lyricsState.userScroll < 3000) return;
    const body = $('#sheetBody');
    const br = body.getBoundingClientRect(), er = el.getBoundingClientRect();
    if (er.top < br.top + 60 || er.bottom > br.bottom - 80) {
      programScroll = true;
      body.scrollTo({ top: body.scrollTop + (er.top - br.top) - body.clientHeight * 0.38, behavior: 'smooth' });
      setTimeout(() => { programScroll = false; }, 500);
    }
  }
  async function lyricsSearchFlow() {
    if (!NT.isOnline()) { NT.toast(t('lyr.offline')); return; }
    await loadLyricsSheet(true);
  }
  async function lyricsPasteFlow() {
    const id = lyricsState.id;
    const rec = lyricsState.rec;
    const text = await dialog({
      title: t('lyr.pasteTitle'),
      text: t('lyr.pasteHint'),
      textarea: true,
      value: rec ? rec.text : '',
      ok: t('common.save')
    });
    if (typeof text !== 'string' || !text.trim()) return;
    await NT.Lib.setLyrics(id, text, 'manual');
    lyricsState.rec = NT.lyricCache.get(id) || { text, source: 'manual' };
    lyricsState.parsed = NothCore.parseLyrics(text);
    lyricsState.active = -1;
    renderLyricsSheet();
    updatePlayerLyric();
    NT.toast(t('lyr.saved'), 'ok');
  }

  /* ---------- диалоги ---------- */
  function dialog(opts) {
    return new Promise(resolve => {
      const modal = $('#modal'), form = $('#dialog');
      dialogState = { resolve, opts };
      form.innerHTML = `<h3>${esc(opts.title || '')}</h3>
        ${opts.text ? `<p>${esc(opts.text)}</p>` : ''}
        ${opts.input ? `<input id="dlgInput" type="text" value="${esc(opts.value || '')}" placeholder="${esc(opts.placeholder || '')}" autocomplete="off">` : ''}
        ${opts.textarea ? `<textarea id="dlgText" placeholder="${esc(opts.placeholder || '')}">${esc(opts.value || '')}</textarea>` : ''}
        <div class="dialog-actions">
          ${opts.cancel === false ? '' : `<button type="button" class="btn ghost" data-dlg="cancel">${esc(t('common.cancel'))}</button>`}
          <button type="submit" class="btn ${opts.danger ? 'danger' : 'primary'}" data-dlg="ok">${esc(opts.ok || t('common.done'))}</button>
        </div>`;
      modal.hidden = false;
      setTimeout(() => {
        const inp = $('#dlgInput') || $('#dlgText');
        if (inp) { inp.focus(); if (opts.input && opts.value) inp.select(); }
      }, 70);
    });
  }
  function closeDialog(value) {
    const modal = $('#modal');
    modal.hidden = true;
    const st = dialogState;
    dialogState = null;
    if (st) st.resolve(value);
  }
  function submitDialog(e) {
    e.preventDefault();
    if (!dialogState) return;
    const { opts } = dialogState;
    let value = true;
    if (opts.input) {
      const inp = $('#dlgInput');
      value = inp ? inp.value.trim() : '';
      if (opts.required && !value) {
        if (inp) { inp.style.borderColor = 'var(--accent)'; inp.focus(); }
        return;
      }
    }
    if (opts.textarea) {
      const ta = $('#dlgText');
      value = ta ? ta.value : '';
    }
    closeDialog(value);
  }
  async function newPlaylistFlow(addTrackId) {
    const name = await dialog({
      title: t('pl.createTitle'), input: true, required: true,
      placeholder: t('pl.namePlaceholder'), ok: t('common.create')
    });
    if (!name) return;
    const p = NT.Lib.createPlaylist(name);
    if (addTrackId) NT.Lib.addToPlaylist(p.id, addTrackId);
    NT.toast(t('pl.created'), 'ok');
    if (addTrackId) NT.toast(t('pl.added', { name: p.name }), 'ok');
    if (sheetOpen) closeSheet();
    if (NT.tab === 'playlists' || (NT.route && NT.route.name === 'playlist')) render();
  }
  async function renamePlaylistFlow(id) {
    const p = NT.Lib.playlistById(id);
    if (!p) return;
    const name = await dialog({ title: t('pl.renameTitle'), input: true, required: true, value: p.name, ok: t('common.save') });
    if (!name) return;
    NT.Lib.renamePlaylist(id, name);
    if (sheetOpen) closeSheet();
    render();
  }
  async function deletePlaylistFlow(id) {
    const p = NT.Lib.playlistById(id);
    if (!p) return;
    const ok = await dialog({ title: t('pl.deleteTitle'), text: t('pl.deleteText', { name: p.name }), ok: t('common.delete'), danger: true });
    if (!ok) return;
    NT.Lib.deletePlaylist(id);
    if (NT.route && NT.route.name === 'playlist' && NT.route.id === id) NT.route = null;
    if (sheetOpen) closeSheet();
    render();
  }
  async function deleteTrackFlow(id) {
    const tr = NT.Lib.get(id);
    if (!tr) return;
    const ok = await dialog({ title: t('trm.deleteTitle'), text: t('trm.deleteText', { name: tr.title }), ok: t('common.delete'), danger: true });
    if (!ok) return;
    if (sheetOpen) closeSheet();
    await NT.Lib.removeTrack(id);
    if (NT.NativeArtCacheClear) NT.NativeArtCacheClear();
    if (NT.NativeSync) NT.NativeSync();
    NT.toast(t('trm.deleted'));
    render();
  }
  async function clearLibraryFlow() {
    const ok = await dialog({ title: t('set.clearTitle'), text: t('set.clearText'), ok: t('common.delete'), danger: true });
    if (!ok) return;
    if (sheetOpen) closeSheet();
    await NT.Lib.clearLibrary();
    if (NT.NativeArtCacheClear) NT.NativeArtCacheClear();
    if (NT.NativeSync) NT.NativeSync();
    NT.toast(t('set.cleared'));
    render();
    updatePlayerAll();
  }

  /* ---------- импорт ---------- */
  let importBusy = false;
  function showImport() {
    const box = $('#import');
    box.hidden = false;
    $('#importBar').style.width = '0%';
    $('#importCount').textContent = '';
    $('#importStatus').textContent = t('imp.preparing');
    $('#importHint').textContent = t('imp.hint');
    $('#importCancel').textContent = t('imp.cancel');
  }
  function hideImport() { $('#import').hidden = true; }
  function updateImport(p) {
    if (!p) return;
    const total = p.total || 0, done = p.done || 0;
    $('#importBar').style.width = total ? Math.min(100, done / total * 100) + '%' : '0%';
    $('#importCount').textContent = t('imp.count', { done, total });
    if (p.phase === 'start') $('#importStatus').textContent = t('imp.preparing');
    else if (p.phase === 'lyrics') $('#importStatus').textContent = t('lyr.title') + '…';
    else if (p.phase === 'done') $('#importStatus').textContent = t('common.done');
    else if (p.name) $('#importStatus').textContent = p.name;
    else $('#importStatus').textContent = t('imp.reading');
  }
  async function folderImportFlow() {
    closeSheet();
    // В APK (Capacitor) используем нативный выбор папки Android (SAF),
    // потому что WebView не поддерживает <input webkitdirectory>.
    if (NT.Native && typeof NT.Native.pickFolder === 'function') {
      try {
        const res = await NT.Native.pickFolder();
        const items = (res && res.files) || [];
        const files = [];
        for (const item of items) {
          const src = item.uri || item.cachePath;
          if (!src) continue;
          const webPath = (window.Capacitor && typeof window.Capacitor.convertFileSrc === 'function')
            ? window.Capacitor.convertFileSrc(src)
            : src;
          const r = await fetch(webPath);
          if (!r.ok) continue;
          const blob = await r.blob();
          files.push(new File([blob], item.name, {
            type: item.type || blob.type || 'audio/mpeg',
            lastModified: Date.now()
          }));
        }
        if (!files.length) {
          NT.toast(t('imp.folderEmptyHint'), '');
          return;
        }
        runImport(files, 'files');
      } catch (e) {
        if (e && /cancel/i.test(String((e && e.message) || e))) return;
        NT.toast(t('toast.fileFail'), 'err');
      }
      return;
    }

    if (!('webkitdirectory' in document.createElement('input'))) {
      NT.toast(t('imp.noSupport'), 'err');
      $('#fFiles').click();
      return;
    }
    const isAndroid = /Android/i.test(navigator.userAgent);
    let warned = false;
    try { warned = !!localStorage.getItem('nt.folderWarn'); } catch (e) {}
    if (isAndroid && !warned) {
      try { localStorage.setItem('nt.folderWarn', '1'); } catch (e) {}
      const pickFiles = await dialog({
        title: t('lib.importFolder'),
        text: t('imp.androidFolderHint'),
        ok: t('lib.importFiles'),
        cancel: t('common.anyway')
      });
      if (pickFiles) { $('#fFiles').click(); return; }
    }
    $('#fFolder').click();
  }

  async function runImport(files, kind) {
    const arr = [...(files || [])];
    if (!arr.length || importBusy) return;
    if (kind === 'lyrics') {
      const n = await NT.Lib.attachLyricsFiles(arr);
      NT.toast(n ? t('imp.lrcDone', { n }) : t('imp.lrcNone'), n ? 'ok' : '');
      render();
      return;
    }
    importBusy = true;
    showImport();
    let res = null;
    try {
      res = await NT.Lib.importFiles(arr, { onProgress: updateImport });
    } catch (e) {
      res = null;
    }
    importBusy = false;
    hideImport();
    if (!res) { NT.toast(t('toast.fileFail'), 'err'); return; }
    if (res.busy) return;
    if (res.cancelled) NT.toast(t('imp.cancelled'));
    else if (res.added) NT.toast(t('imp.done', { n: res.added }), 'ok');
    else if (res.lyrics && !res.total) NT.toast(t('imp.lrcDone', { n: res.lyrics }), 'ok');
    else if (res.skipped && !res.added) NT.toast(t('imp.dupes', { n: res.skipped }));
    else if (!res.total) NT.toast(t('imp.none'), 'err');
    if (res.failed) NT.toast(t('toast.noStorage'), 'err');
    render();
    if (NT.tab === 'settings') refreshStorage();
  }

  /* ---------- музыка со всего устройства ---------- */
  const hasScan = () => !!(NT.Native && typeof NT.Native.scanDevice === 'function');
  function folderAction() {
    return hasScan()
      ? sheetAction('folder-plus', t('scan.title'), t('scan.hint'), 'scanDevice')
      : sheetAction('folder-plus', t('lib.importFolder'), t('lib.importFolderHint'), 'importFolder');
  }
  let scanState = null, deviceCancel = false;
  async function deviceScanFlow() {
    closeSheet();
    if (!hasScan()) { folderImportFlow(); return; }
    NT.toast(t('scan.searching'));
    let res = null;
    try { res = await NT.Native.scanDevice(); }
    catch (e) {
      const m = String((e && e.message) || e);
      NT.toast(/denied/i.test(m) ? t('scan.denied') : t('toast.fileFail'), 'err');
      return;
    }
    const items = (res && res.files) || [];
    if (!items.length) { NT.toast(t('scan.empty'), 'err'); return; }
    const excl = new Set(NT.S.scanExclude || []);
    const map = new Map();
    for (const it of items) {
      const folder = it.folder || '';
      const rel = (folder ? folder + '/' : '') + it.name;
      const sig = rel + '|' + it.size + '|' + ((Number(it.mtime) || 0) * 1000);
      if (NT.Lib.hasSig(sig)) continue;               // уже в библиотеке
      if (!map.has(folder)) map.set(folder, { name: folder, items: [], size: 0, on: !excl.has(folder) });
      const f = map.get(folder);
      f.items.push(it);
      f.size += Number(it.size) || 0;
    }
    const folders = [...map.values()].sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
    if (!folders.length) { NT.toast(t('scan.allKnown')); return; }
    scanState = { folders };
    openSheet(t('scan.pickTitle'), '', { kind: 'scan', full: true });
    renderScanSheet();
  }
  function scanTotals() {
    let n = 0, size = 0;
    for (const f of scanState.folders) if (f.on) { n += f.items.length; size += f.size; }
    return { n, size };
  }
  function renderScanSheet() {
    if (!scanState || !sheetOpen || sheetKind !== 'scan') return;
    const rows = scanState.folders.map((f, i) => `<button class="set-row scan-row" data-act="scanToggle" data-i="${i}">
        <span class="set-ic">${icon('folder')}</span>
        <div class="set-main"><b>${esc(f.name || t('scan.root'))}</b><span>${esc(t('scan.folderInfo', { n: f.items.length, size: NT.bytes(f.size) }))}</span></div>
        <span class="switch${f.on ? ' on' : ''}" aria-hidden="true"></span>
      </button>`).join('');
    $('#sheetBody').innerHTML = `<div class="lyr-note">${esc(t('scan.pickHint'))}</div>
      <div class="scan-tools">
        <button class="btn ghost sm" data-act="scanAll">${esc(t('scan.selectAll'))}</button>
        <button class="btn ghost sm" data-act="scanNone">${esc(t('scan.selectNone'))}</button>
        <button class="btn ghost sm" data-act="importFolderManual">${esc(t('scan.manual'))}</button>
      </div>
      <div class="set-card scan-list">${rows}</div>
      <div class="scan-foot"><span id="scanSummary"></span><button class="btn primary" data-act="scanGo">${esc(t('scan.add'))}</button></div>`;
    updateScanSummary();
  }
  function updateScanSummary() {
    const el = $('#scanSummary');
    if (!el || !scanState) return;
    const tt = scanTotals();
    el.textContent = t('scan.selected', { n: tt.n, size: NT.bytes(tt.size) });
  }
  function scanToggle(i) {
    if (!scanState || !scanState.folders[i]) return;
    const f = scanState.folders[i];
    f.on = !f.on;
    const row = document.querySelector(`.scan-row[data-i="${i}"] .switch`);
    if (row) row.classList.toggle('on', f.on);
    updateScanSummary();
  }
  function scanSetAll(on) {
    if (!scanState) return;
    scanState.folders.forEach(f => { f.on = on; });
    NT.els('.scan-row .switch').forEach(sw => sw.classList.toggle('on', on));
    updateScanSummary();
  }
  async function scanGo() {
    if (!scanState) return;
    const chosen = scanState.folders.filter(f => f.on);
    if (!chosen.length) { NT.toast(t('scan.nothing')); return; }
    // Запоминаем снятые папки: при следующем поиске они не будут отмечены.
    const ex = new Set(NT.S.scanExclude || []);
    for (const f of scanState.folders) { if (f.on) ex.delete(f.name); else ex.add(f.name); }
    NT.S.scanExclude = [...ex];
    NT.saveS();
    const list = chosen.flatMap(f => f.items);
    scanState = null;
    closeSheet();
    await importDeviceItems(list);
  }
  async function importDeviceItems(list) {
    if (importBusy || !list.length) return;
    importBusy = true; deviceCancel = false;
    showImport();
    const total = list.length;
    let done = 0, added = 0, skipped = 0, failed = 0;
    const BATCH = 12;
    const conv = (window.Capacitor && typeof window.Capacitor.convertFileSrc === 'function') ? window.Capacitor.convertFileSrc : x => x;
    updateImport({ phase: 'start', done: 0, total });
    try {
      for (let i = 0; i < list.length && !deviceCancel; i += BATCH) {
        const batch = list.slice(i, i + BATCH);
        const files = [];
        for (const it of batch) {
          if (deviceCancel) break;
          try {
            const r = await fetch(conv(it.uri));
            if (!r.ok) { failed++; continue; }
            const blob = await r.blob();
            const f = new File([blob], it.name, { type: it.type || blob.type || 'audio/mpeg', lastModified: (Number(it.mtime) || 0) * 1000 });
            const rel = (it.folder ? it.folder + '/' : '') + it.name;
            try { Object.defineProperty(f, 'webkitRelativePath', { value: rel }); } catch (e) {}
            files.push(f);
          } catch (e) { failed++; }
        }
        if (files.length && !deviceCancel) {
          const base = done;
          const res = await NT.Lib.importFiles(files, {
            onProgress: p => updateImport({ phase: 'read', done: base + (p.done || 0), total, name: p.name })
          });
          if (res && !res.busy) { added += res.added || 0; skipped += res.skipped || 0; failed += res.failed || 0; }
        }
        done += batch.length;
        updateImport({ phase: 'read', done: Math.min(done, total), total });
      }
    } catch (e) { failed++; }
    importBusy = false;
    hideImport();
    if (deviceCancel) NT.toast(t('imp.cancelled'));
    else if (added) NT.toast(t('imp.done', { n: added }), 'ok');
    else if (skipped) NT.toast(t('imp.dupes', { n: skipped }));
    else NT.toast(t('imp.none'), 'err');
    if (failed && !added) NT.toast(t('toast.noStorage'), 'err');
    render();
    if (NT.tab === 'settings') refreshStorage();
  }

  /* ---------- фото исполнителей: поиск для всех ---------- */
  let photosBusy = false;
  async function findAllPhotos() {
    if (photosBusy) return;
    if (!NT.isOnline()) { NT.toast(t('lyr.offline')); return; }
    const unknown = t('common.unknownArtist');
    const list = NT.Lib.artistList().filter(a => a.name !== unknown && !NT.Lib.artistPhotoURL(a.name));
    if (!list.length) { NT.toast(t('set.findPhotosNone')); return; }
    photosBusy = true;
    let found = 0;
    for (let i = 0; i < list.length; i++) {
      NT.toast(t('set.findPhotosRun', { done: i + 1, total: list.length }));
      try {
        const rec = await NT.Lib.artistInfo(list[i].name, { force: true });
        if (rec && (rec.photo || rec.photoUrl)) found++;
      } catch (e) {}
    }
    photosBusy = false;
    NT.toast(t('set.findPhotosDone', { n: found }), found ? 'ok' : '');
    render();
  }

  /* ---------- установка / обновление ---------- */
  async function installFlow() {
    if (standalone()) { NT.toast(t('set.installed')); return; }
    if (NT.installPrompt) {
      const ev = NT.installPrompt;
      try { ev.prompt(); await ev.userChoice; } catch (e) {}
      NT.installPrompt = null;
      if (NT.UI && NT.UI.render) render();
      return;
    }
    await dialog({
      title: t('set.install'),
      text: isIOS() ? t('set.iosHint') : t('set.installHint'),
      ok: t('common.done'), cancel: false
    });
  }
  async function checkUpdateFlow() {
    if (NT.updateReady) { if (NT.applyUpdate) NT.applyUpdate(); return; }
    if (NT.checkUpdate) {
      NT.toast(t('set.updating'));
      try {
        const r = await NT.checkUpdate();
        if (r === 'available' || NT.updateReady) { render(); return; }
      } catch (e) {}
    }
    NT.toast(t('set.updated'));
  }
  function applyUpdateFlow() {
    if (NT.applyUpdate) NT.applyUpdate();
    else NT.toast(t('set.updated'));
  }

  /* ---------- настройки ---------- */
  async function refreshStorage() {
    const token = ++storageToken;
    const el = $('#storageText');
    if (!el) return;
    el.textContent = t('set.storageCalc');
    let s = null;
    try { s = await NT.Lib.storage(); } catch (e) {}
    if (token !== storageToken) return;
    const el2 = $('#storageText'), bar = $('#storageBar'), stored = $('#storedText');
    if (!el2) return;
    const used = s && s.est && s.est.usage ? s.est.usage : (s ? s.used : 0);
    const quota = s && s.est && s.est.quota ? s.est.quota : 0;
    el2.textContent = quota ? t('set.storageDesc', { used: NT.bytes(used), quota: NT.bytes(quota) }) : NT.bytes(used);
    if (bar) bar.style.width = Math.min(100, quota ? used / quota * 100 : used / (1024 * 1024 * 1024) * 100) + '%';
    if (stored) stored.textContent = t('set.storedTracks', { n: NT.trackCount(s ? s.tracks : NT.tracks.length) });
  }
  function setTheme(v) {
    NT.S.theme = v; NT.saveS(); NT.applyTheme(); render();
    NT.toast(t('set.themeChanged'));
  }
  function setAccent(v) {
    NT.applyAccent(v); NT.saveS(); render();
  }
  function toggleSetting(key) {
    NT.S[key] = !NT.S[key];
    NT.saveS();
    if (key === 'smart' && NT.Q) NT.Q.setSmart(NT.S.smart !== false);
    render();
  }
  function loadArtist(name, force) {
    const key = NT.Lib.artistKey(name);
    if (artistLoading.has(key)) return;
    if (!NT.isOnline()) { NT.toast(t('lyr.offline')); return; }
    artistLoading.add(key);
    if (NT.route && NT.route.name === 'artist' && NT.Lib.artistKey(NT.route.id) === key) render();
    NT.Lib.artistInfo(name, { force: !!force }).then(rec => {
      artistLoading.delete(key);
      if (!rec || !(rec.desc || rec.photo || rec.photoUrl)) { lastArtistAuto = ''; if (force) NT.toast(t('toast.artistFail'), 'err'); }
      if (NT.route && NT.route.name === 'artist' && NT.Lib.artistKey(NT.route.id) === key) render();
    }).catch(() => {
      artistLoading.delete(key);
      lastArtistAuto = '';
      if (force) NT.toast(t('toast.artistFail'), 'err');
      if (NT.route && NT.route.name === 'artist') render();
    });
  }

  /* ---------- навигация ---------- */
  function openArtist(name) {
    if (!name) return;
    if (sheetOpen) closeSheet();
    if (searchOpen) closeSearch();
    NT.tab = 'artists';
    NT.route = { name: 'artist', id: name };
    lastArtistAuto = '';
    render(); scrollTop();
  }
  function openPlaylist(id) {
    if (sheetOpen) closeSheet();
    if (searchOpen) closeSearch();
    NT.tab = 'playlists';
    NT.route = { name: 'playlist', id };
    render(); scrollTop();
  }
  function openAlbum(album, artist) {
    if (sheetOpen) closeSheet();
    if (searchOpen) closeSearch();
    NT.tab = 'library';
    NT.route = { name: 'album', album: album || '', artist: artist || '' };
    render(); scrollTop();
  }
  function goBack() {
    if (sheetOpen) closeSheet();
    if (searchOpen) closeSearch();
    NT.route = null;
    lastArtistAuto = '';
    render(); scrollTop();
  }
  function goTab(tab) {
    if (sheetOpen) closeSheet();
    if (searchOpen) closeSearch();
    NT.tab = tab;
    NT.route = null;
    listLimit = 80;
    render(); scrollTop();
  }

  /* ---------- клики ---------- */
  function onClick(e) {
    if (Date.now() - longFiredAt < 600 && e.target.closest('[data-track]')) return;
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const id = el.dataset.id || (el.closest('[data-track]') && el.closest('[data-track]').dataset.track);
    const vq = viewQueue();
    switch (act) {
      case 'play': {
        e.preventDefault();
        if (!id) return;
        NT.haptic(6);
        NT.Player.playTrack(id, { queue: queueForContext(el.dataset.ctx || vq.ctx), ctx: el.dataset.ctx || vq.ctx });
        break;
      }
      case 'playOne':
        closeSheet();
        if (id) NT.Player.playTrack(id, { queue: viewQueue().ids, ctx: viewQueue().ctx });
        break;
      case 'playAll': {
        if (!vq.ids.length) { NT.toast(t('toast.noTracks')); return; }
        NT.Q.setShuffle(false);
        NT.Player.playList(vq.ids, vq.ids[0], vq.ctx, false);
        break;
      }
      case 'playShuffle': {
        if (!vq.ids.length) { NT.toast(t('toast.noTracks')); return; }
        NT.Player.playList(vq.ids, null, vq.ctx, true);
        break;
      }
      case 'showMore': listLimit += 120; render(); break;
      case 'setSort':
        NT.S.sort = el.dataset.v; NT.saveS(); NT.Lib.applySort(); listLimit = 80; render(); break;
      case 'sortMenu': {
        const rows = SORTS.map(([v, key]) => sheetAction(NT.S.sort === v ? 'check' : 'sort', t(key), '', 'setSort', `data-v="${v}"`)).join('');
        openSheet(t('lib.sort'), rows, { kind: 'sort' });
        break;
      }
      case 'openArtist': openArtist(el.dataset.name); break;
      case 'openPlaylist': openPlaylist(el.dataset.id); break;
      case 'openAlbum': openAlbum(el.dataset.album, el.dataset.aartist); break;
      case 'back': goBack(); break;
      case 'openSettings':
        if (sheetOpen) closeSheet();
        NT.tab = 'settings'; NT.route = null; render(); scrollTop(); break;
      case 'openSearch': closeSheet(); openSearch(); break;
      case 'importMenu': openImportMenu(); break;
      case 'importFolder': hasScan() ? deviceScanFlow() : folderImportFlow(); break;
      case 'importFolderManual': folderImportFlow(); break;
      case 'scanDevice': deviceScanFlow(); break;
      case 'scanToggle': scanToggle(Number(el.dataset.i)); break;
      case 'scanAll': scanSetAll(true); break;
      case 'scanNone': scanSetAll(false); break;
      case 'scanGo': scanGo(); break;
      case 'findPhotos': findAllPhotos(); break;
      case 'importFiles': closeSheet(); $('#fFiles').click(); break;
      case 'importLyrics': closeSheet(); lyricsFileMode = null; $('#fLrc').click(); break;
      case 'trackMenu': openTrackMenu(id, el.dataset.pl || null); break;
      case 'playNext':
        if (id) { NT.Player.pinNext(id); NT.toast(t('trm.playingNext'), 'ok'); }
        closeSheet(); break;
      case 'queueLast':
        if (id) { NT.Player.pinLast(id); NT.toast(t('trm.queued'), 'ok'); }
        closeSheet(); break;
      case 'openAddPlaylist': if (id) openAddPlaylist(id); break;
      case 'addToPlaylist': {
        if (!id) return;
        const r = NT.Lib.addToPlaylist(el.dataset.pl, id);
        if (r === 'added') NT.toast(t('pl.added', { name: (NT.Lib.playlistById(el.dataset.pl) || {}).name || '' }), 'ok');
        else if (r === 'already') NT.toast(t('pl.already'));
        closeSheet();
        break;
      }
      case 'newPlaylistForTrack': newPlaylistFlow(sheetTrackId || id); break;
      case 'newPlaylist': newPlaylistFlow(); break;
      case 'removeFromPlaylist': {
        const pl = el.dataset.pl || sheetPlaylistId;
        if (id && pl) { NT.Lib.removeFromPlaylist(pl, id); NT.toast(t('pl.removed')); }
        closeSheet(); render(); break;
      }
      case 'playlistMenu': openPlaylistMenu(el.dataset.id); break;
      case 'renamePlaylist': renamePlaylistFlow(el.dataset.id); break;
      case 'deletePlaylist': deletePlaylistFlow(el.dataset.id); break;
      case 'addTracksToPlaylist': {
        const pl = sheetPlaylistId || (NT.route && NT.route.name === 'playlist' ? NT.route.id : '');
        if (pl) openPlaylistPicker(pl);
        break;
      }
      case 'togglePlaylistTrack': {
        const pl = el.dataset.pl || sheetPlaylistId;
        if (!pl || !id) break;
        const p = NT.Lib.playlistById(pl);
        if (!p) break;
        if (p.ids.includes(id)) NT.Lib.removeFromPlaylist(pl, id);
        else NT.Lib.addToPlaylist(pl, id);
        NT.haptic(6);
        renderPlaylistPicker();
        break;
      }
      case 'deleteTrack': deleteTrackFlow(id); break;
      case 'changeCover':
        if (id) { pendingPhoto = { type: 'cover', id }; closeSheet(); $('#fPhoto').click(); }
        break;
      case 'openLyrics': closeSheet(); if (id) openLyrics(id); break;
      case 'openArtistFromTrack': {
        const tr = NT.Lib.get(id);
        if (!tr) return;
        const name = NT.artistsOf(tr.artist)[0] || '';
        closeSheet();
        if (name) openArtist(name);
        else NT.toast(t('common.unknownArtist'));
        break;
      }
      case 'loadArtist':
        if (sheetOpen) closeSheet();
        loadArtist(el.dataset.name, true);
        break;
      case 'artistPhoto':
        if (sheetOpen) closeSheet();
        pendingPhoto = { type: 'artist', name: el.dataset.name };
        $('#fPhoto').click();
        break;
      case 'artistMenu': {
        const name = el.dataset.name;
        openSheet(name, [
          sheetAction('image', t('art.changePhoto'), '', 'artistPhoto', `data-name="${esc(name)}"`),
          sheetAction('artists', t('art.allTracks'), '', 'openArtist', `data-name="${esc(name)}"`),
          sheetAction('globe', t('art.loadAbout'), '', 'loadArtist', `data-name="${esc(name)}"`)
        ].join(''), { kind: 'artistmenu' });
        break;
      }
      case 'bioMore': {
        const bio = el.closest('.bio');
        if (!bio) return;
        const open = bio.classList.toggle('open');
        el.textContent = open ? t('common.collapse') : t('common.readMore');
        break;
      }
      case 'openQueue': openQueue(); break;
      case 'queueJump': {
        closeSheet();
        if (id) { NT.Player.queueJump(id); openPlayer(); }
        break;
      }
      case 'queueRemove': if (id) { NT.Player.dequeue(id); renderQueue(); } break;
      case 'queueShuffle': if (NT.Q) { NT.Q.reshuffleUpcoming(); renderQueue(); } break;
      case 'queueClear': {
        if (NT.Q) {
          const curId = NT.Q.current();
          NT.Q.setPool(curId ? [curId] : []);
          renderQueue();
          NT.toast(t('q.cleared'));
        }
        break;
      }
      case 'togglePlay': NT.Player.toggle(); break;
      case 'openPlayer': closeSheet(); openPlayer(); break;
      case 'lyricsSearch': lyricsSearchFlow(); break;
      case 'lyricsLoad':
        lyricsFileMode = lyricsState.id;
        $('#fLrc').click();
        break;
      case 'lyricsPaste': lyricsPasteFlow(); break;
      case 'lyricsLine': {
        if (!el.dataset.t) return;
        const time = parseFloat(el.dataset.t);
        if (!NT.cur || NT.cur.id !== lyricsState.id) {
          NT.Player.playTrack(lyricsState.id, { queue: viewQueue().ids, ctx: viewQueue().ctx, seek: time });
        } else NT.Player.seek(time);
        break;
      }
      case 'setLang': NT.setLang(el.dataset.v); break;
      case 'setTheme': setTheme(el.dataset.v); break;
      case 'setAccent': setAccent(el.dataset.v); break;
      case 'toggleSetting': toggleSetting(el.dataset.key); break;
      case 'install': closeSheet(); installFlow(); break;
      case 'checkUpdate': checkUpdateFlow(); break;
      case 'applyUpdate': applyUpdateFlow(); break;
      case 'clearLibrary': clearLibraryFlow(); break;
      default: break;
    }
  }

  /* ---------- инициализация событий ---------- */
  function wire() {
    document.addEventListener('click', onClick);

    $('#btnSearch').addEventListener('click', openSearch);
    $('#btnMenu').addEventListener('click', openMenu);
    NT.els('.tabbar button').forEach(b => b.addEventListener('click', () => goTab(b.dataset.tab)));

    $('#miniArt').addEventListener('click', openPlayer);
    $('#miniText').addEventListener('click', openPlayer);
    $('#miniPlay').addEventListener('click', () => NT.Player.toggle());
    $('#miniNext').addEventListener('click', () => NT.Player.next(true));

    $('#playerClose').addEventListener('click', closePlayer);
    $('#playerQueue').addEventListener('click', openQueue);
    $('#playerQueueBtn').addEventListener('click', openQueue);
    $('#playerMore').addEventListener('click', () => { if (NT.cur) openTrackMenu(NT.cur.id); });
    $('#playerArtist').addEventListener('click', () => {
      if (!NT.cur) return;
      const name = NT.artistsOf(NT.cur.artist)[0] || '';
      if (name) { closePlayer(); openArtist(name); }
      else NT.toast(t('common.unknownArtist'));
    });
    $('#playerLyrics').addEventListener('click', () => { if (NT.cur) openLyrics(NT.cur.id); });
    // касание в плеере возвращает скрытый интерфейс; через 3 секунды покоя он снова гаснет
    const pl = $('#player');
    pl.addEventListener('touchstart', e => { touchOnCard = !!(e.target && e.target.closest && e.target.closest('#playerCard')); wakePlayerUI(); }, { passive: true, capture: true });
    pl.addEventListener('touchmove', () => { wakePlayerUI(); }, { passive: true, capture: true });
    pl.addEventListener('touchend', touchEnded, { passive: true, capture: true });
    pl.addEventListener('touchcancel', touchEnded, { passive: true, capture: true });
    pl.addEventListener('mousemove', () => { wakePlayerUI(); scheduleIdle(); });
    pl.addEventListener('scroll', () => { wakePlayerUI(); scheduleIdle(); }, { passive: true, capture: true });
    $('#playerLyricsBtn').addEventListener('click', () => { if (NT.cur) openLyrics(NT.cur.id); else NT.toast(t('lyr.noTrack')); });
    $('#playerInfoBtn').addEventListener('click', () => {
      if (!NT.cur) { NT.toast(t('lyr.noTrack')); return; }
      const name = NT.artistsOf(NT.cur.artist)[0] || '';
      if (name) { closePlayer(); openArtist(name); }
      else NT.toast(t('common.unknownArtist'));
    });
    $('#playerShuffle').addEventListener('click', () => {
      NT.Player.setShuffle(!NT.Q.state.shuffle);
      updatePlayerButtons();
    });
    $('#playerPrev').addEventListener('click', () => NT.Player.prev());
    $('#playerPlay').addEventListener('click', () => NT.Player.toggle());
    $('#playerNext').addEventListener('click', () => NT.Player.next(true));
    $('#playerRepeat').addEventListener('click', () => { NT.Player.cycleRepeat(); updatePlayerButtons(); });

    const seek = $('#playerSeek');
    seek.addEventListener('pointerdown', () => { seeking = true; });
    seek.addEventListener('input', () => {
      seeking = true;
      const d = NT.Player.duration() || (NT.cur ? NT.cur.dur : 0) || 0;
      const pos = d ? (Number(seek.value) / 1000) * d : 0;
      seek.style.setProperty('--p', (Number(seek.value) / 10) + '%');
      $('#playerCur').textContent = NT.fmt(pos);
    });
    seek.addEventListener('change', () => {
      const d = NT.Player.duration() || (NT.cur ? NT.cur.dur : 0) || 0;
      NT.Player.seek(d ? (Number(seek.value) / 1000) * d : 0);
      seeking = false;
    });
    seek.addEventListener('pointerup', () => { setTimeout(() => { seeking = false; }, 250); });

    $('#searchBack').addEventListener('click', closeSearch);
    $('#searchClear').addEventListener('click', () => {
      const i = $('#searchInput');
      if (i) { i.value = ''; searchQ = ''; renderSearch(); i.focus(); }
    });
    const si = $('#searchInput');
    si.addEventListener('input', NT.debounce(() => { searchQ = si.value; renderSearch(); }, 110));

    $('#sheetClose').addEventListener('click', closeSheet);
    $('#scrim').addEventListener('click', closeSheet);
    $('#importCancel').addEventListener('click', () => { deviceCancel = true; NT.Lib.cancelImport(); $('#importStatus').textContent = t('imp.cancelled'); });
    $('#modal').addEventListener('click', e => { if (e.target === $('#modal')) closeDialog(false); });
    $('#dialog').addEventListener('submit', submitDialog);
    $('#dialog').addEventListener('click', e => {
      const b = e.target.closest('[data-dlg]');
      if (!b) return;
      if (b.dataset.dlg === 'cancel') closeDialog(false);
      else { e.preventDefault(); $('#dialog').requestSubmit(); }
    });

    $('#fFolder').addEventListener('change', e => {
      const f = e.target.files ? [...e.target.files] : [];
      e.target.value = '';
      runImport(f, 'folder');
    });
    $('#fFiles').addEventListener('change', e => {
      const f = e.target.files ? [...e.target.files] : [];
      e.target.value = '';
      runImport(f, 'files');
    });
    $('#fLrc').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      if (lyricsFileMode) {
        const id = lyricsFileMode; lyricsFileMode = null;
        const ok = await NT.Lib.loadLyricsFile(NT.Lib.get(id), f);
        if (ok) {
          NT.toast(t('lyr.saved'), 'ok');
          if (sheetOpen && sheetKind === 'lyrics' && lyricsState.id === id) {
            lyricsState.rec = NT.lyricCache.get(id);
            lyricsState.parsed = NothCore.parseLyrics(lyricsState.rec.text);
            lyricsState.active = -1;
            renderLyricsSheet();
          }
          updatePlayerLyric();
        } else NT.toast(t('toast.fileFail'), 'err');
      } else {
        const n = await NT.Lib.attachLyricsFiles([f]);
        NT.toast(n ? t('imp.lrcDone', { n }) : t('imp.lrcNone'), n ? 'ok' : '');
      }
    });
    $('#fPhoto').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f || !pendingPhoto) return;
      const p = pendingPhoto; pendingPhoto = null;
      if (p.type === 'artist') {
        const ok = await NT.Lib.saveArtistPhoto(p.name, f);
        if (ok) { NT.toast(t('trm.coverUpdated'), 'ok'); render(); }
        else NT.toast(t('toast.coverFail'), 'err');
      } else if (p.type === 'cover') {
        const tr = NT.Lib.get(p.id);
        if (tr) {
          const ok = await NT.Lib.saveCover(tr, f);
          if (ok) {
            NT.toast(t('trm.coverUpdated'), 'ok');
            if (NT.NativeArtCacheClear) NT.NativeArtCacheClear();
            if (NT.NativeSync) NT.NativeSync();
            render();
            if (NT.cur && NT.cur.id === tr.id) updatePlayerTrack();
          }
          else NT.toast(t('toast.coverFail'), 'err');
        }
      }
    });

    // долгое нажатие на трек
    const view = $('#view');
    view.addEventListener('pointerdown', e => {
      const row = e.target.closest('[data-track]');
      if (!row || e.target.closest('button') || e.target.closest('input')) return;
      longStart = { x: e.clientX, y: e.clientY };
      clearTimeout(longTimer);
      longTimer = setTimeout(() => {
        longFiredAt = Date.now();
        longStart = null;
        NT.haptic(15);
        openTrackMenu(row.dataset.track);
      }, 480);
    });
    view.addEventListener('pointermove', e => {
      if (!longStart) return;
      if (Math.abs(e.clientX - longStart.x) > 12 || Math.abs(e.clientY - longStart.y) > 12) {
        clearTimeout(longTimer);
        longStart = null;
      }
    });
    const endLong = () => { clearTimeout(longTimer); longStart = null; };
    view.addEventListener('pointerup', endLong);
    view.addEventListener('pointercancel', endLong);
    view.addEventListener('pointerleave', endLong);
    view.addEventListener('contextmenu', e => { if (e.target.closest('[data-track]')) e.preventDefault(); });

    // догрузка при прокрутке
    $('#main').addEventListener('scroll', NT.debounce(() => {
      if (NT.tab === 'library' && !NT.route && listLimit < NT.tracks.length) {
        const m = $('#main');
        if (m.scrollTop + m.clientHeight > m.scrollHeight - 500) {
          listLimit += 120;
          render();
        }
      }
    }, 160));

    // свайпы в плеере
    const art = $('#playerArt');
    let touch = null;
    art.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) return;
      touch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    art.addEventListener('touchend', e => {
      if (!touch) return;
      const t0 = e.changedTouches[0];
      const dx = t0.clientX - touch.x, dy = t0.clientY - touch.y;
      touch = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx > 0) NT.Player.prev(); else NT.Player.next(true);
      } else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.4) closePlayer();
    }, { passive: true });
    const ptop = $('.player-top');
    let touch2 = null;
    ptop.addEventListener('touchstart', e => {
      if (e.touches.length === 1) touch2 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    ptop.addEventListener('touchend', e => {
      if (!touch2) return;
      const t0 = e.changedTouches[0];
      const dy = t0.clientY - touch2.y, dx = t0.clientX - touch2.x;
      touch2 = null;
      if (dy > 70 && Math.abs(dy) > Math.abs(dx)) closePlayer();
    }, { passive: true });

    // перетаскивание шторки
    const sheet = $('#sheet');
    let sd = null;
    sheet.addEventListener('touchstart', e => {
      if (e.target.closest('.sheet-body')) return;
      if (e.touches.length !== 1) return;
      sd = { y: e.touches[0].clientY };
    }, { passive: true });
    sheet.addEventListener('touchmove', e => {
      if (!sd) return;
      const dy = Math.max(0, e.touches[0].clientY - sd.y);
      if (dy > 0 && window.innerWidth < 760) sheet.style.transform = `translateY(${dy}px)`;
    }, { passive: true });
    sheet.addEventListener('touchend', e => {
      if (!sd) return;
      const dy = Math.max(0, (e.changedTouches[0].clientY - sd.y));
      sd = null;
      if (dy > 100) closeSheet();
      else sheet.style.transform = '';
    }, { passive: true });

    // прокрутка текста пользователем
    $('#sheetBody').addEventListener('scroll', () => {
      if (sheetKind === 'lyrics' && !programScroll) lyricsState.userScroll = Date.now();
    }, { passive: true });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') handleBack();
    });

    // события приложения
    NT.on('library', () => {
      render();
      if (searchOpen) renderSearch();
      if (NT.tab === 'settings') refreshStorage();
    });
    NT.on('playlists', () => {
      if (NT.tab === 'playlists' || (NT.route && NT.route.name === 'playlist')) render();
    });
    NT.on('artist', e => {
      const d = e.detail || {};
      if (NT.route && NT.route.name === 'artist' && NT.Lib.artistKey(NT.route.id) === d.key) render();
      if (NT.tab === 'artists' && !NT.route) render();
    });
    NT.on('cover', e => {
      render();
      if (NT.cur && e.detail && NT.cur.id === e.detail.id) updatePlayerTrack();
    });
    NT.on('lyrics', e => {
      if (sheetOpen && sheetKind === 'lyrics' && lyricsState.id === (e.detail && e.detail.id) && !lyricsState.loading) {
        lyricsState.rec = NT.lyricCache.get(lyricsState.id) || null;
        lyricsState.parsed = lyricsState.rec ? NothCore.parseLyrics(lyricsState.rec.text) : null;
        lyricsState.active = -1;
        renderLyricsSheet();
      }
      updatePlayerLyric();
    });
    NT.on('duration', e => {
      const d = e.detail;
      if (!d) return;
      const el = document.querySelector(`[data-dur="${d.id}"]`);
      if (el) el.textContent = NT.fmt(d.dur);
    });
    NT.on('queue', () => {
      if (sheetOpen && sheetKind === 'queue') renderQueue();
      const ctx = $('#playerCtx');
      if (ctx) ctx.textContent = contextLabel();
      updatePlayerButtons();
    });
    NT.on('track', e => {
      updatePlayerTrack();
      updatePlayerButtons();
      updateTime({ position: 0, duration: (e.detail && e.detail.track) ? (e.detail.track.dur || 0) : 0 });
      updateMini();
      const tr = e.detail && e.detail.track;
      if (sheetOpen && sheetKind === 'lyrics' && tr && lyricsState.id !== tr.id) openLyrics(tr.id);
    });
    NT.on('state', () => {
      updatePlayerButtons();
      updateMini();
      updateLyricsActive();
    });
    NT.on('time', e => updateTime(e.detail));
    NT.on('ended', () => {
      updatePlayerButtons();
      updateMini();
      NT.toast(t('player.endOfQueue'));
    });
    NT.on('lang', () => {
      NT.applyStaticLang();
      render();
      updatePlayerAll();
      updateTabbar();
      if (sheetOpen) closeSheet();
      NT.toast(t('set.langChanged'));
    });
    NT.on('update', () => {
      render();
      NT.toast(t('set.updateFound'));
    });
    window.addEventListener('online', () => { NT.toast(t('toast.online'), 'ok'); render(); });
    window.addEventListener('offline', () => { NT.toast(t('toast.offline'), 'err'); render(); });
  }

  function init() {
    wire();
    NT.applyStaticLang();
    render();
    updatePlayerAll();
    updateTabbar();
  }

  return {
    init, render, updatePlayerAll, updatePlayerTrack, updatePlayerButtons, updateTime,
    updateMini, updateTabbar, openPlayer, closePlayer, openSearch, closeSearch,
    openTrackMenu, openLyrics, openQueue, openArtist, openPlaylist, openAlbum,
    dialog, closeDialog, openMenu, handleBack
  };
})();
