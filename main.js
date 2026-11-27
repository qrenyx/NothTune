const { app, BrowserWindow, ipcMain, Menu, shell, dialog, protocol, safeStorage } = require('electron');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

// Сохраняем прежнее место данных (библиотека, настройки, токен Spotify), чтобы после переименования ничего не потерялось
app.setPath('userData', path.join(app.getPath('appData'), 'aura-player'));

// Свой протокол для воспроизведения файлов из выбранной папки (с поддержкой перемотки и CORS для эквалайзера)
protocol.registerSchemesAsPrivileged([
  { scheme: 'aura-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
  { scheme: 'aura-font', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true } }
]);

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService');

if (!app.requestSingleInstanceLock()) app.quit();

const AUDIO = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|weba)$/i;
const MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.flac': 'audio/flac',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/ogg', '.weba': 'audio/webm' };
const roots = new Set();
const addRoot = (p) => { if (typeof p === 'string' && p) roots.add(path.resolve(p)); };
const allowed = (p) => {
  if (typeof p !== 'string') return false;
  const r = path.resolve(p);
  if (!AUDIO.test(r)) return false;
  for (const x of roots) if (r === x || r.startsWith(x + path.sep)) return true;
  return false;
};

function createWindow() {
  const win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 760, minHeight: 560,
    frame: false, backgroundColor: '#3a6fd8', title: 'NothTune',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

ipcMain.on('win', (e, action, val) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  if (action === 'min') win.minimize();
  else if (action === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (action === 'close') win.close();
  else if (action === 'fs') win.setFullScreen(!!val);
});

ipcMain.handle('pick-folder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { title: 'Папка с музыкой', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  addRoot(r.filePaths[0]);
  return r.filePaths[0];
});

ipcMain.handle('allow-root', async (e, dir) => { addRoot(dir); return true; });

// Поиск фото, баннера и описания исполнителя (Deezer + TheAudioDB). Запросы идут из основного процесса, чтобы не мешал CORS.
const normName = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'NothTune/1.2' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function getImage(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  return 'data:' + (r.headers.get('content-type') || 'image/jpeg') + ';base64,' + buf.toString('base64');
}
ipcMain.handle('artist-lookup', async (e, name, lang) => {
  const out = { ok: false };
  if (typeof name !== 'string' || !name.trim()) return out;
  try {
    const j = await getJson('https://api.deezer.com/search/artist?q=' + encodeURIComponent(name) + '&limit=8');
    const hit = ((j && j.data) || []).find((a) => normName(a.name) === normName(name));
    const u = hit && (hit.picture_xl || hit.picture_big || hit.picture_medium);
    if (u && !u.includes('/artist//')) { out.photo = await getImage(u); out.ok = true; }
  } catch {}
  try {
    const t = await getJson('https://www.theaudiodb.com/api/v1/json/2/search.php?s=' + encodeURIComponent(name));
    const a = t && t.artists && t.artists[0];
    if (a && normName(a.strArtist) === normName(name)) {
      const L = String(lang || 'en').toUpperCase();
      const bio = a['strBiography' + L] || a.strBiographyEN || '';
      if (bio) { out.bio = bio; out.ok = true; }
      if (!out.photo && a.strArtistThumb) { try { out.photo = await getImage(a.strArtistThumb); out.ok = true; } catch {} }
    }
  } catch {}
  return out;
});

ipcMain.handle('scan-folder', async (e, dir) => {
  try {
    const st = await fs.promises.stat(dir);
    if (!st.isDirectory()) return { ok: false, files: [] };
  } catch { return { ok: false, files: [] }; }
  addRoot(dir);
  const out = [];
  async function walk(d, rel) {
    let ents;
    try { ents = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const en of ents) {
      if (en.name.startsWith('.')) continue;
      const fp = path.join(d, en.name);
      if (en.isDirectory()) await walk(fp, [...rel, en.name]);
      else if (AUDIO.test(en.name)) {
        try { const s = await fs.promises.stat(fp); out.push({ path: fp, name: en.name, rel, size: s.size, mtime: s.mtimeMs }); } catch {}
      }
    }
  }
  await walk(dir, []);
  return { ok: true, files: out };
});

ipcMain.handle('read-bytes', async (e, p, start, end) => {
  if (!allowed(p)) return null;
  const fh = await fs.promises.open(p, 'r');
  try {
    const len = Math.max(0, end - start);
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    return buf.subarray(0, bytesRead);
  } finally { await fh.close(); }
});


