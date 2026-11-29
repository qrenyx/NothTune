'use strict';
/*
  NothTune Mobile — общее состояние, настройки, локализация и мелкие утилиты.
  Загружается первым, создаёт глобальный объект NT.
*/
window.NT = window.NT || {};

NT.APP_VER = '1.1.3';
NT.APP_ID = 'nothTuneMobile';

/* ---------- настройки ---------- */
const S_DEFAULTS = {
  lang: 'ru',
  theme: 'dark',
  accent: '#d71921',
  sort: 'artist',
  smart: true,
  resume: true,
  autoLyrics: true,
  autoArtist: true,
  scanExclude: [],
  lastId: null,
  lastPos: 0,
  lastAt: 0
};
function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem('nt.settings') || '{}');
    return Object.assign({}, S_DEFAULTS, raw && typeof raw === 'object' ? raw : {});
  } catch (e) { return Object.assign({}, S_DEFAULTS); }
}
NT.S = loadSettings();
if (!['ru', 'en', 'be'].includes(NT.S.lang)) NT.S.lang = 'ru';
if (!['auto', 'dark', 'light'].includes(NT.S.theme)) NT.S.theme = 'auto';
if (!['artist', 'title', 'recent', 'duration'].includes(NT.S.sort)) NT.S.sort = 'artist';

let saveTimer = 0;
NT.saveS = function () {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem('nt.settings', JSON.stringify(NT.S)); } catch (e) {}
  }, 120);
};

NT.applyTheme = function () {
  const t = NT.S.theme;
  const dark = t === 'dark' || (t === 'auto' && (!window.matchMedia || matchMedia('(prefers-color-scheme: dark)').matches));
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  NT.applyAccent(NT.S.accent);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#050506' : '#f3f3ef';
};
NT.applyAccent = function (hex) {
  hex = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#d71921';
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const root = document.documentElement.style;
  root.setProperty('--accent', hex);
  root.setProperty('--on-accent', lum > 0.62 ? '#0b0b0c' : '#fff');
  NT.S.accent = hex;
};
if (window.matchMedia) {
  try {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (NT.S.theme === 'auto') NT.applyTheme();
    });
  } catch (e) {}
}

/* ---------- состояние библиотеки ---------- */
NT.tracks = [];
NT.byId = new Map();
NT.PL = [];
NT.Q = null;
NT.cur = null;
NT.tab = 'library';
NT.route = null;          // {name:'artist'|'playlist'|'album', id}
NT.coverCache = new Map();
NT.genCache = new Map();
NT.artistCache = new Map();
NT.artistUrls = new Map();
NT.lyricCache = new Map();
NT.installPrompt = null;
NT.updateReady = false;
NT.offlineReady = false;
NT.swSupported = false;
NT.ready = false;

