'use strict';
/*
  NothTune Mobile — обёртка над IndexedDB.
  В базе лежат сами аудиофайлы (File), обложки (Blob), тексты, кэш исполнителей,
  плейлисты и состояние очереди. Если IndexedDB недоступна, приложение продолжает
  работать в памяти до перезагрузки.
*/
NT.DB = (function () {
  const NAME = 'nothTune';
  const VER = 1;
  let db = null;
  let available = false;

  function open() {
    return new Promise(resolve => {
      if (!('indexedDB' in window)) return resolve(false);
      let req;
      try { req = indexedDB.open(NAME, VER); } catch (e) { return resolve(false); }
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('tracks')) d.createObjectStore('tracks', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'key' });
        if (!d.objectStoreNames.contains('lyrics')) d.createObjectStore('lyrics', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('artists')) d.createObjectStore('artists', { keyPath: 'key' });
      };
      req.onsuccess = () => { db = req.result; available = true; resolve(true); };
      req.onerror = () => { db = null; available = false; resolve(false); };
      req.onblocked = () => resolve(false);
    });
  }

  function run(store, mode, fn) {
    return new Promise(resolve => {
      if (!db) return resolve(null);
      let t;
      try { t = db.transaction(store, mode); } catch (e) { return resolve(null); }
      const os = t.objectStore(store);
      let out = null;
      try { out = fn(os); } catch (e) { return resolve(null); }
      t.oncomplete = () => resolve(out && out.__req ? out.__req.result : (out === undefined ? true : out));
      t.onerror = () => resolve(null);
      t.onabort = () => resolve(null);
    });
  }
  function wrap(request) { return { __req: request }; }

  const api = {
    get available() { return available; },
    get name() { return NAME; },
    get version() { return VER; },
    open,

    allTracks() {
      return new Promise(resolve => {
        if (!db) return resolve([]);
        try {
          const r = db.transaction('tracks').objectStore('tracks').getAll();
          r.onsuccess = () => resolve(r.result || []);
          r.onerror = () => resolve([]);
        } catch (e) { resolve([]); }
      });
    },
    putTrack(rec) {
      return run('tracks', 'readwrite', os => { os.put(rec); return true; });
    },
    putTracks(list) {
      return run('tracks', 'readwrite', os => { for (const r of list) os.put(r); return true; });
    },
    deleteTrack(id) {
      return run('tracks', 'readwrite', os => { os.delete(id); return true; });
    },

    getKV(key) {
      return new Promise(resolve => {
        if (!db) return resolve(null);
        try {
          const r = db.transaction('kv').objectStore('kv').get(key);
          r.onsuccess = () => resolve(r.result ? r.result.value : null);
          r.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    },
    putKV(key, value) {
      return run('kv', 'readwrite', os => { os.put({ key, value }); return true; });
    },
    deleteKV(key) {
      return run('kv', 'readwrite', os => { os.delete(key); return true; });
    },

    getLyric(id) {
      return new Promise(resolve => {
        if (!db) return resolve(null);
        try {
          const r = db.transaction('lyrics').objectStore('lyrics').get(id);
          r.onsuccess = () => resolve(r.result || null);
          r.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    },
    putLyric(rec) {
      return run('lyrics', 'readwrite', os => { os.put(rec); return true; });
    },
    deleteLyric(id) {
      return run('lyrics', 'readwrite', os => { os.delete(id); return true; });
    },

    getArtist(key) {
      return new Promise(resolve => {
        if (!db) return resolve(null);
        try {
          const r = db.transaction('artists').objectStore('artists').get(key);
          r.onsuccess = () => resolve(r.result || null);
          r.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    },
    putArtist(rec) {
      return run('artists', 'readwrite', os => { os.put(rec); return true; });
    },
    deleteArtist(key) {
      return run('artists', 'readwrite', os => { os.delete(key); return true; });
    },
    allArtists() {
      return new Promise(resolve => {
        if (!db) return resolve([]);
        try {
          const r = db.transaction('artists').objectStore('artists').getAll();
          r.onsuccess = () => resolve(r.result || []);
          r.onerror = () => resolve([]);
        } catch (e) { resolve([]); }
      });
    },

    async wipe() {
      if (!db) return false;
      for (const store of ['tracks', 'lyrics', 'artists', 'kv']) {
        await run(store, 'readwrite', os => { os.clear(); return true; });
      }
      return true;
    },

    async estimate() {
      try {
        if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
      } catch (e) {}
      return null;
    },
    async persist() {
      try {
        if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
      } catch (e) {}
      return false;
    }
  };
  return api;
})();
