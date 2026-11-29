'use strict';
/*
  NothTune Mobile — мост к нативной оболочке Android (Capacitor).
  В обычном браузере этот файл ничего не делает.
  В APK обновляет системную медиа-сессию и принимает команды
  с экрана блокировки / из шторки уведомлений.
*/
(function () {
  const cap = window.Capacitor;
  const plugin = cap && cap.Plugins && cap.Plugins.NothTuneMedia;
  if (!plugin) return;

  NT.Native = plugin;
  const artCache = new Map();
  const artPending = new Set();
  let last = { id: null, playing: null, pos: 0 };
  let artSentFor = null;
  let timer = 0;

  function dataUrl(t) {
    if (!t) return Promise.resolve('');
    if (artCache.has(t.id)) return Promise.resolve(artCache.get(t.id));
    if (artPending.has(t.id)) return Promise.resolve('');
    artPending.add(t.id);
    return fetch(NT.Lib.coverURL(t))
      .then(r => r.blob())
      .then(blob => NT.Tags.shrinkImage(blob, 512))        // для уведомления хватает 512 px
      .then(blob => new Promise(resolve => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => resolve('');
        fr.readAsDataURL(blob);
      }))
      .then(url => {
        artPending.delete(t.id);
        if (url) { artCache.set(t.id, url); if (artCache.size > 6) artCache.delete(artCache.keys().next().value); }
        return url;
      })
      .catch(() => { artPending.delete(t.id); return ''; });
  }

  async function update(force) {
    const t = NT.cur || null;
    const playing = !!(t && NT.Player.isPlaying());
    const pos = t ? NT.Player.position() : 0;
    if (!force && last.id === (t && t.id) && last.playing === playing && Math.abs(pos - last.pos) < 1.5) return;
    last = { id: t && t.id, playing, pos };

    if (!t) {
      artSentFor = null;
      try { await plugin.clear(); } catch (e) {}
      return;
    }

    // Обложку отправляем в Android только при смене трека: раньше она уходила через мост при каждом обновлении.
    const sendArt = artSentFor !== t.id;
    const art = sendArt ? await dataUrl(t) : '';
    if (!NT.cur || NT.cur.id !== t.id) return;
    const dur = Number(t.dur) || Number(NT.Player.audio.duration) || 0;
    try {
      await plugin.update({
        title: t.title || '',
        artist: NT.artistName(t),
        album: t.album || '',
        playing,
        position: pos,
        duration: dur,
        artwork: art
      });
      if (sendArt && art) artSentFor = t.id;
    } catch (e) {}
  }

  function bind() {
    const events = {
      remotePlay: () => NT.Player.play(),
      remotePause: () => NT.Player.pause(),
      remoteNext: () => NT.Player.next(true),
      remotePrevious: () => NT.Player.prev(),
      remoteSeek: d => {
        const pos = d && Number(d.position);
        if (Number.isFinite(pos)) NT.Player.seek(pos);
      },
      remoteStop: () => { NT.Player.pause(); NT.Player.seek(0); }
    };
    for (const [name, fn] of Object.entries(events)) {
      try { plugin.addListener(name, fn); } catch (e) {}
    }

    NT.on('track', () => update(true));
    NT.on('state', () => update());
    NT.on('queue', () => update());
    NT.on('lyrics', () => update());
    timer = setInterval(() => { if (NT.Player.isPlaying()) update(); }, 5000);
    setTimeout(() => update(true), 700);
  }

  bind();

  NT.NativeSync = () => update(true);
  NT.NativeArtCacheClear = () => artCache.clear();
  NT.NativeStop = () => { clearInterval(timer); };
})();