// ===== Spotify: режим пульта (PKCE-вход, запросы к Web API идут из основного процесса) =====
const SP_REDIRECT = 'http://127.0.0.1:8898/callback';
const SP_SCOPE = 'user-read-playback-state user-modify-playback-state user-read-currently-playing user-read-recently-played playlist-read-private playlist-read-collaborative user-library-read';
const spFile = () => path.join(app.getPath('userData'), 'spotify.json');
let spData = null;
function spLoad() {
  try {
    const raw = JSON.parse(fs.readFileSync(spFile(), 'utf8'));
    if (raw.enc && safeStorage.isEncryptionAvailable()) return JSON.parse(safeStorage.decryptString(Buffer.from(raw.enc, 'base64')));
    return raw.plain || {};
  } catch { return {}; }
}
const sd = () => spData || (spData = spLoad());
function spSave() {
  try {
    const d = sd();
    const out = safeStorage.isEncryptionAvailable()
      ? { enc: safeStorage.encryptString(JSON.stringify(d)).toString('base64') }
      : { plain: d };
    fs.writeFileSync(spFile(), JSON.stringify(out));
  } catch {}
}
async function spToken(params) {
  try {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) return false;
    const j = await r.json();
    const d = sd();
    d.access = j.access_token;
    d.refresh = j.refresh_token || d.refresh;
    d.exp = Date.now() + Math.max(30, (j.expires_in || 3600) - 60) * 1000;
    spSave();
    return true;
  } catch { return false; }
}
async function spAccess() {
  const d = sd();
  if (d.access && Date.now() < (d.exp || 0)) return d.access;
  if (!d.refresh || !d.clientId) return null;
  return (await spToken({ grant_type: 'refresh_token', refresh_token: d.refresh, client_id: d.clientId })) ? sd().access : null;
}
ipcMain.handle('sp-status', async () => ({ clientId: sd().clientId || '', loggedIn: !!(sd().refresh || sd().access) }));
ipcMain.handle('sp-set-client', async (e, id) => {
  const d = sd();
  const next = String(id || '').trim();
  if (next !== d.clientId) { delete d.access; delete d.refresh; delete d.exp; }
  d.clientId = next;
  spSave();
  return true;
});
ipcMain.handle('sp-logout', async () => { const d = sd(); delete d.access; delete d.refresh; delete d.exp; spSave(); return true; });
ipcMain.handle('sp-open', async () => { await shell.openExternal('https://developer.spotify.com/dashboard'); return true; });
ipcMain.handle('sp-login', async () => {
  const cid = sd().clientId;
  if (!cid) return { ok: false, error: 'no_client' };
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(12).toString('hex');
  return new Promise((resolve) => {
    let done = false, tm = null, srv = null;
    const finish = (r) => { if (done) return; done = true; clearTimeout(tm); try { srv && srv.close(); } catch {} resolve(r); };
    srv = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1:8898');
        if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
        const code = u.searchParams.get('code');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<meta charset="utf-8"><body style="font-family:sans-serif;background:#000;color:#fff;display:grid;place-items:center;height:100vh"><div>' + (code ? 'Готово. Можно закрыть вкладку и вернуться в NothTune.' : 'Вход отменён.') + '</div></body>');
        if (u.searchParams.get('state') !== state || !code) { finish({ ok: false, error: u.searchParams.get('error') || 'state' }); return; }
        const ok = await spToken({ grant_type: 'authorization_code', code, redirect_uri: SP_REDIRECT, code_verifier: verifier, client_id: cid });
        finish(ok ? { ok: true } : { ok: false, error: 'token' });
      } catch (err) { finish({ ok: false, error: String(err) }); }
    });
    srv.on('error', () => finish({ ok: false, error: 'port' }));
    srv.listen(8898, '127.0.0.1', () => {
      shell.openExternal('https://accounts.spotify.com/authorize?' + new URLSearchParams({
        response_type: 'code', client_id: cid, scope: SP_SCOPE, redirect_uri: SP_REDIRECT,
        state, code_challenge_method: 'S256', code_challenge: challenge
      }));
    });
    tm = setTimeout(() => finish({ ok: false, error: 'timeout' }), 180000);
  });
});
ipcMain.handle('sp-api', async (e, method, p, q, body) => {
  if (typeof p !== 'string' || !p.startsWith('/') || !['GET', 'PUT', 'POST'].includes(method)) return { status: 0 };
  let tok = await spAccess();
  if (!tok) return { status: 401 };
  const url = new URL('https://api.spotify.com/v1' + p);
  if (q) for (const k of Object.keys(q)) if (q[k] !== undefined && q[k] !== null) url.searchParams.set(k, String(q[k]));
  const go = (t) => fetch(url, {
    method,
    headers: Object.assign({ Authorization: 'Bearer ' + t }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000)
  });
  try {
    let r = await go(tok);
    if (r.status === 401) { sd().exp = 0; tok = await spAccess(); if (tok) r = await go(tok); }
    let json = null;
    const txt = await r.text();
    if (txt) { try { json = JSON.parse(txt); } catch {} }
    return { status: r.status, json };
  } catch { return { status: 0 }; }
});
ipcMain.handle('sp-image', async (e, u) => {
  try {
    const h = new URL(u).hostname;
    if (!/(^|\.)(scdn\.co|spotifycdn\.com)$/.test(h)) return null;
    const r = await fetch(u, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    return 'data:' + (r.headers.get('content-type') || 'image/jpeg') + ';base64,' + Buffer.from(await r.arrayBuffer()).toString('base64');
  } catch { return null; }
});


// ===== Локальные шрифты: при первом запуске с интернетом шрифты сохраняются на компьютер и дальше работают офлайн =====
const FONT_REST = '&family=Inter:wght@400;500&family=JetBrains+Mono:wght@400;700&family=Space+Grotesk:wght@300..700&family=Space+Mono:wght@400;700&display=swap';
// Handjet с осями: wght (размер точки), ELSH (форма элемента, 8 = круг), ELGR (1 = крупная сетка, 2 = мелкая).
// Порядок осей в адресе у Google строгий (сначала строчные, потом заглавные), поэтому пробуем оба варианта
const FONT_URLS = [
  'https://fonts.googleapis.com/css2?family=Handjet:wght,ELGR,ELSH@100..900,1..2,0..16' + FONT_REST,
  'https://fonts.googleapis.com/css2?family=Handjet:ELGR,ELSH,wght@1..2,0..16,100..900' + FONT_REST
];
// Запасной вариант без осей: шрифты работают, но точки будут квадратными
const FONT_URL_OLD = 'https://fonts.googleapis.com/css2?family=Handjet:wght@100..900' + FONT_REST;
const fontDir = () => path.join(app.getPath('userData'), 'fonts');
let fontsCssCache = null;
async function fetchFontsCss(url, dir, cssName) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) return '';
    let css = await r.text();
    if (!css.includes('@font-face')) return '';
    const urls = [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((x) => x[1]))];
    for (const u of urls) {
      const name = crypto.createHash('sha1').update(u).digest('hex').slice(0, 16) + '.woff2';
      const f = path.join(dir, name);
      if (!fs.existsSync(f)) {
        const rr = await fetch(u, { signal: AbortSignal.timeout(20000) });
        if (!rr.ok) throw new Error('font ' + rr.status);
        await fs.promises.writeFile(f, Buffer.from(await rr.arrayBuffer()));
      }
      css = css.split(u).join('aura-font://f/' + name);
    }
    await fs.promises.writeFile(path.join(dir, cssName), css);
    return css;
  } catch { return ''; }
}
async function readFontsCss(dir, cssName) {
  try {
    const c = await fs.promises.readFile(path.join(dir, cssName), 'utf8');
    if (c.includes('@font-face') && !c.includes('fonts.gstatic.com')) return c;
  } catch {}
  return '';
}
async function ensureFonts() {
  try {
    const dir = fontDir();
    await fs.promises.mkdir(dir, { recursive: true });
    // fonts2.css: шрифты с круглыми точками (старый кэш fonts.css остаётся только как запасной)
    let css = await readFontsCss(dir, 'fonts2.css');
    if (css) return css;
    for (const u of FONT_URLS) {
      css = await fetchFontsCss(u, dir, 'fonts2.css');
      if (css) return css;
    }
    css = await readFontsCss(dir, 'fonts.css');
    if (css) return css;
    return await fetchFontsCss(FONT_URL_OLD, dir, 'fonts.css');
  } catch { return ''; }
}
ipcMain.handle('fonts-css', async () => {
  if (!fontsCssCache) fontsCssCache = await ensureFonts();
  return fontsCssCache;
});


