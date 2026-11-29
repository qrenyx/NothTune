'use strict';
/*
  NothTune Mobile — онлайн-источники.
  Фото и описания исполнителей ищутся так же, как в десктопной версии:
  • Deezer — фото (только точное совпадение имени исполнителя);
  • TheAudioDB — описание на языке интерфейса и запасное фото;
  • Wikipedia — запасное описание (и фото, если страница про музыканта).
  В APK запросы идут через нативный слой Android (без CORS), в браузере — напрямую.
  • LRCLIB — синхронизированные и обычные тексты (CORS разрешён).
  Всё работает напрямую из браузера, без прокси.
*/
NT.API = (function () {
  function timeout(ms) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms || 9000);
    return { signal: c.signal, clear: () => clearTimeout(t) };
  }
  async function fetchJSON(url, ms) {
    const tm = timeout(ms);
    try {
      const r = await fetch(url, { signal: tm.signal, headers: { 'Accept': 'application/json' } });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
    finally { tm.clear(); }
  }
  async function fetchBlob(url, ms) {
    const tm = timeout(ms);
    try {
      const r = await fetch(url, { signal: tm.signal, mode: 'cors' });
      if (!r.ok) return null;
      const type = r.headers.get('content-type') || '';
      if (!/^image\//i.test(type)) return null;
      return await r.blob();
    } catch (e) { return null; }
    finally { tm.clear(); }
  }

  const normName = x => String(x || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
  const nativeNet = () => (NT.Native && typeof NT.Native.httpFetch === 'function') ? NT.Native : null;
  function b64ToBlob(b64, type) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return new Blob([out], { type: type || 'image/jpeg' });
  }
  async function getJson(url, ms) {
    const n = nativeNet();
    if (n) {
      try {
        const r = await n.httpFetch({ url, timeout: ms || 9000 });
        if (r && r.ok && r.data) return JSON.parse(r.data);
      } catch (e) {}
      return null;
    }
    return fetchJSON(url, ms);
  }
  async function getImage(url) {
    const n = nativeNet();
    if (n) {
      try {
        const r = await n.httpFetch({ url, binary: true, timeout: 12000 });
        const type = String((r && r.contentType) || '').split(';')[0].trim();
        if (r && r.ok && r.data && (!type || /^image\//i.test(type))) return b64ToBlob(r.data, type || 'image/jpeg');
      } catch (e) {}
      return null;
    }
    return fetchBlob(url, 12000);
  }

  /* ---------- Wikipedia ---------- */
  const MUSIC_RE = /(band|group|singer|musician|rapper|composer|songwriter|producer|dj|duo|trio|рок|поп|музык|групп|певец|певиц|исполнител|композитор|гурт|музыкант|спявак|спявачк|выканаўца|кампазітар)/i;
  function pickPage(pages) {
    if (!Array.isArray(pages) || !pages.length) return null;
    return pages.find(p => MUSIC_RE.test((p.description || '') + ' ' + (p.excerpt || ''))) || pages[0];
  }
  async function wikiSummary(name, lang) {
    const base = `https://${lang}.wikipedia.org`;
    let j = await fetchJSON(base + '/api/rest_v1/page/summary/' + encodeURIComponent(name) + '?redirect=true');
    if (j && j.type !== 'disambiguation' && (j.extract || j.description)) return j;
    const s = await fetchJSON(base + '/w/rest.php/v1/search/page?q=' + encodeURIComponent(name) + '&limit=5');
    const page = s && pickPage(s.pages);
    if (!page) return null;
    j = await fetchJSON(base + '/api/rest_v1/page/summary/' + encodeURIComponent(page.title) + '?redirect=true');
    if (j && j.type !== 'disambiguation') return j;
    return null;
  }

  async function wikipedia(name, langs) {
    for (const lang of langs) {
      const j = await wikiSummary(name, lang);
      if (!j) continue;
      let desc = (j.extract || '').trim();
      if (!desc && j.description) desc = j.description;
      if (!desc) continue;
      let photoUrl = '';
      const thumb = j.thumbnail && j.thumbnail.source;
      const orig = j.originalimage && j.originalimage.source;
      photoUrl = thumb || orig || '';
      if (/\.svg($|\?)/i.test(photoUrl)) photoUrl = '';
      let photo = null;
      if (photoUrl) photo = await fetchBlob(photoUrl);
      const musicLike = MUSIC_RE.test((j.description || '') + ' ' + (j.extract || '')) || normName(j.title) === normName(name);
      return {
        desc,
        descLang: lang,
        musicLike,
        photo,
        photoUrl: photo ? '' : photoUrl,
        title: j.title || name,
        link: j.content_urls && j.content_urls.desktop && j.content_urls.desktop.page || '',
        source: 'Wikipedia',
        subtitle: j.description || ''
      };
    }
    return null;
  }

  /* ---------- Deezer ---------- */
  function jsonp(url, ms) {
    return new Promise(resolve => {
      const cb = 'ntJsonp_' + Math.random().toString(36).slice(2);
      const script = document.createElement('script');
      let done = false;
      const fin = v => {
        if (done) return;
        done = true;
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(v);
      };
      window[cb] = data => fin(data);
      script.onerror = () => fin(null);
      script.src = url + (url.includes('?') ? '&' : '?') + 'output=jsonp&callback=' + cb;
      document.head.appendChild(script);
      setTimeout(() => fin(null), ms || 9000);
    });
  }
  async function deezer(name) {
    const url = 'https://api.deezer.com/search/artist?q=' + encodeURIComponent(name) + '&limit=8';
    let j = await getJson(url);
    if (!j && !nativeNet()) j = await jsonp(url);   // в браузере у Deezer API нет CORS
    const list = j && j.data;
    if (!Array.isArray(list)) return null;
    // Только точное совпадение имени, иначе легко получить фото другого исполнителя.
    const hit = list.find(a => normName(a.name) === normName(name));
    const photoUrl = hit && (hit.picture_xl || hit.picture_big || hit.picture_medium);
    if (!photoUrl || photoUrl.includes('/artist//')) return null;
    const photo = await getImage(photoUrl);
    return { photo, photoUrl: photo ? '' : photoUrl, title: hit.name, link: hit.link || '' };
  }

  /* ---------- TheAudioDB ---------- */
  async function audiodb(name, lang) {
    const j = await getJson('https://www.theaudiodb.com/api/v1/json/2/search.php?s=' + encodeURIComponent(name));
    const a = j && j.artists && j.artists[0];
    if (!a || normName(a.strArtist) !== normName(name)) return null;
    const L = String(lang === 'be' ? 'en' : lang || 'en').toUpperCase();
    let bio = a['strBiography' + L] || '', bioLang = L.toLowerCase();
    if (!bio && a.strBiographyEN) { bio = a.strBiographyEN; bioLang = 'en'; }
    let photo = null;
    if (a.strArtistThumb) photo = await getImage(a.strArtistThumb);
    return { bio: String(bio || '').trim(), bioLang, photo, link: a.strWebsite ? 'https://' + String(a.strWebsite).replace(/^https?:\/\//i, '') : '' };
  }

  /* ---------- публичное API ---------- */
  async function artist(name, lang) {
    name = String(name || '').trim();
    if (!name) return null;
    const order = lang === 'be' ? ['be', 'ru', 'en'] : lang === 'en' ? ['en', 'ru'] : ['ru', 'en'];
    const [dz, adb] = await Promise.all([
      deezer(name).catch(() => null),
      audiodb(name, lang).catch(() => null)
    ]);
    let photo = null, photoUrl = '', source = '', link = '', title = name, subtitle = '';
    let desc = '', descLang = lang, descSource = '';
    if (dz) { photo = dz.photo; photoUrl = dz.photoUrl; link = dz.link; title = dz.title || name; source = 'Deezer'; }
    if (adb) {
      if (adb.bio) { desc = adb.bio; descLang = adb.bioLang; descSource = 'TheAudioDB'; }
      if (!photo && !photoUrl && adb.photo) { photo = adb.photo; source = 'TheAudioDB'; }
      if (!link && adb.link) link = adb.link;
    }
    // Wikipedia: описание на языке интерфейса, если у TheAudioDB его нет; фото — только если ещё нет и страница про музыканта.
    const needDesc = !desc || (lang !== 'en' && descLang !== lang);
    if (needDesc || (!photo && !photoUrl)) {
      let wiki = null;
      try { wiki = await wikipedia(name, order); } catch (e) {}
      if (wiki && wiki.musicLike) {
        if (needDesc && wiki.desc) { desc = wiki.desc; descLang = wiki.descLang; descSource = 'Wikipedia'; subtitle = wiki.subtitle || ''; link = wiki.link || link; }
        if (!photo && !photoUrl && (wiki.photo || wiki.photoUrl)) { photo = wiki.photo; photoUrl = wiki.photoUrl; source = 'Wikipedia'; }
      }
    }
    if (!desc && !photo && !photoUrl) return null;
    return {
      desc, descLang, photo: photo || null, photoUrl: photoUrl || '',
      title, link, subtitle,
      source: descSource || source
    };
  }

  /* ---------- LRCLIB ---------- */
  function pickLyrics(j) {
    if (!j) return null;
    if (Array.isArray(j)) {
      const hit = j.find(x => x && x.syncedLyrics) || j.find(x => x && x.plainLyrics);
      return hit || null;
    }
    return (j.syncedLyrics || j.plainLyrics) ? j : null;
  }
  async function lyrics(track) {
    if (!track) return null;
    const title = track.title || '';
    const artist = NT.artistsOf(track.artist)[0] || track.artist || '';
    if (!title) return null;
    const p = new URLSearchParams({ track_name: title });
    if (artist) p.set('artist_name', artist);
    if (track.album) p.set('album_name', track.album);
    if (track.dur > 5) p.set('duration', String(Math.round(track.dur)));
    let hit = pickLyrics(await fetchJSON('https://lrclib.net/api/get?' + p.toString(), 10000));
    if (!hit) {
      const q = new URLSearchParams({ track_name: title });
      if (artist) q.set('artist_name', artist);
      hit = pickLyrics(await fetchJSON('https://lrclib.net/api/search?' + q.toString(), 10000));
    }
    if (!hit) return null;
    return {
      text: hit.syncedLyrics || hit.plainLyrics || '',
      synced: !!hit.syncedLyrics,
      source: 'lrclib',
      lrclibId: hit.id || null,
      instrumental: !!hit.instrumental
    };
  }

  return { artist, lyrics, fetchBlob, fetchJSON };
})();