/* ---------- DOM-помощники ---------- */
NT.el = (sel, root) => (root || document).querySelector(sel);
NT.els = (sel, root) => [...(root || document).querySelectorAll(sel)];
NT.esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
NT.icon = (name, cls) => `<svg class="i${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
NT.haptic = ms => { try { if (navigator.vibrate) navigator.vibrate(ms == null ? 8 : ms); } catch (e) {} };
NT.isOnline = () => navigator.onLine !== false;
NT.sleep = ms => new Promise(r => setTimeout(r, ms));
NT.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
NT.debounce = (fn, ms) => { let t = 0; return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); }; };
NT.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
NT.hash = function (str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
};
NT.emit = (name, detail) => { try { window.dispatchEvent(new CustomEvent('nt:' + name, { detail })); } catch (e) {} };
NT.on = (name, fn) => window.addEventListener('nt:' + name, fn);

/* ---------- форматирование ---------- */
NT.fmt = function (s) {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0')
           : m + ':' + String(sec).padStart(2, '0');
};
NT.fmtLong = function (s) {
  const m = Math.round((s || 0) / 60);
  if (m < 1) return '<1 ' + NT.t('unit.min');
  if (m < 60) return m + ' ' + NT.t('unit.min');
  const h = Math.floor(m / 60), mm = m % 60;
  return h + ' ' + NT.t('unit.hour') + (mm ? ' ' + mm + ' ' + NT.t('unit.min') : '');
};
NT.bytes = function (n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
};
NT.plural = function (n, one, few, many) {
  n = Math.abs(n | 0);
  const lang = NT.S.lang;
  if (lang === 'en') return n === 1 ? one : many;
  const x = n % 10, y = n % 100;
  if (x === 1 && y !== 11) return one;
  if (x >= 2 && x <= 4 && (y < 10 || y >= 20)) return few;
  return many;
};
NT.tracksWord = n => NT.plural(n, NT.t('word.track1'), NT.t('word.track2'), NT.t('word.track5'));
NT.trackCount = n => n + ' ' + NT.tracksWord(n);
NT.artistsWord = n => NT.plural(n, NT.t('word.artist1'), NT.t('word.artist2'), NT.t('word.artist5'));
NT.playlistsWord = n => NT.plural(n, NT.t('word.pl1'), NT.t('word.pl2'), NT.t('word.pl5'));
NT.artistsOf = function (raw) {
  if (!raw) return [];
  const seen = new Set(), out = [];
  for (let a of String(raw).replace(/AC\/DC/gi, 'AC\u0001DC').split(/\s*\/\s*/)) {
    a = a.replace(/\u0001/g, '/').trim();
    const k = a.toLowerCase();
    if (a && !seen.has(k)) { seen.add(k); out.push(a); }
  }
  return out;
};
NT.artistName = t => {
  if (!t) return NT.t('common.unknownArtist');
  const a = NT.artistsOf(t.artist);
  return a.length ? a.join(' · ') : NT.t('common.unknownArtist');
};
NT.albumName = t => (t && t.album) || NT.t('common.unknownAlbum');
NT.initial = name => {
  const m = String(name || '').replace(/^[^\p{L}\p{N}]+/u, '').match(/[\p{L}\p{N}]/u);
  return m ? m[0].toUpperCase() : '♪';
};
NT.artistColors = function (name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = [356, 22, 45, 160, 195, 265, 315];
  const hue = hues[h % hues.length];
  return {
    c1: `hsl(${hue} 52% 26%)`,
    c2: `hsl(${(hue + 40) % 360} 30% 10%)`
  };
};

/* ---------- локализация ---------- */
/* Формат: ключ: [русский, English, беларуская] */
const DICT = {
  'unit.min': ['мин', 'min', 'хв'],
  'unit.hour': ['ч', 'h', 'г'],
  'word.track1': ['трек', 'track', 'трэк'],
  'word.track2': ['трека', 'tracks', 'трэкі'],
  'word.track5': ['треков', 'tracks', 'трэкаў'],
  'word.artist1': ['исполнитель', 'artist', 'выканаўца'],
  'word.artist2': ['исполнителя', 'artists', 'выканаўцы'],
  'word.artist5': ['исполнителей', 'artists', 'выканаўцаў'],
  'word.pl1': ['плейлист', 'playlist', 'плэйліст'],
  'word.pl2': ['плейлиста', 'playlists', 'плэйлісты'],
  'word.pl5': ['плейлистов', 'playlists', 'плэйлістаў'],

  'nav.music': ['Музыка', 'Music', 'Музыка'],
  'nav.artists': ['Исполнители', 'Artists', 'Выканаўцы'],
  'nav.playlists': ['Плейлисты', 'Playlists', 'Плэйлісты'],
  'nav.settings': ['Настройки', 'Settings', 'Налады'],

  'common.play': ['Играть', 'Play', 'Граць'],
  'common.pause': ['Пауза', 'Pause', 'Паўза'],
  'common.resume': ['Продолжить', 'Resume', 'Працягнуць'],
  'common.next': ['Следующий трек', 'Next track', 'Наступны трэк'],
  'common.prev': ['Предыдущий трек', 'Previous track', 'Папярэдні трэк'],
  'common.shuffle': ['Перемешать', 'Shuffle', 'Перамяшаць'],
  'common.repeat': ['Повтор', 'Repeat', 'Паўтор'],
  'common.close': ['Закрыть', 'Close', 'Закрыць'],
  'common.cancel': ['Отмена', 'Cancel', 'Скасаваць'],
  'common.back': ['Назад', 'Back', 'Назад'],
  'common.save': ['Сохранить', 'Save', 'Захаваць'],
  'common.delete': ['Удалить', 'Delete', 'Выдаліць'],
  'common.rename': ['Переименовать', 'Rename', 'Перайменаваць'],
  'common.create': ['Создать', 'Create', 'Стварыць'],
  'common.add': ['Добавить', 'Add', 'Дадаць'],
  'common.done': ['Готово', 'Done', 'Гатова'],
  'common.search': ['Поиск', 'Search', 'Пошук'],
  'common.more': ['Ещё', 'More', 'Яшчэ'],
  'common.menu': ['Меню', 'Menu', 'Меню'],
  'common.clear': ['Очистить', 'Clear', 'Ачысціць'],
  'common.retry': ['Повторить', 'Retry', 'Паўтарыць'],
  'common.loading': ['Загрузка…', 'Loading…', 'Загрузка…'],
  'common.unknownArtist': ['Неизвестный исполнитель', 'Unknown artist', 'Невядомы выканаўца'],
  'common.unknownAlbum': ['Неизвестный альбом', 'Unknown album', 'Невядомы альбом'],
  'common.album': ['Альбом', 'Album', 'Альбом'],
  'common.untitled': ['Без названия', 'Untitled', 'Без назвы'],
  'common.anyway': ['Всё равно', 'Anyway', 'Усё роўна'],
  'common.nothingPlaying': ['Ничего не играет', 'Nothing playing', 'Нічога не грае'],
  'common.chooseTrack': ['Выберите трек', 'Choose a track', 'Выберыце трэк'],
  'common.nowPlaying': ['Сейчас играет', 'Now playing', 'Зараз грае'],
  'common.queue': ['Очередь', 'Queue', 'Чарга'],
  'common.lyrics': ['Текст', 'Lyrics', 'Тэкст'],
  'common.aboutArtist': ['Об исполнителе', 'About artist', 'Пра выканаўцу'],
  'common.offline': ['Нет сети', 'Offline', 'Няма сеткі'],
  'common.online': ['Онлайн', 'Online', 'Анлайн'],
  'common.error': ['Что-то пошло не так', 'Something went wrong', 'Нешта пайшло не так'],
  'common.optional': ['необязательно', 'optional', 'неабавязкова'],
  'common.readMore': ['Читать далее', 'Read more', 'Чытаць далей'],
  'common.collapse': ['Свернуть', 'Collapse', 'Згарнуць'],
  'common.all': ['Все', 'All', 'Усе'],
  'common.now': ['Сейчас', 'Now', 'Зараз'],

  'aria.mainNav': ['Основная навигация', 'Main navigation', 'Асноўная навігацыя'],
  'aria.player': ['Плеер', 'Player', 'Плэер'],
  'aria.panel': ['Панель', 'Panel', 'Панэль'],
  'aria.seek': ['Перемотка', 'Seek', 'Перамотка'],
  'aria.closePlayer': ['Свернуть плеер', 'Minimize player', 'Згарнуць плэер'],
  'aria.trackActions': ['Действия с треком', 'Track actions', 'Дзеянні з трэкам'],

  'lib.eyebrow': ['NOTHTUNE / БИБЛИОТЕКА', 'NOTHTUNE / LIBRARY', 'NOTHTUNE / БІБЛІЯТЭКА'],
  'lib.title': ['Музыка', 'Music', 'Музыка'],
  'lib.subtitle': ['Локальная фонотека', 'Your local collection', 'Ваша лакальная фонатэка'],
  'lib.playAll': ['Играть всё', 'Play all', 'Граць усё'],
  'lib.shuffleAll': ['Перемешать всё', 'Shuffle all', 'Перамяшаць усё'],
  'lib.import': ['Добавить музыку', 'Add music', 'Дадаць музыку'],
  'lib.importFolder': ['Папка с музыкой', 'Music folder', 'Папка з музыкай'],
  'lib.importFiles': ['Аудиофайлы', 'Audio files', 'Аўдыяфайлы'],
  'lib.importLyrics': ['Файлы текстов', 'Lyrics files', 'Файлы тэкстаў'],
  'lib.importMenu': ['Что добавить?', 'What to add?', 'Што дадаць?'],
  'lib.importFolderHint': ['Выберите папку целиком', 'Pick a whole folder', 'Выберыце папку цалкам'],
  'lib.importFilesHint': ['Можно выбрать несколько файлов', 'Pick one or more files', 'Можна выбраць некалькі файлаў'],
  'lib.importLyricsHint': ['Файлы .lrc привяжутся по имени', '.lrc files match by name', 'Файлы .lrc прывяжуцца па назве'],
  'lib.sort': ['Сортировка', 'Sort', 'Сартаванне'],
  'lib.sortArtist': ['По исполнителю', 'By artist', 'Па выканаўцу'],
  'lib.sortTitle': ['По названию', 'By title', 'Па назве'],
  'lib.sortRecent': ['Сначала новые', 'Recently added', 'Спачатку новыя'],
  'lib.sortDuration': ['По длительности', 'By duration', 'Па працягласці'],
  'lib.allTracks': ['Все треки', 'All tracks', 'Усе трэкі'],
  'lib.emptyTitle': ['Здесь пока тихо', "It's quiet here", 'Тут пакуль ціха'],
  'lib.emptyText': ['Добавьте папку с музыкой или выберите файлы — всё сохранится на устройстве и будет доступно офлайн.',
    'Add a music folder or pick files — everything stays on your device and works offline.',
    'Дадайце папку з музыкай або выберыце файлы — усё захаваецца на прыладзе і будзе даступна афлайн.'],
  'lib.showMore': ['Показать ещё', 'Show more', 'Паказаць яшчэ'],
  'lib.searchPlaceholder': ['Треки, исполнители, альбомы', 'Tracks, artists, albums', 'Трэкі, выканаўцы, альбомы'],
  'lib.searchEmpty': ['Ничего не найдено', 'Nothing found', 'Нічога не знойдзена'],
  'lib.searchHint': ['Начните вводить название, исполнителя или альбом', 'Start typing a title, artist or album', 'Пачніце ўводзіць назву, выканаўцу або альбом'],
  'lib.resultsTracks': ['Треки', 'Tracks', 'Трэкі'],
  'lib.resultsArtists': ['Исполнители', 'Artists', 'Выканаўцы'],
  'lib.resultsAlbums': ['Альбомы', 'Albums', 'Альбомы'],
  'lib.resultsPlaylists': ['Плейлисты', 'Playlists', 'Плэйлісты'],
  'lib.recentlyAdded': ['Недавно добавленные', 'Recently added', 'Нядаўна дададзеныя'],

  'art.eyebrow': ['NOTHTUNE / ИСПОЛНИТЕЛИ', 'NOTHTUNE / ARTISTS', 'NOTHTUNE / ВЫКАНАЎЦЫ'],
  'art.title': ['Исполнители', 'Artists', 'Выканаўцы'],
  'art.subtitle': ['Кто звучит в вашей фонотеке', 'Voices in your collection', 'Хто гучыць у вашай фонатэцы'],
  'art.emptyTitle': ['Пока никого', 'No artists yet', 'Пакуль нікога'],
  'art.emptyText': ['Исполнители появятся здесь, когда вы добавите музыку с тегами.',
    'Artists will appear here once you add tagged music.',
    "Выканаўцы з'явяцца тут, калі вы дадасце музыку з тэгамі."],
  'art.tracks': ['Треки', 'Tracks', 'Трэкі'],
  'art.about': ['Об исполнителе', 'About artist', 'Пра выканаўцу'],
  'scan.title': ['Музыка на устройстве', 'Music on this device', 'Музыка на прыладзе'],
  'scan.hint': ['Найти всю музыку на телефоне', 'Find all music on your phone', 'Знайсці ўсю музыку на тэлефоне'],
  'scan.searching': ['Ищу музыку на устройстве…', 'Looking for music on the device…', 'Шукаю музыку на прыладзе…'],
  'scan.denied': ['Нет доступа к музыке. Разрешите его в настройках Android.', 'No access to music. Allow it in Android settings.', 'Няма доступу да музыкі. Дазвольце яго ў наладах Android.'],
  'scan.empty': ['Музыка на устройстве не найдена', 'No music found on the device', 'Музыка на прыладзе не знойдзена'],
  'scan.allKnown': ['Вся найденная музыка уже в библиотеке', 'All found music is already in the library', 'Уся знойдзеная музыка ўжо ў бібліятэцы'],
  'scan.pickTitle': ['Найденная музыка', 'Music found', 'Знойдзеная музыка'],
  'scan.pickHint': ['Снимите галочки с папок, которые не нужны. Выбор запомнится.', 'Untick folders you don’t need. Your choice is remembered.', 'Здыміце птушкі з непатрэбных папак. Выбар запомніцца.'],
  'scan.folderInfo': ['{n} новых · {size}', '{n} new · {size}', '{n} новых · {size}'],
  'scan.root': ['Память устройства', 'Device storage', 'Памяць прылады'],
  'scan.selected': ['Выбрано: {n} · {size}', 'Selected: {n} · {size}', 'Выбрана: {n} · {size}'],
  'scan.add': ['Добавить', 'Add', 'Дадаць'],
  'scan.selectAll': ['Выбрать все', 'Select all', 'Абраць усе'],
  'scan.selectNone': ['Снять все', 'Clear all', 'Зняць усе'],
  'scan.manual': ['Выбрать одну папку вручную', 'Pick a single folder manually', 'Абраць адну папку ўручную'],
  'scan.nothing': ['Выберите хотя бы одну папку', 'Pick at least one folder', 'Абярыце хаця б адну папку'],
  'set.findPhotos': ['Найти фото исполнителей', 'Find artist photos', 'Знайсці фота выканаўцаў'],
  'set.findPhotosDesc': ['Для всех исполнителей без фото', 'For every artist without a photo', 'Для ўсіх выканаўцаў без фота'],
  'set.findPhotosRun': ['Ищу фото: {done} из {total}', 'Looking for photos: {done} of {total}', 'Шукаю фота: {done} з {total}'],
  'set.findPhotosDone': ['Найдено фото: {n}', 'Photos found: {n}', 'Знойдзена фота: {n}'],
  'set.findPhotosNone': ['У всех исполнителей уже есть фото', 'Every artist already has a photo', 'Ва ўсіх выканаўцаў ужо ёсць фота'],
  'art.loadAbout': ['Узнать об исполнителе', 'Learn about artist', 'Даведацца пра выканаўцу'],
  'art.loadingAbout': ['Ищу информацию…', 'Looking up…', 'Шукаю інфармацыю…'],
  'art.noAbout': ['Не удалось найти описание. Можно попробовать позже или загрузить фото вручную.',
    'No description found. Try again later or upload a photo manually.',
    'Не ўдалося знайсці апісанне. Паспрабуйце пазней або загрузіце фота ўручную.'],
  'art.changePhoto': ['Сменить фото', 'Change photo', 'Змяніць фота'],
  'art.photoFrom': ['Источник: {src}', 'Source: {src}', 'Крыніца: {src}'],
  'art.playAll': ['Играть всё', 'Play all', 'Граць усё'],
  'art.shuffle': ['Перемешать', 'Shuffle', 'Перамяшаць'],
  'art.allTracks': ['Все треки исполнителя', 'All artist tracks', 'Усе трэкі выканаўцы'],
  'art.albums': ['Альбомы', 'Albums', 'Альбомы'],
  'art.onlineHint': ['Фото и описание: Wikipedia / Deezer', 'Photos and bios: Wikipedia / Deezer', 'Фота і апісанне: Wikipedia / Deezer'],

  'pl.eyebrow': ['NOTHTUNE / ПЛЕЙЛИСТЫ', 'NOTHTUNE / PLAYLISTS', 'NOTHTUNE / ПЛЭЙЛІСТЫ'],
  'pl.title': ['Плейлисты', 'Playlists', 'Плэйлісты'],
  'pl.subtitle': ['Свои подборки — под любое настроение', 'Your own mixes for any mood', 'Свае падборкі — пад любы настрой'],
  'pl.create': ['Новый плейлист', 'New playlist', 'Новы плэйліст'],
  'pl.emptyTitle': ['Плейлистов пока нет', 'No playlists yet', 'Плэйлістаў пакуль няма'],
  'pl.emptyText': ['Создайте подборку и добавляйте треки из меню «…».',
    'Create a playlist and add tracks from the “…” menu.',
    'Стварыце падборку і дадавайце трэкі з меню «…».'],
  'pl.namePlaceholder': ['Название плейлиста', 'Playlist name', 'Назва плэйліста'],
  'pl.createTitle': ['Новый плейлист', 'New playlist', 'Новы плэйліст'],
  'pl.renameTitle': ['Переименовать плейлист', 'Rename playlist', 'Перайменаваць плэйліст'],
  'pl.deleteTitle': ['Удалить плейлист?', 'Delete playlist?', 'Выдаліць плэйліст?'],
  'pl.deleteText': ['«{name}» будет удалён. Треки останутся в библиотеке.',
    '“{name}” will be deleted. Tracks stay in your library.',
    '«{name}» будзе выдалены. Трэкі застануцца ў бібліятэцы.'],
  'pl.empty': ['В плейлисте пока нет треков', 'No tracks in this playlist yet', 'У плэйлісце пакуль няма трэкаў'],
  'pl.emptyHint': ['Добавьте треки через меню «…» в библиотеке', 'Add tracks via the “…” menu in your library', 'Дадайце трэкі праз меню «…» у бібліятэцы'],
  'pl.addTo': ['Добавить в плейлист', 'Add to playlist', 'Дадаць у плэйліст'],
  'pl.added': ['Добавлено в «{name}»', 'Added to “{name}”', 'Дададзена ў «{name}»'],
  'pl.already': ['Уже в плейлисте', 'Already in playlist', 'Ужо ў плэйлісце'],
  'pl.newInline': ['Новый плейлист…', 'New playlist…', 'Новы плэйліст…'],
  'pl.created': ['Плейлист создан', 'Playlist created', 'Плэйліст створаны'],
  'pl.removed': ['Убрано из плейлиста', 'Removed from playlist', 'Прыбрана з плэйліста'],
  'pl.remove': ['Убрать из плейлиста', 'Remove from playlist', 'Прыбраць з плэйліста'],
  'pl.tracks': ['{n} в плейлисте', '{n} in playlist', '{n} у плэйлісце'],
  'pl.addTracks': ['Добавить треки', 'Add tracks', 'Дадаць трэкі'],
  'pl.pickerHint': ['Нажмите на трек, чтобы добавить или убрать его из плейлиста.',
    'Tap a track to add or remove it from the playlist.',
    'Націсніце на трэк, каб дадаць або прыбраць яго з плэйліста.'],

  'trm.title': ['Трек', 'Track', 'Трэк'],
  'trm.play': ['Играть', 'Play', 'Граць'],
  'trm.playNext': ['Играть следующим', 'Play next', 'Граць наступным'],
  'trm.addQueue': ['В конец очереди', 'Add to queue', 'У канец чаргі'],
  'trm.addPlaylist': ['В плейлист', 'Add to playlist', 'У плэйліст'],
  'trm.lyrics': ['Текст песни', 'Lyrics', 'Тэкст песні'],
  'trm.artist': ['Об исполнителе', 'About artist', 'Пра выканаўцу'],
  'trm.cover': ['Сменить обложку', 'Change cover', 'Змяніць вокладку'],
  'trm.delete': ['Удалить из библиотеки', 'Delete from library', 'Выдаліць з бібліятэкі'],
  'trm.deleteTitle': ['Удалить трек?', 'Delete track?', 'Выдаліць трэк?'],
  'trm.deleteText': ['«{name}» будет удалён с устройства.', '“{name}” will be removed from this device.', '«{name}» будзе выдалены з прылады.'],
  'trm.deleted': ['Трек удалён', 'Track deleted', 'Трэк выдалены'],
  'trm.coverUpdated': ['Обложка обновлена', 'Cover updated', 'Вокладка абноўлена'],
  'trm.queued': ['Добавлено в очередь', 'Added to queue', 'Дададзена ў чаргу'],
  'trm.playingNext': ['Будет играть следующим', 'Playing next', 'Будзе граць наступным'],
  'trm.notFound': ['Трек не найден', 'Track not found', 'Трэк не знойдзены'],

  'q.title': ['Очередь', 'Queue', 'Чарга'],
  'q.now': ['Сейчас', 'Now', 'Зараз'],
  'q.next': ['Далее', 'Next', 'Далей'],
  'q.history': ['История', 'History', 'Гісторыя'],
  'q.empty': ['Очередь пуста', 'Queue is empty', 'Чарга пустая'],
  'q.emptyHint': ['Запустите любой трек, и здесь появится очередь.', 'Play any track and the queue will show up here.', 'Запусціце любы трэк, і тут з’явіцца чарга.'],
  'q.clear': ['Очистить очередь', 'Clear queue', 'Ачысціць чаргу'],
  'q.cleared': ['Очередь очищена', 'Queue cleared', 'Чарга ачышчана'],
  'q.remove': ['Убрать из очереди', 'Remove from queue', 'Прыбраць з чаргі'],
  'q.shuffleUp': ['Перемешать далее', 'Shuffle upcoming', 'Перамяшаць далей'],
  'q.end': ['Конец очереди', 'End of queue', 'Канец чаргі'],
  'q.repeatOff': ['Повтор выключен', 'Repeat off', 'Паўтор выключаны'],
  'q.repeatAll': ['Повтор всех', 'Repeat all', 'Паўтор усіх'],
  'q.repeatOne': ['Повтор одного', 'Repeat one', 'Паўтор аднаго'],

  'player.seek': ['Перемотка', 'Seek', 'Перамотка'],
  'player.more': ['Ещё', 'More', 'Яшчэ'],
  'player.noLyrics': ['Текст не найден — нажмите, чтобы добавить', 'No lyrics — tap to add', 'Тэкст не знойдзены — націсніце, каб дадаць'],
  'player.endOfQueue': ['Очередь закончилась', 'End of queue', 'Чарга скончылася'],
  'player.playbackError': ['Не удалось воспроизвести файл', 'Could not play this file', 'Не ўдалося прайграць файл'],
  'player.autoplayBlocked': ['Нажмите «Играть», чтобы начать', 'Tap play to start', 'Націсніце «Граць», каб пачаць'],
  'player.noQueue': ['Сначала выберите трек', 'Pick a track first', 'Спачатку выберыце трэк'],

  'lyr.title': ['Текст песни', 'Lyrics', 'Тэкст песні'],
  'lyr.search': ['Найти в интернете', 'Search online', 'Знайсці ў інтэрнэце'],
  'lyr.load': ['Загрузить .lrc', 'Load .lrc', 'Загрузіць .lrc'],
  'lyr.paste': ['Вставить текст', 'Paste lyrics', 'Уставіць тэкст'],
  'lyr.pasteTitle': ['Текст песни', 'Lyrics', 'Тэкст песні'],
  'lyr.pasteHint': ['Вставьте текст или LRC с таймкодами [00:12.50]', 'Paste plain text or LRC with [00:12.50] timestamps', 'Устаўце тэкст або LRC з таймкодамі [00:12.50]'],
  'lyr.saved': ['Текст сохранён', 'Lyrics saved', 'Тэкст захаваны'],
  'lyr.searching': ['Ищу текст…', 'Searching lyrics…', 'Шукаю тэкст…'],
  'lyr.notFound': ['Текст не найден. Можно загрузить файл или вставить вручную.',
    'No lyrics found. You can load a file or paste them manually.',
    'Тэкст не знойдзены. Можна загрузіць файл або ўставіць уручную.'],
  'lyr.found': ['Текст найден на LRCLIB', 'Lyrics found on LRCLIB', 'Тэкст знойдзены на LRCLIB'],
  'lyr.sourceFile': ['Из файла', 'From file', 'З файла'],
  'lyr.sourceTag': ['Из тегов', 'From tags', 'З тэгаў'],
  'lyr.sourceLrclib': ['LRCLIB', 'LRCLIB', 'LRCLIB'],
  'lyr.sourceManual': ['Вручную', 'Manual', 'Уручную'],
  'lyr.synced': ['Синхронизировано', 'Synced', 'Сінхранізавана'],
  'lyr.plain': ['Обычный текст', 'Plain text', 'Звычайны тэкст'],
  'lyr.emptyTitle': ['Текста пока нет', 'No lyrics yet', 'Тэксту пакуль няма'],
  'lyr.emptyText': ['Найдите текст в интернете, загрузите .lrc или вставьте его вручную.',
    'Search online, load an .lrc file, or paste lyrics manually.',
    'Знайдзіце тэкст у інтэрнэце, загрузіце .lrc або ўстаўце яго ўручную.'],
  'lyr.offline': ['Для поиска текста нужен интернет', 'Internet is required to search lyrics', 'Для пошуку тэксту патрэбны інтэрнэт'],
  'lyr.noTrack': ['Сначала включите трек', 'Play a track first', 'Спачатку ўключыце трэк'],

  'set.title': ['Настройки', 'Settings', 'Налады'],
  'set.eyebrow': ['NOTHTUNE / НАСТРОЙКИ', 'NOTHTUNE / SETTINGS', 'NOTHTUNE / НАЛАДЫ'],
  'set.appearance': ['Внешний вид', 'Appearance', 'Знешні выгляд'],
  'set.language': ['Язык', 'Language', 'Мова'],
  'set.languageDesc': ['Русский, English, беларуская', 'Russian, English, Belarusian', 'Руская, English, беларуская'],
  'set.theme': ['Тема', 'Theme', 'Тэма'],
  'set.themeDark': ['Тёмная', 'Dark', 'Цёмная'],
  'set.themeLight': ['Светлая', 'Light', 'Светлая'],
  'set.themeAuto': ['Системная', 'System', 'Сістэмная'],
  'set.accent': ['Акцент', 'Accent', 'Акцэнт'],
  'set.playback': ['Воспроизведение', 'Playback', 'Прайграванне'],
  'set.smart': ['Умное перемешивание', 'Smart shuffle', 'Разумнае перамяшанне'],
  'set.smartDesc': ['Не повторять недавние треки в новом круге', 'Avoid recent tracks in a new cycle', 'Не паўтараць нядаўнія трэкі ў новым крузе'],
  'set.resume': ['Продолжать с места', 'Resume where you left off', 'Працягваць з месца'],
  'set.resumeDesc': ['Запоминать трек и позицию при закрытии', 'Remember track and position', 'Запамінаць трэк і пазіцыю'],
  'set.autoLyrics': ['Искать тексты автоматически', 'Auto-search lyrics', 'Шукаць тэксты аўтаматычна'],
  'set.autoLyricsDesc': ['Подтягивать текст с LRCLIB при открытии', 'Fetch lyrics from LRCLIB on open', 'Падцягваць тэкст з LRCLIB пры адкрыцці'],
  'set.autoArtist': ['Загружать фото и описания', 'Auto-load artist info', 'Загружаць фота і апісанні'],
  'set.autoArtistDesc': ['Deezer, TheAudioDB и Wikipedia', 'Deezer, TheAudioDB and Wikipedia', 'Deezer, TheAudioDB і Wikipedia'],
  'set.data': ['Данные', 'Data', 'Даныя'],
  'set.storage': ['Хранилище', 'Storage', 'Сховішча'],
  'set.storageDesc': ['{used} из {quota}', '{used} of {quota}', '{used} з {quota}'],
  'set.storageCalc': ['Считаю…', 'Calculating…', 'Лічу…'],
  'set.storedTracks': ['В памяти приложения: {n}', 'Stored in app: {n}', 'У памяці праграмы: {n}'],
  'set.clear': ['Очистить библиотеку', 'Clear library', 'Ачысціць бібліятэку'],
  'set.clearDesc': ['Удалить все треки, тексты и плейлисты', 'Remove all tracks, lyrics and playlists', 'Выдаліць усе трэкі, тэксты і плэйлісты'],
  'set.clearTitle': ['Очистить библиотеку?', 'Clear library?', 'Ачысціць бібліятэку?'],
  'set.clearText': ['Будут удалены все треки, тексты и плейлисты. Это действие нельзя отменить.',
    'All tracks, lyrics and playlists will be removed. This cannot be undone.',
    'Будуць выдалены ўсе трэкі, тэксты і плэйлісты. Гэта дзеянне нельга адмяніць.'],
  'set.cleared': ['Библиотека очищена', 'Library cleared', 'Бібліятэка ачышчана'],
  'set.app': ['Приложение', 'App', 'Праграма'],
  'set.install': ['Установить приложение', 'Install app', 'Усталяваць праграму'],
  'set.installDesc': ['Добавить NothTune на главный экран', 'Add NothTune to your home screen', 'Дадаць NothTune на галоўны экран'],
  'set.installed': ['Приложение установлено', 'App installed', 'Праграма ўсталявана'],
  'set.update': ['Проверить обновления', 'Check for updates', 'Праверыць абнаўленні'],
  'set.updated': ['У вас последняя версия', "You're up to date", 'У вас апошняя версія'],
  'set.updating': ['Проверяю…', 'Checking…', 'Правяраю…'],
  'set.updateFound': ['Доступно обновление', 'Update available', 'Даступна абнаўленне'],
  'set.applyUpdate': ['Обновить', 'Update', 'Абнавіць'],
  'set.available': ['Доступно', 'Available', 'Даступна'],
  'set.offlineReady': ['Готово к офлайну', 'Offline ready', 'Гатовы да афлайну'],
  'set.about': ['О приложении', 'About', 'Пра праграму'],
  'set.aboutText': ['Локальный музыкальный плеер. Музыка хранится только на вашем устройстве.',
    'A local music player. Your music stays on your device.',
    'Лакальны музычны плэер. Музыка захоўваецца толькі на вашай прыладзе.'],
  'set.version': ['Версия {v}', 'Version {v}', 'Версія {v}'],
  'set.iosInstall': ['Установка на iPhone', 'Install on iPhone', 'Усталяванне на iPhone'],
  'set.iosHint': ['Откройте сайт в Safari, нажмите «Поделиться» и выберите «На экран “Домой”».',
    'Open this site in Safari, tap Share, then “Add to Home Screen”.',
    'Адкрыйце сайт у Safari, націсніце «Падзяліцца» і выберыце «На галоўны экран».'],
  'set.installHint': ['В меню браузера выберите «Установить приложение» или «Добавить на главный экран».',
    'Use your browser menu and choose “Install app” or “Add to Home screen”.',
    'У меню браўзера выберыце «Усталяваць праграму» або «Дадаць на галоўны экран».'],
  'set.installUnavailable': ['Установка недоступна в этом браузере', "Installation isn't available in this browser", 'Усталяванне недаступна ў гэтым браўзеры'],
  'set.source': ['Исходный код', 'Source code', 'Зыходны код'],
  'set.offlineBadge': ['Офлайн-режим', 'Offline mode', 'Афлайн-рэжым'],
  'set.cache': ['Офлайн-кэш', 'Offline cache', 'Афлайн-кэш'],
  'set.cacheDesc': ['Оболочка приложения сохранена на устройстве', 'App shell is stored on your device', 'Абалонка праграмы захавана на прыладзе'],
  'set.privacy': ['Приложение не собирает статистику и не отправляет вашу музыку в сеть.',
    'No analytics, and your music never leaves the device.',
    'Праграма не збірае статыстыку і не адпраўляе вашу музыку ў сетку.'],
  'set.langChanged': ['Язык изменён', 'Language changed', 'Мова зменена'],
  'set.themeChanged': ['Тема изменена', 'Theme changed', 'Тэма зменена'],

  'imp.title': ['Добавляю музыку', 'Adding music', 'Дадаю музыку'],
  'imp.preparing': ['Подготовка…', 'Preparing…', 'Падрыхтоўка…'],
  'imp.reading': ['Читаю теги…', 'Reading tags…', 'Чытаю тэгі…'],
  'imp.saving': ['Сохраняю…', 'Saving…', 'Захоўваю…'],
  'imp.hint': ['Файлы сохранятся в памяти приложения', 'Files are stored inside the app', 'Файлы захаваюцца ў памяці праграмы'],
  'imp.done': ['Добавлено: {n}', 'Added: {n}', 'Дададзена: {n}'],
  'imp.none': ['Аудиофайлы не найдены', 'No audio files found', 'Аўдыяфайлы не знойдзены'],
  'imp.dupes': ['Уже в библиотеке: {n}', 'Already in library: {n}', 'Ужо ў бібліятэцы: {n}'],
  'imp.lyrics': ['Текстов добавлено: {n}', 'Lyrics attached: {n}', 'Тэкстаў дададзена: {n}'],
  'imp.cancelled': ['Импорт отменён', 'Import cancelled', 'Імпарт скасаваны'],
  'imp.cancel': ['Отмена', 'Cancel', 'Скасаваць'],
  'imp.count': ['{done} / {total}', '{done} / {total}', '{done} / {total}'],
  'imp.folderTitle': ['Папка с музыкой', 'Music folder', 'Папка з музыкай'],
  'imp.filesTitle': ['Аудиофайлы', 'Audio files', 'Аўдыяфайлы'],
  'imp.lrcTitle': ['Файлы текстов', 'Lyrics files', 'Файлы тэкстаў'],
  'imp.lrcDone': ['Тексты привязаны: {n}', 'Lyrics attached: {n}', 'Тэксты прывязаны: {n}'],
  'imp.lrcNone': ['Не нашёл треки для этих текстов', 'No matching tracks found', 'Не знайшоў трэкі для гэтых тэкстаў'],
  'imp.folderEmptyHint': ['В выбранной папке нет аудиофайлов. В Android нельзя выбрать корень «Загрузки» — выберите подпапку или используйте «Аудиофайлы».',
    "No audio files in the selected folder. Android doesn't allow choosing the Downloads root — pick a subfolder or use Audio files.",
    'У выбранай папцы няма аўдыяфайлаў. На Android нельга выбраць корань «Загрузкі» — выберыце падпапку або «Аўдыяфайлы».'],
  'imp.noSupport': ['Браузер не поддерживает выбор папки — выберите файлы вручную',
    "Folder picking isn't supported — choose files manually",
    'Браўзер не падтрымлівае выбар папкі — выберыце файлы ўручную'],
  'imp.androidFolderHint': ['На Android выбор папки иногда закрывает браузер. Надёжнее выбрать аудиофайлы вручную — или продолжить с папкой.',
    'On Android, picking a folder can sometimes close the browser. Picking audio files manually is safer — or continue with a folder.',
    'На Android выбар папкі часам закрывае браўзер. Надзейней выбраць аўдыяфайлы ўручную — або працягнуць з папкай.'],
  'imp.background': ['Можно свернуть приложение — импорт продолжится', 'You can minimize the app — import continues', 'Можна згарнуць праграму — імпарт працягнецца'],

  'dlg.name': ['Название', 'Name', 'Назва'],
  'dlg.required': ['Введите название', 'Enter a name', 'Увядзіце назву'],

  'toast.offline': ['Нет подключения к интернету', "You're offline", 'Няма падключэння да інтэрнэту'],
  'toast.online': ['Снова онлайн', 'Back online', 'Зноў анлайн'],
  'toast.updated': ['Приложение обновлено', 'App updated', 'Праграма абноўлена'],
  'toast.install': ['NothTune можно установить на телефон', 'NothTune can be installed', 'NothTune можна ўсталяваць'],
  'toast.queueEnd': ['Очередь закончилась', 'End of queue', 'Чарга скончылася'],
  'toast.artistFail': ['Не удалось загрузить информацию', "Couldn't load artist info", 'Не ўдалося загрузіць інфармацыю'],
  'toast.lyricsFail': ['Не удалось найти текст', "Couldn't find lyrics", 'Не ўдалося знайсці тэкст'],
  'toast.coverFail': ['Не удалось прочитать изображение', "Couldn't read the image", 'Не ўдалося прачытаць выяву'],
  'toast.fileFail': ['Не удалось прочитать файл', "Couldn't read the file", 'Не ўдалося прачытаць файл'],
  'toast.noStorage': ['Хранилище недоступно — данные не сохранятся', "Storage unavailable — data won't persist", 'Сховішча недаступна — даныя не захаваюцца'],
  'toast.playlistEmpty': ['В плейлисте нет треков', 'Playlist is empty', 'У плэйлісце няма трэкаў'],
  'toast.noTracks': ['В библиотеке пока нет музыки', 'Your library is empty', 'У бібліятэцы пакуль няма музыкі'],
  'toast.copied': ['Скопировано', 'Copied', 'Скапіявана']
};

NT.t = function (key, vars) {
  const row = DICT[key];
  if (!row) return key;
  const idx = NT.S.lang === 'en' ? 1 : NT.S.lang === 'be' ? 2 : 0;
  let s = row[idx] || row[0];
  if (vars) for (const k in vars) s = s.split('{' + k + '}').join(String(vars[k]));
  return s;
};
NT.DICT = DICT;

/* Перевод статических текстов и атрибутов в HTML.
   Оригиналы запоминаются, чтобы язык можно было переключать туда-обратно. */
let ruToKey = null;
const staticOrig = new WeakMap();
const staticAttrOrig = new WeakMap();
function buildRuMap() {
  ruToKey = new Map();
  for (const k in DICT) ruToKey.set(DICT[k][0], k);
}
function trText(text) {
  if (!ruToKey) buildRuMap();
  const m = String(text).match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!m) return text;
  const key = ruToKey.get(m[2]);
  return key ? m[1] + NT.t(key) + m[3] : text;
}
NT.applyStaticLang = function (root) {
  root = root || document.body;
  if (!root) return;
  if (!ruToKey) buildRuMap();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const p = n.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      if (p.closest('script,style,textarea,[data-no-i18n]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    if (!staticOrig.has(n)) staticOrig.set(n, n.nodeValue);
    n.nodeValue = trText(staticOrig.get(n));
  }
  for (const el of root.querySelectorAll('[placeholder],[aria-label],[title]')) {
    let rec = staticAttrOrig.get(el);
    if (!rec) { rec = {}; staticAttrOrig.set(el, rec); }
    for (const attr of ['placeholder', 'aria-label', 'title']) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      if (!(attr in rec)) rec[attr] = v;
      const key = ruToKey.get(rec[attr]);
      if (key) el.setAttribute(attr, NT.t(key));
    }
  }
  document.documentElement.lang = NT.S.lang;
};
NT.setLang = function (lang) {
  NT.S.lang = ['ru', 'en', 'be'].includes(lang) ? lang : 'ru';
  NT.saveS();
  document.documentElement.lang = NT.S.lang;
  NT.emit('lang');
};

/* ---------- тосты ---------- */
let toastTimer = 0;
NT.toast = function (msg, kind) {
  const el = NT.el('#toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'toast show' + (kind ? ' ' + kind : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast' + (kind ? ' ' + kind : ''); }, kind === 'err' ? 4200 : 2600);
};