// ===== Тексты песен: LRCLIB (без ключа) и файлы .lrc / .txt рядом с треком =====
const cleanTitle = (s) => String(s || '').replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/\s+(feat|ft)\.?\s.*$/i, '').trim();
async function lrclibGet(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'NothTune/1.4 (personal music player)' }, signal: AbortSignal.timeout(10000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const lrcQs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== 0 && v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();
const lrcText = (j) => (!j || j.instrumental) ? '' : (j.syncedLyrics || j.plainLyrics || '');
ipcMain.handle('lyrics-lookup', async (e, q) => {
  try {
    const artist = String((q && q.artist) || '').trim(), title = String((q && q.title) || '').trim();
    const album = String((q && q.album) || '').trim(), dur = Math.round(+(q && q.duration) || 0);
    if (!title) return { ok: false };
    const base = 'https://lrclib.net/api/';
    // 1) точное совпадение; 2) название без (feat…); 3) поиск с выбором ближайшей по длительности записи
    let text = lrcText(await lrclibGet(base + 'get?' + lrcQs({ artist_name: artist, track_name: title, album_name: album, duration: dur })));
    const clean = cleanTitle(title);
    if (!text && clean && clean !== title) text = lrcText(await lrclibGet(base + 'get?' + lrcQs({ artist_name: artist, track_name: clean, album_name: album, duration: dur })));
    if (!text) {
      const list = (await lrclibGet(base + 'search?' + lrcQs({ artist_name: artist, track_name: clean || title }))) || [];
      const cand = (Array.isArray(list) ? list : []).filter((x) => !x.instrumental && (x.syncedLyrics || x.plainLyrics));
      cand.sort((a, b) => {
        const da = dur ? Math.abs((a.duration || 0) - dur) : 0, db = dur ? Math.abs((b.duration || 0) - dur) : 0;
        return da - db || (a.syncedLyrics ? 0 : 1) - (b.syncedLyrics ? 0 : 1);
      });
      const best = cand[0];
      if (best && (!dur || Math.abs((best.duration || 0) - dur) <= 5)) text = best.syncedLyrics || best.plainLyrics || '';
    }
    return { ok: true, text };
  } catch { return { ok: false }; }
});
ipcMain.handle('read-sidecar', async (e, p) => {
  if (!allowed(p)) return null;
  const dir = path.dirname(p), base = path.basename(p, path.extname(p));
  for (const ext of ['.lrc', '.LRC', '.txt', '.TXT']) {
    try {
      const f = path.join(dir, base + ext);
      const st = await fs.promises.stat(f);
      if (st.size > 0 && st.size < 300000) {
        const buf = await fs.promises.readFile(f);
        try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
        catch { return new TextDecoder('windows-1251').decode(buf); }
      }
    } catch {}
  }
  return null;
});

app.whenReady().then(() => {
  protocol.handle('aura-font', async (req) => {
    try {
      const name = path.basename(decodeURIComponent(new URL(req.url).pathname));
      if (!/^[0-9a-f]{16}\.woff2$/.test(name)) return new Response('Forbidden', { status: 403 });
      const buf = await fs.promises.readFile(path.join(fontDir(), name));
      return new Response(buf, { status: 200, headers: { 'Content-Type': 'font/woff2', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=31536000' } });
    } catch { return new Response('Not found', { status: 404 }); }
  });
  ensureFonts().then((c) => { if (c) fontsCssCache = c; });
  protocol.handle('aura-media', async (req) => {
    try {
      const p = new URL(req.url).searchParams.get('p');
      if (!p || !allowed(p)) return new Response('Forbidden', { status: 403 });
      const size = (await fs.promises.stat(p)).size;
      let start = 0, end = size - 1, status = 200;
      const rg = req.headers.get('range');
      if (rg) {
        const m = /bytes=(\d*)-(\d*)/.exec(rg);
        if (m) {
          const from = m[1], to = m[2];
          if (from !== '') {
            start = +from;
            if (to !== '') end = Math.min(+to, size - 1);
          } else if (to !== '') {
            start = Math.max(0, size - +to);
          }
          status = 206;
        }
      }
      if (start > end || start >= size) return new Response('Bad range', { status: 416 });
      const headers = {
        'Content-Type': MIME[path.extname(p).toLowerCase()] || 'audio/mpeg',
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*'
      };
      if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      return new Response(Readable.toWeb(fs.createReadStream(p, { start, end })), { status, headers });
    } catch { return new Response('Not found', { status: 404 }); }
  });
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
