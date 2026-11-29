# NothTune — a music player for your computer

Version 1.5.3

English | [Русский](README.ru.md)

**Website:** https://qrenyx.github.io/NothTune/
**Mobile:** https://qrenyx.github.io/NothTune-Mobile/

Developer: **qrenyx**, [Claude Code](https://claude.com/claude-code) and [DeepSeek](https://www.deepseek.com/).

NothTune is a local music player: your library stays on your computer, and nothing is uploaded to the cloud.

![NothTune — playlist and Now Playing panel](docs/assets/library-playlist.jpg)

## What's new in 1.5.3

- Belarusian interface: a third language, detected automatically from the system and with correct plural endings.
- Protection against track panel freezes: safe startup and a report showing the last step.
- Faster track panel: fewer redraws, time updates only when the value changes, and deferred lyric rendering.
- Smoother marquee scrolling for titles in the track panel and fullscreen mode.
- Small localization and stability fixes.

## Project page (GitHub Pages)

The site is live at **https://qrenyx.github.io/NothTune/**.

The desktop landing page lives in `docs/` and is served by GitHub Pages from the `main` branch, `/docs` folder. The mobile app and its landing page live in a separate repository: [qrenyx/NothTune-Mobile](https://github.com/qrenyx/NothTune-Mobile) → [qrenyx.github.io/NothTune-Mobile](https://qrenyx.github.io/NothTune-Mobile/).
To publish a fork:

1. Push the project to a GitHub repository.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, the `main` branch and the `/docs` folder.
4. Save. The site will appear at `https://<username>.github.io/<repo>/`.

Repository links are configured in `docs/index.html` via `<meta name="github-repo">`.

## Quick start (Windows, macOS, Linux)

1. Install Node.js (LTS): https://nodejs.org
2. Run:
   - Windows — double-click `run-windows.bat`
   - macOS / Linux — `./run-mac-linux.sh`

Dependencies are downloaded on first launch (internet required, ~1–2 minutes).

## Installer (.exe / .dmg / .AppImage)

- Windows: double-click `build-installer-windows.bat` — the `dist` folder will contain the installer and a portable `.exe`.
- macOS: `npm install && npm run dist:mac` (must be built on a Mac).
- Linux: `npm install && npm run dist:linux`.

## No installation

`index.html` is the whole player. Open it in Chrome or Edge with a double-click.

## Music folder

Settings → Music source → Choose… The selected folder is scanned on every launch:
new files are added and removed files disappear. If a file has no tags, the artist is taken
from the parent folder name (`Music/Artist/Album/track.mp3`). Files are not copied — the player
reads them directly from disk.

## Design

Nothing-inspired design: OLED black, red accent, Handjet, Space Grotesk and Space Mono (the interface uses a serif font by default; change it in Settings → Font). Titles, time and lyrics can use Handjet in round-dot mode (Settings → Round dots (Handjet), off by default; if startup hangs, the setting turns itself off). Dot size and the fine dot grid are adjusted in Settings → Dot size and Fine dot grid. In fullscreen mode the dot columns at the bottom rise during playback and fall on pause. On first launch with internet access, fonts are saved to the computer (app data folder, `fonts` subfolder) and keep working offline. System fonts are used until then.

## Artist photos from the internet

Settings → Music source → Artist photos from the internet. For new artist folders the app looks up photos
on Deezer and descriptions in TheAudioDB (if not already set). The globe button on the artist page
searches manually. Artist names are sent to these services.

## Spotify (remote mode)

The Spotify section is in the sidebar. Music plays in the regular Spotify app (Premium required), while NothTune shows your library and controls playback.

1. Open https://developer.spotify.com/dashboard and create an app (Create app).
2. Set the Redirect URI to exactly `http://127.0.0.1:8898/callback` and enable Web API.
3. Copy the Client ID, paste it into the Spotify section, click Save, then Log in with Spotify.
4. Start Spotify on this computer or phone and pick a track in NothTune.

The equalizer and visualizer do not affect Spotify audio.

## Smart shuffle

Settings → Playback. Smart shuffle plays every track once per round, remembers recently played
tracks (100 by default, configurable) and keeps them out of the start of a new round. Memory and the current queue
persist between launches. Regular shuffle is a simple random order without memory.
The Back button returns to the track that actually played; Forward follows the queue instead of picking a random track.

## Lyrics

The Lyrics block in the track panel highlights the current line (for LRC timestamps) and lets you click a line to seek.
Sources, in order: saved lyrics, file tags (USLT, Vorbis LYRICS), a `.lrc` / `.txt` file with the same name next to the track
(or dragged in with the track), then a search in the open LRCLIB database. Title, artist and album are sent to LRCLIB
only when online search is enabled (Settings → Lyrics). Lyrics can be pasted or edited manually. In fullscreen
mode lyrics appear in the top-left corner without a frame: the current line is large and bright, neighbouring lines are dimmed,
and lines scroll smoothly (timestamped lyrics required; on narrow windows the block moves above the cover).

## Tests

`npm test` — queue (`tests/queue.test.js`), its integration with the player (`tests/glue.test.js`) and lyric parsing (`tests/lyrics.test.js`).

## Features

- Artists section with folders: drag a file into the window and it lands in My Music and the artist folder (the folder is created automatically). A file dropped onto a folder goes into it.
- Albums, playlists, search, queue. Multi-select tracks (the Select button, Ctrl/Shift+click) and add them to a playlist.
- A living, shimmering background while music plays; animation stops in a background window.
- Five-band equalizer with presets (button in the player bar).
- Track panel on the right: cover, title, mini-player and an artist block (description and banner are set in the artist folder). Playlists also have banners and descriptions.
- Lyrics: a Lyrics block, current-line highlighting, click-to-seek, LRCLIB, `.lrc` files and file tags.
- Fullscreen mode (button in the bottom bar): a gradient background from the cover or interface colors, cover as a square or vinyl, and a next-track card 10 seconds before the end.
- Russian, English and Belarusian interface (language button in the top-right corner and in Settings).
- Dark and light themes, appearance settings.
- Long track titles scroll smoothly in the track panel and fullscreen mode, even with interface animations disabled.

Languages: English, Russian and Belarusian (Settings → Language or the globe button in the top-right corner). The default language follows the system. Belarusian plural forms (трэк / трэкі / трэкаў) are selected automatically.

## Fonts

Display type: [DotMatrix](https://github.com/papjamzzz/dotmatrix) by Jeremiah Smith, MIT.
UI: Space Grotesk and Space Mono; Handjet is used as the Cyrillic fallback for display titles.

## License

MIT. See [LICENSE](LICENSE).
