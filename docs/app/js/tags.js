'use strict';
/*
  NothTune Mobile — чтение метаданных без внешних библиотек.
  MP3 (ID3v2.2/2.3/2.4 + ID3v1), FLAC, M4A/MP4, Ogg Vorbis/Opus, WAV.
  Плюс: генерация обложки, сжатие пользовательских картинок, доминирующий цвет.
*/
NT.Tags = (function () {
  const u32 = (b, p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
  const l32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
  const ss = (b, p) => (b[p] << 21) | (b[p + 1] << 14) | (b[p + 2] << 7) | b[p + 3];
  const s4 = (b, p, n) => String.fromCharCode(...b.subarray(p, p + n));
  const has = (b, p, n) => p >= 0 && p + n <= b.length;

  function dec(b, enc) {
    try {
      if (!b || !b.length) return '';
      if (enc === 1) {
        if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b.subarray(2));
        return new TextDecoder('utf-16le').decode(b[0] === 0xFF && b[1] === 0xFE ? b.subarray(2) : b);
      }
      if (enc === 2) return new TextDecoder('utf-16be').decode(b);
      if (enc === 3) return new TextDecoder('utf-8').decode(b);
      let hi = false;
      for (const x of b) if (x > 127) { hi = true; break; }
      return new TextDecoder(hi ? 'windows-1251' : 'latin1').decode(b);
    } catch (e) { return ''; }
  }
  function txt(d) {
    if (!d || !d.length) return '';
    return dec(d.subarray(1), d[0]).split('\0')[0].trim();
  }
  function blobOf(d, mime) {
    if (!d || d.length < 64) return null;
    let type = mime || '';
    if (!type) {
      if (d[0] === 0xFF && d[1] === 0xD8) type = 'image/jpeg';
      else if (d[0] === 0x89 && d[1] === 0x50) type = 'image/png';
      else if (d[0] === 0x47 && d[1] === 0x49) type = 'image/gif';
      else if (d[0] === 0x52 && d[1] === 0x49 && d[8] === 0x57) type = 'image/webp';
      else return null;
    }
    try { return new Blob([d.slice()], { type }); } catch (e) { return null; }
  }

  /* ---------- ID3 ---------- */
  function apic(d, v2) {
    if (!d || d.length < 4) return null;
    const enc = d[0];
    let p = 1;
    if (v2) { p += 3; }
    else { while (p < d.length && d[p] !== 0) p++; p++; }
    p++; // тип картинки
    if (enc === 1 || enc === 2) {
      while (p < d.length - 1 && !(d[p] === 0 && d[p + 1] === 0)) p += 2;
      p += 2;
    } else {
      while (p < d.length && d[p] !== 0) p++;
      p++;
    }
    return blobOf(d.subarray(p));
  }
  function uslt(d) {
    if (!d || d.length < 4) return '';
    const enc = d[0];
    let p = 4;
    if (enc === 1 || enc === 2) {
      while (p < d.length - 1 && !(d[p] === 0 && d[p + 1] === 0)) p += 2;
      p += 2;
    } else {
      while (p < d.length && d[p] !== 0) p++;
      p++;
    }
    return dec(d.subarray(p), enc).replace(/\0+$/g, '').trim();
  }
  function id3v2(b) {
    const v = b[3], r = {};
    if (v < 2 || v > 4) return r;
    let p = 10;
    if (b[5] & 0x40) p += v === 4 ? ss(b, 10) : u32(b, 10) + 4;
    const hd = v === 2 ? 6 : 10;
    const M = {
      TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist',
      TALB: 'album', TAL: 'album', TPE2: 'albumArtist', TP2: 'albumArtist',
      TRCK: 'no', TRK: 'no', TYER: 'year', TYE: 'year', TDRC: 'year',
      TCON: 'genre', TCO: 'genre'
    };
    let guard = 0;
    while (p + hd <= b.length && guard++ < 4096) {
      const id = v === 2 ? s4(b, p, 3) : s4(b, p, 4);
      if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
      const sz = v === 2
        ? ((b[p + 3] << 16) | (b[p + 4] << 8) | b[p + 5])
        : (v === 4 ? ss(b, p + 4) : u32(b, p + 4));
      if (!sz || sz < 0 || p + hd + sz > b.length) break;
      const d = b.subarray(p + hd, p + hd + sz);
      if (M[id]) {
        const val = txt(d);
        if (val) r[M[id]] = M[id] === 'no' ? (parseInt(val, 10) || 0) : val;
      } else if (id === 'APIC' || id === 'PIC') {
        if (!r.cover) r.cover = apic(d, v === 2);
      } else if (id === 'USLT' || id === 'ULT') {
        const t = uslt(d);
        if (t) r.lyrics = t;
      }
      p += hd + sz;
    }
    if (r.year) r.year = String(r.year).match(/\d{4}/) ? +String(r.year).match(/\d{4}/)[0] : 0;
    if (r.no) r.no = parseInt(r.no, 10) || 0;
    return r;
  }
  function id3v1(b) {
    const r = {};
    if (b.length < 128) return r;
    const d = b.subarray(b.length - 128);
    if (s4(d, 0, 3) !== 'TAG') return r;
    const str = (a, z) => {
      let s = '';
      for (let i = a; i < z; i++) if (d[i]) s += String.fromCharCode(d[i]);
      try { return new TextDecoder('windows-1251').decode(Uint8Array.from(s, c => c.charCodeAt(0))).trim(); } catch (e) { return s.trim(); }
    };
    r.title = str(3, 33);
    r.artist = str(33, 63);
    r.album = str(63, 93);
    r.year = parseInt(str(93, 97), 10) || 0;
    const cm = d[125] === 0 ? ' ' : '';
    const tr = str(126, 128);
    if (tr) r.no = parseInt(tr, 10) || 0;
    return r;
  }

  /* ---------- FLAC ---------- */
  function flacPicture(b, p, end) {
    if (p + 32 > end) return null;
    const type = u32(b, p); p += 4;
    const ml = u32(b, p); p += 4;
    if (p + ml > end) return null;
    const mime = s4(b, p, ml).replace(/\0/g, ''); p += ml;
    const dl = u32(b, p); p += 4;
    if (p + dl > end) return null;
    p += dl;
    p += 16; // width, height, depth, colors
    if (p + 4 > end) return null;
    const len = u32(b, p); p += 4;
    if (p + len > end) return null;
    return { type, blob: blobOf(b.subarray(p, p + len), mime || null) };
  }
  function vorbisComments(b, p, end) {
    const r = {};
    if (p + 8 > end) return r;
    const vl = l32(b, p); p += 4;
    if (p + vl > end) return r;
    p += vl;
    if (p + 4 > end) return r;
    const n = l32(b, p); p += 4;
    if (n > 10000) return r;
    let cover = null;
    for (let i = 0; i < n && p + 4 <= end; i++) {
      const l = l32(b, p); p += 4;
      if (p + l > end || l > 4e6) break;
      const s = new TextDecoder('utf-8').decode(b.subarray(p, p + l)); p += l;
      const k = s.indexOf('=');
      if (k <= 0) continue;
      const key = s.slice(0, k).toUpperCase(), val = s.slice(k + 1);
      if (key === 'TITLE') r.title = r.title || val;
      else if (key === 'ARTIST') r.artist = r.artist ? r.artist + ' / ' + val : val;
      else if (key === 'ALBUM') r.album = r.album || val;
      else if (key === 'ALBUMARTIST') r.albumArtist = r.albumArtist || val;
      else if (key === 'TRACKNUMBER') r.no = parseInt(val, 10) || r.no || 0;
      else if (key === 'DATE' || key === 'YEAR') r.year = r.year || (parseInt(val, 10) || 0);
      else if (key === 'GENRE') r.genre = r.genre || val;
      else if (key === 'LYRICS' || key === 'UNSYNCEDLYRICS') r.lyrics = r.lyrics || val;
      else if (key === 'METADATA_BLOCK_PICTURE' && !cover) {
        try {
          const bin = Uint8Array.from(atob(val), c => c.charCodeAt(0));
          const pic = flacPicture(bin, 0, bin.length);
          if (pic && pic.blob) cover = pic.blob;
        } catch (e) {}
      }
    }
    if (cover) r.cover = cover;
    return r;
  }
  function flac(b) {
    const r = {};
    let p = 4, guard = 0;
    let best = null;
    while (p + 4 <= b.length && guard++ < 512) {
      const h = b[p], type = h & 0x7F;
      const len = (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
      p += 4;
      if (p + len > b.length) break;
      if (type === 4) {
        Object.assign(r, vorbisComments(b, p, p + len));
      } else if (type === 6) {
        const pic = flacPicture(b, p, p + len);
        if (pic && pic.blob) {
          if (pic.type === 3) best = pic.blob;
          else if (!best) best = pic.blob;
        }
      }
      p += len;
      if (h & 0x80) break;
    }
    if (best) r.cover = best;
    return r;
  }

  /* ---------- MP4 / M4A ---------- */
  function atomAt(b, p, end) {
    if (p + 8 > end) return null;
    let size = u32(b, p), hdr = 8;
    const type = s4(b, p + 4, 4);
    if (size === 1) {
      if (p + 16 > end) return null;
      size = Number((BigInt(u32(b, p + 8)) << 32n) | BigInt(u32(b, p + 12)));
      hdr = 16;
    } else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) return null;
    return { type, start: p, body: p + hdr, end: p + size, size };
  }
  function findAtom(b, start, end, type, skip) {
    let p = start + (skip || 0);
    let guard = 0;
    while (p + 8 <= end && guard++ < 4096) {
      const a = atomAt(b, p, end);
      if (!a) break;
      if (a.type === type) return a;
      p = a.end;
    }
    return null;
  }
  function mp4Data(b, item) {
    let p = item.body, end = item.end;
    while (p + 8 <= end) {
      const a = atomAt(b, p, end);
      if (!a) break;
      if (a.type === 'data') {
        if (a.body + 8 > a.end) return null;
        const flag = u32(b, a.body) & 0xFFFFFF;
        return { flag, data: b.subarray(a.body + 8, a.end) };
      }
      p = a.end;
    }
    return null;
  }
  function mp4(b) {
    const r = {};
    const moov = findAtom(b, 0, b.length, 'moov');
    if (!moov) return r;
    let udta = findAtom(b, moov.body, moov.end, 'udta');
    let meta = udta ? findAtom(b, udta.body, udta.end, 'meta') : findAtom(b, moov.body, moov.end, 'meta');
    if (!meta) return r;
    const ilst = findAtom(b, meta.body, meta.end, 'ilst', 4);
    if (!ilst) return r;
    const MAP = {
      '\u00A9nam': 'title', '\u00A9ART': 'artist', '\u00A9alb': 'album',
      'aART': 'albumArtist', '\u00A9day': 'year', '\u00A9gen': 'genre',
      '\u00A9lyr': 'lyrics'
    };
    let p = ilst.body, guard = 0;
    while (p + 8 <= ilst.end && guard++ < 512) {
      const item = atomAt(b, p, ilst.end);
      if (!item) break;
      const d = mp4Data(b, item);
      if (d && d.data.length) {
        if (item.type === 'covr') {
          if (!r.cover) r.cover = blobOf(d.data, d.flag === 14 ? 'image/png' : d.flag === 13 ? 'image/jpeg' : null);
        } else if (item.type === 'trkn') {
          if (d.data.length >= 4) r.no = (d.data[2] << 8) | d.data[3];
        } else if (MAP[item.type]) {
          let val = '';
          try { val = new TextDecoder('utf-8').decode(d.data).replace(/\0+$/g, '').trim(); } catch (e) {}
          if (val) r[MAP[item.type]] = val;
        }
      }
      p = item.end;
    }
    if (r.year) r.year = +(String(r.year).match(/\d{4}/) || [0])[0];
    if (r.no) r.no = parseInt(r.no, 10) || 0;
    return r;
  }

  /* ---------- Ogg ---------- */
  function ogg(b) {
    let p = -1;
    const opus = 'OpusTags', vorbis = '\x03vorbis';
    for (let i = 0; i + 8 <= b.length; i++) {
      if (s4(b, i, 8) === opus) { p = i + 8; break; }
      if (s4(b, i, 7) === vorbis) { p = i + 7; break; }
    }
    if (p < 0) return {};
    return vorbisComments(b, p, b.length);
  }

  /* ---------- WAV ---------- */
  function wav(b) {
    const r = {};
    let p = 12, guard = 0;
    const text = (a, len) => {
      try { return new TextDecoder('utf-8').decode(b.subarray(a, a + len)).replace(/\0+$/g, '').trim(); } catch (e) { return ''; }
    };
    while (p + 8 <= b.length && guard++ < 256) {
      const id = s4(b, p, 4), len = l32(b, p + 4);
      if (p + 8 + len > b.length) break;
      if (id === 'LIST' && s4(b, p + 8, 4) === 'INFO') {
        let q = p + 12, g2 = 0;
        while (q + 8 <= p + 8 + len && g2++ < 128) {
          const sid = s4(b, q, 4), sl = l32(b, q + 4);
          if (q + 8 + sl > p + 8 + len) break;
          const val = text(q + 8, sl);
          if (sid === 'INAM') r.title = val;
          else if (sid === 'IART') r.artist = val;
          else if (sid === 'IPRD') r.album = val;
          else if (sid === 'ICRD') r.year = parseInt(val, 10) || 0;
          else if (sid === 'ITRK') r.no = parseInt(val, 10) || 0;
          else if (sid === 'IGNR') r.genre = val;
          q += 8 + sl + (sl & 1);
        }
      } else if (id === 'id3 ' || id === 'ID3 ') {
        try { Object.assign(r, id3v2(b.subarray(p + 8, p + 8 + len))); } catch (e) {}
      }
      p += 8 + len + (len & 1);
    }
    return r;
  }

  /* ---------- определение формата ---------- */
  async function read(file) {
    const out = {};
    try {
      const head = new Uint8Array(await file.slice(0, Math.min(file.size, 16)).arrayBuffer());
      const sig = s4(head, 0, 4);
      if (s4(head, 0, 3) === 'ID3') {
        const size = Math.min(ss(head, 6) + 10, file.size, 24 * 1024 * 1024);
        const b = new Uint8Array(await file.slice(0, Math.max(size, 10)).arrayBuffer());
        Object.assign(out, id3v2(b));
      } else if (sig === 'fLaC') {
        const b = new Uint8Array(await file.slice(0, Math.min(file.size, 16 * 1024 * 1024)).arrayBuffer());
        Object.assign(out, flac(b));
      } else if (sig === 'OggS') {
        const b = new Uint8Array(await file.slice(0, Math.min(file.size, 512 * 1024)).arrayBuffer());
        Object.assign(out, ogg(b));
      } else if (sig === 'RIFF') {
        const b = new Uint8Array(await file.slice(0, Math.min(file.size, 512 * 1024)).arrayBuffer());
        Object.assign(out, wav(b));
      } else if (s4(head, 4, 4) === 'ftyp') {
        let b = new Uint8Array(await file.slice(0, Math.min(file.size, 8 * 1024 * 1024)).arrayBuffer());
        let tags = mp4(b);
        if (!tags.title && !tags.artist && !tags.cover && file.size > b.length) {
          const tailLen = Math.min(file.size, 8 * 1024 * 1024);
          const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
          const i = findBytes(tail, 'moov');
          if (i >= 4) {
            const start = i - 4;
            const view = tail.subarray(start);
            tags = mp4(view);
          }
        }
        Object.assign(out, tags);
      }
      if (!out.title && !out.artist && !out.album && !out.cover && file.size > 128) {
        const tail = new Uint8Array(await file.slice(file.size - 128).arrayBuffer());
        Object.assign(out, id3v1(tail));
      }
    } catch (e) {}
    for (const k of ['title', 'artist', 'album', 'albumArtist', 'genre', 'lyrics']) {
      if (out[k]) out[k] = String(out[k]).replace(/\0/g, '').trim();
    }
    if (!out.no) out.no = 0;
    if (!out.year) out.year = 0;
    return out;
  }
  function findBytes(b, str) {
    const pat = [...str].map(c => c.charCodeAt(0));
    outer: for (let i = 0; i + pat.length <= b.length; i++) {
      for (let j = 0; j < pat.length; j++) if (b[i + j] !== pat[j]) continue outer;
      return i;
    }
    return -1;
  }

  /* ---------- имя файла ---------- */
  function fromName(name) {
    let n = String(name || '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d+[\s.\-]+(?=\D)/, '').trim();
    const k = n.indexOf(' - ');
    return k > 0 ? { artist: n.slice(0, k).trim(), title: n.slice(k + 3).trim() } : { artist: '', title: n || 'Без названия' };
  }

  /* ---------- длительность ---------- */
  function duration(file) {
    return new Promise(resolve => {
      let url = '', done = false;
      const fin = v => {
        if (done) return;
        done = true;
        try { if (url) URL.revokeObjectURL(url); } catch (e) {}
        resolve(isFinite(v) && v > 0 ? v : 0);
      };
      try { url = URL.createObjectURL(file); } catch (e) { return fin(0); }
      const a = new Audio();
      a.preload = 'metadata';
      a.onloadedmetadata = () => fin(a.duration);
      a.onerror = () => fin(0);
      setTimeout(() => fin(0), 9000);
      a.src = url;
    });
  }

  /* ---------- генерация обложки ---------- */
  function genCover(name) {
    try {
      const W = 320, N = 16, P = W / (N + 2);
      const c = document.createElement('canvas');
      c.width = c.height = W;
      const g = c.getContext('2d');
      const h = NT.hash(String(name || '♪'));
      let hv = 0;
      for (const ch of String(name || '♪')) hv = (hv * 31 + ch.charCodeAt(0)) >>> 0;
      const inv = (hv & 1) === 1;
      const corner = (hv >>> 1) & 3;
      const letter = NT.initial(name);
      const mask = document.createElement('canvas');
      mask.width = mask.height = N;
      const mx = mask.getContext('2d');
      mx.fillStyle = '#000';
      mx.font = 'bold 15px Arial,Helvetica,sans-serif';
      mx.textAlign = 'center';
      mx.textBaseline = 'middle';
      mx.fillText(letter, N / 2, N / 2 + 1);
      const data = mx.getImageData(0, 0, N, N).data;
      const bg = inv ? '#ecece7' : '#08080a';
      const on = inv ? '#0a0a0c' : '#f5f5f2';
      const off = inv ? '#c9c9c2' : '#242428';
      g.fillStyle = bg;
      g.fillRect(0, 0, W, W);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const lit = data[(j * N + i) * 4 + 3] > 110;
          g.fillStyle = lit ? on : off;
          g.beginPath();
          g.arc((i + 1) * P + P / 2, (j + 1) * P + P / 2, lit ? P * 0.4 : P * 0.1, 0, 6.3);
          g.fill();
        }
      }
      const cx = corner & 1 ? N + 1 : 0, cy = corner & 2 ? N + 1 : 0;
      g.fillStyle = '#d71921';
      g.beginPath();
      g.arc(cx * P + P / 2, cy * P + P / 2, P * 0.34, 0, 6.3);
      g.fill();
      return c.toDataURL('image/png');
    } catch (e) {
      return '';
    }
  }

  /* ---------- пользовательские картинки ---------- */
  async function shrinkImage(file, max) {
    max = max || 900;
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, 0, 0, w, h);
      try { bmp.close && bmp.close(); } catch (e) {}
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.84));
      return blob || file;
    } catch (e) { return file; }
  }

  /* ---------- доминирующий цвет ---------- */
  async function dominant(blob) {
    try {
      const bmp = await createImageBitmap(blob);
      const N = 28;
      const c = document.createElement('canvas');
      c.width = c.height = N;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0, N, N);
      try { bmp.close && bmp.close(); } catch (e) {}
      const d = g.getImageData(0, 0, N, N).data;
      let wr = 0, wg = 0, wb = 0, wsum = 0;
      let ar = 0, ag = 0, ab = 0, an = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 100) continue;
        const r = d[i], gg = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
        const sat = mx ? (mx - mn) / mx : 0;
        const lum = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255;
        const score = (0.18 + sat) * (1 - Math.abs(lum - 0.48) * 1.15);
        if (score > 0) { wr += r * score; wg += gg * score; wb += b * score; wsum += score; }
        ar += r; ag += gg; ab += b; an++;
      }
      let r, gg, b;
      if (wsum > 0.01) { r = wr / wsum; gg = wg / wsum; b = wb / wsum; }
      else if (an) { r = ar / an; gg = ag / an; b = ab / an; }
      else return '#d71921';
      const lum = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255;
      if (lum < 0.16) { const k = 0.16 / Math.max(lum, 0.02); r = Math.min(255, r * k + 12); gg = Math.min(255, gg * k + 12); b = Math.min(255, b * k + 12); }
      const hex = v => Math.round(NT.clamp(v, 0, 255)).toString(16).padStart(2, '0');
      return '#' + hex(r) + hex(gg) + hex(b);
    } catch (e) { return '#d71921'; }
  }

  return { read, fromName, duration, genCover, shrinkImage, dominant };
})();
