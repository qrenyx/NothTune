'use strict';
/*
  NothTune Mobile — service worker.
  Кэширует оболочку приложения и отдаёт обложки из IndexedDB по адресу /__cover/<id>
  (это нужно Media Session на экране блокировки).
  При изменении списка файлов или логики поднимите VERSION.
*/
const VERSION = '1.1.3';
const SHELL_CACHE = 'nt-shell-' + VERSION;
const COVER_MARK = '/__cover/';

const SHELL = [
  './index.html',
  './styles.css',
  './core.js',
  './manifest.webmanifest',
  './js/state.js',
  './js/db.js',
  './js/tags.js',
  './js/api.js',
  './js/library.js',
  './js/player.js',
  './js/ui.js',
  './js/main.js',
  './js/native.js',
  './fonts/fonts.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));

    // Шрифты перечислены внутри fonts.css — забираем их оттуда.
    try {
      const url = new URL('./fonts/fonts.css', self.location.href).href;
      const res = await fetch(url, { cache: 'reload' });
      if (res.ok) {
        const css = await res.text();
        const found = new Set();
        const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
        let m;
        while ((m = re.exec(css)) !== null) {
          const raw = m[2];
          if (!raw || raw.startsWith('data:')) continue;
          try { found.add(new URL(raw, url).href); } catch (e) {}
        }
        await Promise.all([...found].map(u => cache.add(u).catch(() => {})));
      }
    } catch (e) {}
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(k => k.startsWith('nt-shell-') && k !== SHELL_CACHE)
      .map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (req.headers.has('range')) return;

  if (url.pathname.includes(COVER_MARK)) {
    event.respondWith(coverResponse(url));
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith(navigationResponse(req));
    return;
  }
  event.respondWith(assetResponse(req, event));
});

async function navigationResponse(req) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) cache.put('./index.html', fresh.clone()).catch(() => {});
    return fresh;
  } catch (e) {
    const hit = await cache.match('./index.html');
    if (hit) return hit;
    return new Response('NothTune offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function assetResponse(req, event) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const network = fetch(req).then(res => {
    if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  }).catch(() => null);

  if (hit) {
    event.waitUntil(network.catch(() => {}));
    return hit;
  }
  const fresh = await network;
  if (fresh) return fresh;
  return new Response('', { status: 504, statusText: 'Offline' });
}

/* ---------- обложки для Media Session ---------- */
async function coverResponse(url) {
  const idx = url.pathname.lastIndexOf(COVER_MARK);
  const raw = idx >= 0 ? url.pathname.slice(idx + COVER_MARK.length).split('/')[0] : '';
  let id = '';
  try { id = decodeURIComponent(raw); } catch (e) { id = raw; }

  const art = await getCover(id);
  if (!art) {
    return new Response('Not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
  return new Response(art, {
    headers: {
      'Content-Type': art.type || 'image/jpeg',
      'Content-Length': String(art.size || 0),
      'Cache-Control': 'public, max-age=86400'
    }
  });
}

function getCover(id) {
  return new Promise(resolve => {
    if (!id || !('indexedDB' in self)) return resolve(null);
    let req;
    try { req = indexedDB.open('nothTune', 1); } catch (e) { return resolve(null); }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('lyrics')) db.createObjectStore('lyrics', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('artists')) db.createObjectStore('artists', { keyPath: 'key' });
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      let tx;
      try { tx = db.transaction('tracks', 'readonly'); } catch (e) { db.close(); return resolve(null); }
      const get = tx.objectStore('tracks').get(id);
      get.onsuccess = () => {
        const rec = get.result;
        db.close();
        resolve(rec && rec.art ? rec.art : null);
      };
      get.onerror = () => { db.close(); resolve(null); };
    };
  });
}
