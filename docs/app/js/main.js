'use strict';
/*
  NothTune Mobile — запуск приложения.
  Порядок: настройки → IndexedDB/библиотека → интерфейс → плеер.
  Здесь же регистрация service worker, установка PWA и обновления.
*/
(function () {
  const t = NT.t;
  NT.isNative = !!(window.Capacitor && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform());
  // В APK service worker не нужен: ассеты уже лежат внутри приложения,
  // а старый кэш после обновления APK может показать устаревший интерфейс.
  NT.swSupported = 'serviceWorker' in navigator && location.protocol !== 'file:' && !NT.isNative;
  NT.offlineReady = false;
  NT._reloading = false;

  if (NT.isNative && 'serviceWorker' in navigator) {
    try {
      navigator.serviceWorker.getRegistrations()
        .then(regs => Promise.all(regs.map(r => r.unregister())))
        .catch(() => {});
      if (window.caches) caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k)))).catch(() => {});
    } catch (e) {}
  }

  function markUpdate() {
    if (NT.updateReady) return;
    NT.updateReady = true;
    NT.emit('update');
  }

  function standalone() {
    try {
      return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    } catch (e) { return false; }
  }

  /* ---------- service worker ---------- */
  function setupSW() {
    if (!NT.swSupported) return;
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(reg => {
      window.__ntSWReg = reg;
      const controlled = !!navigator.serviceWorker.controller;
      if (controlled && reg.waiting) markUpdate();

      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) markUpdate();
        });
      });

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (NT._reloading) {
          NT._reloading = false;
          location.reload();
          return;
        }
        NT.offlineReady = true;
        if (NT.UI) NT.UI.render();
      });

      navigator.serviceWorker.ready.then(r => {
        if (!r || !r.active) return;
        NT.offlineReady = true;
        if (NT.UI && NT.tab === 'settings') NT.UI.render();
      }).catch(() => {});

      if (controlled && reg.waiting) markUpdate();
    }).catch(err => {
      console.warn('SW registration failed', err);
    });
  }

  NT.checkUpdate = async function () {
    const reg = window.__ntSWReg;
    if (!reg) return 'unsupported';
    try { await reg.update(); } catch (e) {}
    const controlled = !!navigator.serviceWorker.controller;
    if (NT.updateReady || (controlled && (reg.waiting || reg.installing))) {
      if (reg.waiting) markUpdate();
      return 'available';
    }
    return 'none';
  };

  NT.applyUpdate = function () {
    const reg = window.__ntSWReg;
    const reload = () => {
      NT._reloading = true;
      location.reload();
    };
    if (!reg) return reload();

    const activate = worker => {
      NT._reloading = true;
      try { worker.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
      setTimeout(() => { if (NT._reloading) location.reload(); }, 1600);
    };

    if (reg.waiting) return activate(reg.waiting);
    if (reg.installing) {
      const nw = reg.installing;
      if (nw.state === 'installed') {
        if (reg.waiting) activate(reg.waiting);
        else reload();
        return;
      }
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && reg.waiting) activate(reg.waiting);
      });
      setTimeout(() => { if (NT._reloading) location.reload(); }, 2600);
      return;
    }
    reload();
  };

  /* ---------- установка ---------- */
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    NT.installPrompt = e;
    if (NT.UI && NT.ready) NT.UI.render();
    if (!standalone() && !NT._installToastShown) {
      NT._installToastShown = true;
      setTimeout(() => { if (NT.installPrompt && !standalone()) NT.toast(t('toast.install')); }, 4200);
    }
  });

  window.addEventListener('appinstalled', () => {
    NT.installPrompt = null;
    NT.toast(t('set.installed'), 'ok');
    if (NT.UI && NT.ready) NT.UI.render();
  });

  /* ---------- запуск ---------- */
  async function boot() {
    NT.applyTheme();

    try {
      await NT.Lib.init();
    } catch (err) {
      console.error('Library init failed', err);
      NT.tracks = [];
      NT.byId.clear();
      NT.ready = true;
    }

    if (!NT.DB.available) {
      setTimeout(() => NT.toast(t('toast.noStorage'), 'err'), 1400);
    }

    NT.UI.init();

    try {
      const tab = new URLSearchParams(location.search).get('tab');
      if (['library', 'artists', 'playlists', 'settings'].includes(tab)) {
        NT.tab = tab;
        NT.route = null;
        NT.UI.render();
      }
    } catch (e) {}

    NT.Player.init();

    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch (e) {}

    if (NT.swSupported) setupSW();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  window.addEventListener('beforeunload', e => {
    if (NT.Lib && NT.Lib.isImporting && NT.Lib.isImporting()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
})();
