// main.js
// MAIN PROCESS of the Electron app (runs in Node.js, not in the browser).
// Jobs of this file:
//   1) make the app window (frameless + transparent, the size follows the UI size choice in the settings panel)
//   2) global keyboard shortcuts (work even when another app/game is open)
//   3) talk with the renderer (renderer.js) using IPC (ipcMain.on / ipcMain.handle)
//   4) search YouTube and get the audio stream link with yt-dlp (src/js/ytdlp.js)
//   5) read cover images from local mp3 files
//   6) import playlists (uses src/js/playlistImporter.js)
//   7) keep yt-dlp updated (one check per day, src/js/ytdlp.js)
//   8) taskbar preview buttons, widget mode (src/js/taskbar.js, widget.html)
//   9) show the song on the Discord profile (only if the user turns it on)
// The renderer side is: index.html + renderer.js + audioManager.js + playlist.js + game.js
//
// Empty fake File class. Some libraries look for a global File, and it can be missing
// in the Node version of Electron. This stops errors at start.
global.File = class File { };

// No Windows media panel: without this, Chromium shows every playing song there (as "unknown app").
// The media keys of the keyboard are registered below instead.
require('electron').app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');

// ---- Imports ----
const { app, BrowserWindow, ipcMain, screen, globalShortcut, shell } = require('electron');
const path = require('path');
const https = require('https');
const fs = require('fs');
const net = require('net');
// Playlist import logic (YouTube/Spotify). It is in src/js/. Created later as 'importer'.
const PlaylistImporter = require('./src/js/playlistImporter');

// yt-dlp and YouTube (search, stream link, update) are in src/js/ytdlp.js.
const { prepareYtDlp, getExecutablePath, searchYouTubeVideos, checkVideoWithYtDlp, youtubeAgent,
  isSafeHttpUrl, isYouTubeUrl } = require('./src/js/ytdlp');
// Taskbar preview buttons and the widget mode are in src/js/taskbar.js.
const { attachTaskbar, setCover, setPlayerState, showWindow, resetWidget } = require('./src/js/taskbar');

// userData = Electron folder for app data (playlists.json and settings.json are saved here).
const USER_DATA_PATH = app.getPath('userData');

// Only read cover art from audio files, never from any random file.
const COVER_EXTENSIONS = ['.mp3', '.m4a', '.mp4', '.aac'];

// ---- User scale choice (settings panel > UI SIZE) ----
// uiScalePref = a number like 1.05 (1 = 100%). The user changes it with the + and - buttons in the settings panel.
// It is saved in settings.json in the userData folder, and main.js reads it BEFORE the window is made,
// so the app opens in the right size. Base window size: 545 = normal height, 667 = widest layout (with the side panel open).
// If you change the base window size in the app, update these two numbers too.
const SETTINGS_FILE = path.join(USER_DATA_PATH, 'settings.json');
const UI_SCALE_MIN = 0.85;
const UI_SCALE_MAX = 1.15;
let uiScalePref = 1;

function loadUiScalePref() {
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const v = saved && saved.uiScale;
    // A saved number outside the allowed range (for example from an older version) is moved to the nearest allowed one.
    if (typeof v === 'number' && Number.isFinite(v)) uiScalePref = Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, v));
  } catch (e) {
    uiScalePref = 1; // no file or broken file = 100%
  }
}

function saveUiScalePref() {
  try {
    fs.mkdirSync(USER_DATA_PATH, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ uiScale: uiScalePref }), 'utf8');
  } catch (e) {
    console.error('Cannot save settings.json', e);
  }
}

// The scale to use on this screen. The user number is limited so the window still fits on the screen
// (95% of the work area, also with the side panel open), so a big choice on a small screen does not push the window out.
function resolveScale(display) {
  const workArea = display && display.workAreaSize ? display.workAreaSize : { width: 1920, height: 1080 };
  const fit = Math.min((workArea.height * 0.95) / 545, (workArea.width * 0.95) / 667);
  const fitRounded = Math.floor(fit * 20) / 20;
  return Math.max(0.65, Math.min(uiScalePref, fitRounded));
}

// uiScale = current scale. currentBaseW/H = window size WITHOUT scale (base size, 340x545 at start).
// resize-window handler below keeps them updated.
let uiScale = 1;
// Mini Player: where the main window was before it opened, and where the Mini Player was put (see 'resize-window').
let mainBoundsBeforePip = null;
let pipEnterPos = null;
let currentBaseW = 340;
let currentBaseH = 545;

// The main window (the widget is a second window, so "the first window" is not always this one).
let mainWindow = null;

// Make the main window. Called when the app is ready (and on macOS 'activate').
function createWindow() {
  loadUiScalePref();
  uiScale = resolveScale(screen.getPrimaryDisplay());
  currentBaseW = 340;
  currentBaseH = 545;

  // frame:false + transparent:true = no Windows title bar, the app draws its own (round/pixel style).
  // resizable:false = user cannot drag the edges. The app resizes itself with 'resize-window'.
  // min size is also multiplied by uiScale.
  const win = new BrowserWindow({
    width: Math.round(currentBaseW * uiScale),
    height: Math.round(currentBaseH * uiScale),
    minWidth: Math.round(210 * uiScale),
    minHeight: Math.round(246 * uiScale),
    frame: false,
    transparent: true,
    resizable: false,
    // show:false = the window opens only when the page is ready (see 'ready-to-show' below).
    // Without this, Windows can show the default Electron icon for a moment before our icon is used.
    show: false,
    // .ico on Windows (made from the same art, no empty border), .png on other systems.
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    // nodeIntegration:true + contextIsolation:false = renderer files can use require() directly
    // (this is why playlist.js can use fs and ipcRenderer).
    // webSecurity:false = allows loading audio streams from other domains (YouTube links).
    // WARNING: these 3 settings are not safe if the app ever loads remote web pages. Now it loads only local files.
    // zoomFactor = whole UI is zoomed by uiScale, so CSS pixels stay the same on small screens.
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webSecurity: false,
      zoomFactor: uiScale
    }
  });

  attachTaskbar(win);
  mainWindow = win;

  // The window must never open other pages or go to another address.
  // With nodeIntegration on, a remote page would get full access to the computer.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Load the UI file (index.html in the project root).
  win.once('ready-to-show', () => win.show());
  // Safety: if the page never says "ready" (for example a load error), show the window anyway after 4 seconds.
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 4000);
  win.loadFile('index.html');

  // Set the zoom again after load, because Electron can reset it.
  win.webContents.on('dom-ready', () => {
    win.webContents.setZoomFactor(uiScale);
  });

  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(uiScale);
  });

  // When the screen changes (resolution, moved to other monitor, DPI change):
  // calculate the scale again for the monitor near the window, then resize and keep the same position.
  // Use the new scale on the window: zoom, minimum size and size. The window keeps its top-left position
  // (but is moved back if it would go out of the screen).
  function applyScaleToWindow(nextScale) {
    if (win.isDestroyed()) return;
    const [cx, cy] = win.getPosition();
    uiScale = nextScale;
    win.webContents.setZoomFactor(uiScale);
    win.setResizable(true);
    win.setMinimumSize(Math.round(210 * uiScale), Math.round(246 * uiScale));
    const targetW = Math.max(Math.round(210 * uiScale), Math.round(currentBaseW * uiScale));
    const targetH = Math.max(Math.round(246 * uiScale), Math.round(currentBaseH * uiScale));
    let newX = cx;
    let newY = cy;
    const display = screen.getDisplayNearestPoint({ x: cx, y: cy });
    if (display && display.workArea) {
      const { x: minX, y: minY, width: dispW, height: dispH } = display.workArea;
      newX = Math.max(minX, Math.min(newX, minX + dispW - targetW));
      newY = Math.max(minY, Math.min(newY, minY + dispH - targetH));
    }
    win.setBounds({ x: newX, y: newY, width: targetW, height: targetH });
    win.setResizable(false);
  }

  screen.on('display-metrics-changed', () => {
    if (win.isDestroyed()) return;
    const [cx, cy] = win.getPosition();
    applyScaleToWindow(resolveScale(screen.getDisplayNearestPoint({ x: cx, y: cy })));
  });

  // 'get-ui-scale-pref' = the saved choice (a number). 'set-ui-scale-pref' = the user picked a new one.
  ipcMain.on('get-ui-scale-pref', (event) => {
    event.returnValue = uiScalePref;
  });

  ipcMain.on('set-ui-scale-pref', (event, value) => {
    if (typeof value === 'number' && Number.isFinite(value) && value >= UI_SCALE_MIN && value <= UI_SCALE_MAX) {
      uiScalePref = value;
    } else {
      return;
    }
    saveUiScalePref();
    const [cx, cy] = win.getPosition();
    applyScaleToWindow(resolveScale(screen.getDisplayNearestPoint({ x: cx, y: cy })));
  });

  // DEFAULT SETTINGS (settings panel > APP): the settings saved here go back too, then the page loads again.
  ipcMain.on('reset-settings', () => {
    resetWidget();
    uiScalePref = 1;
    saveUiScalePref();
    const [cx, cy] = win.getPosition();
    applyScaleToWindow(resolveScale(screen.getDisplayNearestPoint({ x: cx, y: cy })));
    win.reload();
  });

  // ---- IPC from the renderer ----
  // 'get-ui-scale' = sync call, renderer waits for the answer (event.returnValue).
  ipcMain.on('get-ui-scale', (event) => {
    event.returnValue = uiScale;
  });

  // 'minimize-app' = minimize button in the custom title bar.
  ipcMain.on('minimize-app', () => {
    win.minimize();
  });

  // 'resize-window' = renderer asks to change the window size (for example Mini Player or opening panels).
  //   width, height = base size (without scale)
  //   centerOnCurrent = true -> grow/shrink from the center, not from the top-left corner
  //   isPhysicalSize = true -> width/height are real pixels, so do NOT multiply by uiScale
  // The new size has a minimum. After that the window is moved if it goes outside the screen.
  // The code makes the window resizable only for a moment, because setBounds does not work well when resizable is false.
  //   anchor = 'pip-enter' -> the Mini Player opens with its TOP-LEFT corner on the top-left corner of the main
  //            player box, moved down so the buttons line up (see buttonShift). The old window position is remembered.
  //            'pip-exit' -> go back to the remembered position if the Mini Player was not moved,
  //            otherwise the main player box takes the top-left corner of the Mini Player.
  //   The main player box is 10px (times uiScale) inside its window (padding of .app-wrapper in the CSS), but the
  //   Mini Player fills its whole window. So we move by this padding, to match the boxes you can see.
  ipcMain.on('resize-window', (event, width, height, centerOnCurrent = false, isPhysicalSize = false, anchor = null) => {
    // Ignore bad numbers and very big sizes.
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    if (width <= 0 || height <= 0 || width > 5000 || height > 5000) return;
    win.setResizable(true);
    const scaleFactor = isPhysicalSize ? 1 : uiScale;
    const targetW = Math.max(Math.round(210 * uiScale), Math.round(width * scaleFactor));
    const targetH = Math.max(Math.round(246 * uiScale), Math.round(height * scaleFactor));
    currentBaseW = isPhysicalSize ? Math.round(targetW / uiScale) : width;
    currentBaseH = isPhysicalSize ? Math.round(targetH / uiScale) : height;
    const [currentX, currentY] = win.getPosition();
    const [currentW, currentH] = win.getSize();

    let newX = currentX;
    let newY = currentY;

    const boxPad = Math.round(10 * uiScale);
    // The Mini Player also moves down, so its expand / close buttons are at the same height as the Mini Player
    // button of the main player (measured: 17.5px at 100%).
    const buttonShift = Math.round(17.5 * uiScale);
    if (anchor === 'pip-enter') {
      mainBoundsBeforePip = win.getBounds();
      newX = currentX + boxPad;
      newY = currentY + boxPad + buttonShift;
    } else if (anchor === 'pip-exit') {
      if (mainBoundsBeforePip && pipEnterPos && currentX === pipEnterPos.x && currentY === pipEnterPos.y) {
        newX = mainBoundsBeforePip.x;
        newY = mainBoundsBeforePip.y;
      } else {
        newX = currentX - boxPad;
        newY = currentY - boxPad - buttonShift;
      }
      mainBoundsBeforePip = null;
      pipEnterPos = null;
    } else if (centerOnCurrent) {
      newX = Math.round(currentX - (targetW - currentW) / 2);
      newY = Math.round(currentY - (targetH - currentH) / 2);
    }

    // Keep the window inside the work area of the nearest monitor (not under the taskbar).
    const display = screen.getDisplayNearestPoint({ x: currentX, y: currentY });
    if (display && display.workArea) {
      const { x: minX, y: minY, width: dispW, height: dispH } = display.workArea;
      if (newX + targetW > minX + dispW) {
        newX = minX + dispW - targetW;
      }
      if (newY + targetH > minY + dispH) {
        newY = minY + dispH - targetH;
      }
      if (newX < minX) {
        newX = minX;
      }
      if (newY < minY) {
        newY = minY;
      }
    }

    if (anchor === 'pip-enter') pipEnterPos = { x: newX, y: newY };

    win.setBounds({ x: newX, y: newY, width: targetW, height: targetH });
    win.setResizable(false);
    // Tell the renderer that the new size is ready (the Mini Player switch waits for this, see renderer.js).
    if (!event.sender.isDestroyed()) event.sender.send('window-resized');
  });

  // Fast resize while the user drags the Mini Player corner (renderer.js, the resize grip).
  // The normal 'resize-window' does a lot of work (many checks, resizable on/off) and the reply message.
  // For dragging we make the window resizable one time at the start, then only call setBounds for each step.
  //   'pip-resize-start' -> resizable on.  'pip-resize-drag' (w, h in real pixels) -> new size, top-left stays.
  //   'pip-resize-end'   -> resizable off, and remember the new base size.
  ipcMain.on('pip-resize-start', () => {
    win.setResizable(true);
  });

  ipcMain.on('pip-resize-drag', (event, width, height) => {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    if (width < 100 || height < 100 || width > 2000 || height > 2000) return;
    const b = win.getBounds();
    win.setBounds({ x: b.x, y: b.y, width: Math.round(width), height: Math.round(height) });
  });

  ipcMain.on('pip-resize-end', () => {
    const [w, h] = win.getSize();
    currentBaseW = Math.round(w / uiScale);
    currentBaseH = Math.round(h / uiScale);
    win.setResizable(false);
  });

  // 'set-always-on-top' = Mini Player stays above other windows. 'screen-saver' level = also above most games.
  ipcMain.on('set-always-on-top', (event, flag) => {
    win.setAlwaysOnTop(flag === true, 'screen-saver');
  });

  // 'get-user-data-path' = sync call. Used by playlist.js to know where to save playlists.json.
  ipcMain.on('get-user-data-path', (event) => {
    event.returnValue = USER_DATA_PATH;
  });

  // ---- Global shortcuts (work when the app is not focused) ----
  // Main process cannot control the music, so it sends a message to the renderer.
  // Renderer listens these events: global-shortcut-next / -prev / -play-pause / -vol-up / -vol-down
  // Keys: Alt+Right = next, Alt+Left = previous, Alt+P = play/pause
  globalShortcut.register('Alt+Right', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-next');
  });

  globalShortcut.register('Alt+Left', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-prev');
  });

  globalShortcut.register('Alt+P', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-play-pause');
  });

  // Volume up: different keyboards write '+' in different ways, so we register more than one key.
  // try/catch because register can throw for some key names.
  const volUpKeys = ['Alt+=', 'Alt+Plus', 'Alt+numadd'];
  volUpKeys.forEach(key => {
    try {
      globalShortcut.register(key, () => {
        if (!win.isDestroyed()) win.webContents.send('global-shortcut-vol-up');
      });
    } catch (e) { }
  });

  // Volume down: Alt + minus (normal key or numpad).
  const volDownKeys = ['Alt+-', 'Alt+numsub'];
  volDownKeys.forEach(key => {
    try {
      globalShortcut.register(key, () => {
        if (!win.isDestroyed()) win.webContents.send('global-shortcut-vol-down');
      });
    } catch (e) { }
  });
}

// Read the album cover from a LOCAL audio file, without any library.
// Reads only the first 4 MB of the file and searches the cover by hand:
//   MP3 (ID3 tag): frame 'APIC'    |    M4A/MP4: atom 'covr'
// Returns a data URL string ("data:image/jpeg;base64,...") or null if no cover.
// It is a simple way, so it may fail for some files (then the UI shows no cover).
// The file is read with async calls, so the main process (window, shortcuts) does not stop while it reads.
// Files that have no cover are remembered in noCoverPaths, so the same file is not read again
// every time the song plays (renderer.js and miniPlayer.js both ask for the cover).
const noCoverPaths = new Set();

async function extractLocalCover(filePath) {
  // Only accept a string path with an audio file extension.
  if (typeof filePath !== 'string' || !COVER_EXTENSIONS.includes(path.extname(filePath).toLowerCase())) return null;
  if (noCoverPaths.has(filePath)) return null;
  let handle = null;
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return null;
    handle = await fs.promises.open(filePath, 'r');
    const readLength = Math.min(1024 * 1024 * 4, stat.size);
    const buf = Buffer.alloc(readLength);
    await handle.read(buf, 0, readLength, 0);
    await handle.close();
    handle = null;

    // MP3 way: find the APIC frame, read its size, then find the start of the image (JPEG or PNG signature).
    const apicIdx = buf.indexOf('APIC');
    if (apicIdx !== -1 && apicIdx + 10 < buf.length) {
      let frameSize = buf.readUInt32BE(apicIdx + 4);
      if (frameSize > 0 && frameSize < 1024 * 1024 * 10) {
        const frameData = buf.slice(apicIdx + 10, Math.min(buf.length, apicIdx + 10 + frameSize));
        const jpgIdx = frameData.indexOf(Buffer.from([0xFF, 0xD8, 0xFF]));
        const pngIdx = frameData.indexOf(Buffer.from([0x89, 0x50, 0x4E, 0x47]));
        let imgStart = -1;
        let mime = 'image/jpeg';
        if (jpgIdx !== -1 && (pngIdx === -1 || jpgIdx < pngIdx)) {
          imgStart = jpgIdx;
          mime = 'image/jpeg';
        } else if (pngIdx !== -1) {
          imgStart = pngIdx;
          mime = 'image/png';
        }
        if (imgStart !== -1) {
          const imgBuffer = frameData.slice(imgStart);
          return `data:${mime};base64,${imgBuffer.toString('base64')}`;
        }
      }
    }

    // M4A way: find 'covr' atom, then the 'data' atom inside it. The image starts 12 bytes after 'data'.
    const covrIdx = buf.indexOf('covr');
    if (covrIdx !== -1 && covrIdx + 24 < buf.length) {
      const dataIdx = buf.indexOf('data', covrIdx);
      if (dataIdx !== -1 && dataIdx + 16 < buf.length) {
        const atomSize = buf.readUInt32BE(dataIdx - 4);
        if (atomSize > 16 && atomSize < 1024 * 1024 * 10) {
          const imgBuffer = buf.slice(dataIdx + 12, Math.min(buf.length, dataIdx - 4 + atomSize));
          let mime = 'image/jpeg';
          if (imgBuffer[0] === 0x89 && imgBuffer[1] === 0x50) mime = 'image/png';
          return `data:${mime};base64,${imgBuffer.toString('base64')}`;
        }
      }
    }
    // The file was read without problems but has no cover.
    noCoverPaths.add(filePath);
  } catch (e) {
    // Close the file if an error happened before close (stops a file handle leak).
    if (handle !== null) { try { await handle.close(); } catch (err) { } }
  }
  return null;
}

// IPC: renderer sends a file path, gets the cover (data URL) or null.
ipcMain.handle('get-local-cover', async (event, filePath) => {
  return await extractLocalCover(filePath);
});

// ---- Playlist check (broken links and missing files) ----
// 'check-track' gets one track and answers { status }:
//   'ok'      = the song can be played
//   'broken'  = local file is missing, or the YouTube video is deleted / private
//   'unknown' = could not check (no internet, YouTube did not answer). The playlist checker does NOT delete these.
// YouTube: first a fast oEmbed request (200 = ok, 400/404 = video does not exist).
// 401/403 can mean "private" OR only "embedding is off" (such videos still play), so yt-dlp checks those again.

// Small GET request that only returns the HTTP status code (or 0 on a network error).
function getStatusCode(url) {
  return new Promise((resolve) => {
    const req = https.get(url, { agent: youtubeAgent, timeout: 10000 }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(0));
  });
}

// Asked only when a YouTube song cannot start. 0 = no answer at all = no internet.
ipcMain.handle('is-online', async () => (await getStatusCode('https://www.youtube.com/generate_204')) !== 0);

ipcMain.handle('check-track', async (event, track) => {
  if (!track || typeof track.url !== 'string') return { status: 'unknown' };
  if (track.type === 'local') {
    try {
      // The songs that come with the app have a path inside the app folder.
      const stat = await fs.promises.stat(path.resolve(__dirname, track.url));
      return { status: stat.isFile() ? 'ok' : 'broken' };
    } catch (e) {
      return { status: 'broken' };
    }
  }
  if (!isYouTubeUrl(track.url)) return { status: 'unknown' };
  const code = await getStatusCode('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(track.url));
  if (code === 200) return { status: 'ok' };
  if (code === 400 || code === 404) return { status: 'broken' };
  if (code === 401 || code === 403) return { status: await checkVideoWithYtDlp(track.url) };
  return { status: 'unknown' };
});

// ---- Playlist import (IPC) ----
// 'importer' does the work. getExecutablePath is given so it can find yt-dlp.
const importer = new PlaylistImporter(getExecutablePath);

// Check the link type: returns 'spotify' | 'youtube' | null.
ipcMain.handle('import-detect-platform', async (event, url) => {
  if (typeof url !== 'string') return null;
  return importer.detectPlatform(url);
});

// Read Spotify playlist songs (names only, no audio). Returns { success, tracks, title }.
ipcMain.handle('import-spotify-tracks', async (event, url) => {
  if (!isSafeHttpUrl(url)) return { success: false, error: 'Invalid URL' };
  try {
    const result = await importer.extractSpotifyTracks(url);
    if (Array.isArray(result)) {
      return { success: true, tracks: result, title: 'Spotify' };
    }
    return { success: true, tracks: result.tracks || [], title: result.title || 'Spotify', cover: result.cover || '' };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// Read a YouTube playlist, not streaming: waits until all songs are ready. Returns { success, tracks }.
ipcMain.handle('import-youtube-tracks', async (event, url) => {
  if (!isSafeHttpUrl(url)) return { success: false, error: 'Invalid URL' };
  try {
    const tracks = await importer.extractYouTubeTracks(url);
    return { success: true, tracks };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// The user cancelled the import: stop yt-dlp, so it does not keep working in the background.
ipcMain.on('import-cancel', () => {
  importer.cancelYouTubeImport();
});

// Match ONE Spotify song to a YouTube video (renderer calls this for every song in a loop).
// Uses searchYouTubeVideos (max 10 results) for the search. Returns { success, track } (track = null if not found).
ipcMain.handle('import-match-spotify', async (event, spotifyTrack) => {
  if (!spotifyTrack || typeof spotifyTrack !== 'object') return { success: false, error: 'Invalid track' };
  try {
    // A pasted song link has only the id: its name and artist are read first.
    if (!spotifyTrack.title) spotifyTrack = await importer.readSpotifyTrack(spotifyTrack.spotifyId);
    if (!spotifyTrack) return { success: false, error: 'Song not found' };
    const name = spotifyTrack.title + (spotifyTrack.artist ? ' - ' + spotifyTrack.artist : '');
    const matched = await importer.matchSpotifyTrackToYouTube(spotifyTrack, async (q) => {
      return await searchYouTubeVideos(q, 10);
    });
    return { success: !!matched, track: matched, name };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ---- Is there a new version of the app? ----
// 'app-version-check' -> { current, latest, isNewer }. latest = null when GitHub cannot be reached.
// 'open-release-page' -> opens the download page in the browser (a fixed address, nothing is installed by itself).
const REPO = 'halilkaandogan/kaaninhos-mp3';

function getLatestRelease() {
  return new Promise((resolve) => {
    const options = { headers: { 'User-Agent': 'kaaninhos-mp3' }, timeout: 10000 };
    const req = https.get('https://api.github.com/repos/' + REPO + '/releases/latest', options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const tag = String(JSON.parse(data).tag_name || '').replace(/^v/i, '');
          resolve(/^\d+(\.\d+)*$/.test(tag) ? tag : null);
        } catch (e) {
          resolve(null);
        }
      });
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

// '1.10.0' is newer than '1.9.3', so the parts are compared as numbers.
function isNewerVersion(latest, current) {
  const a = latest.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

ipcMain.handle('app-version-check', async () => {
  const current = app.getVersion();
  const latest = await getLatestRelease();
  return { current, latest, isNewer: latest !== null && isNewerVersion(latest, current) };
});

ipcMain.on('open-release-page', () => {
  shell.openExternal('https://github.com/' + REPO + '/releases/latest');
});

// Media keys of the keyboard. Taken only after the first song, so an app that was just opened
// does not take them from another player.
let mediaKeysOn = false;
function registerMediaKeys() {
  if (mediaKeysOn) return;
  mediaKeysOn = true;
  const keys = { MediaPlayPause: 'play-pause', MediaNextTrack: 'next', MediaPreviousTrack: 'prev' };
  Object.entries(keys).forEach(([key, action]) => {
    globalShortcut.register(key, () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('global-shortcut-' + action);
    });
  });
}

// ---- Discord status ("Listening to kaaninho's mp3") ----
// Talks to the Discord app on this computer through its local pipe (no library). Nothing is sent while the choice is OFF.
// A message = 4 bytes type + 4 bytes length + JSON. Types: 0 = hello, 1 = normal, 2 = close, 3 = ping, 4 = pong.
const DISCORD_APP_ID = '1587072592970518690'; // from discord.com/developers, not a secret
const APP_STARTED_AT = Date.now();
let discordOn = false;      // settings panel > APP > DISCORD STATUS
let discordSong = null;     // what the profile should show (null = nothing)
let discordShown = 'null';  // what Discord has now
let discordSocket = null;   // the open pipe (null = not connected)
let discordReady = false;   // Discord answered the hello
let discordSentAt = 0;
let discordTimer = null;    // next send, or next try to connect

function writeDiscord(type, data) {
  const body = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(type, 0);
  head.writeInt32LE(body.length, 4);
  discordSocket.write(Buffer.concat([head, body]));
}

// Closing the pipe also removes the status from the profile.
function closeDiscord() {
  const socket = discordSocket;
  discordSocket = null;
  discordReady = false;
  discordShown = 'null';
  if (socket) socket.destroy();
}

// Discord uses one of the pipes 0..9, so they are tried one after the other.
function connectDiscord(number) {
  const socket = net.connect('\\\\?\\pipe\\discord-ipc-' + number);
  let opened = false;
  let data = Buffer.alloc(0);
  discordSocket = socket;
  socket.on('connect', () => {
    if (discordSocket !== socket) return;
    opened = true;
    writeDiscord(0, { v: 1, client_id: DISCORD_APP_ID });
  });
  socket.on('data', (chunk) => {
    data = Buffer.concat([data, chunk]);
    while (discordSocket === socket && data.length >= 8 && data.length >= 8 + data.readInt32LE(4)) {
      const type = data.readInt32LE(0);
      const end = 8 + data.readInt32LE(4);
      let message = {};
      try { message = JSON.parse(data.slice(8, end).toString('utf8')); } catch (e) { }
      data = data.slice(end);
      if (type === 3) writeDiscord(4, message);
      else if (message.evt === 'READY') { discordReady = true; updateDiscord(); }
      else if (message.evt === 'ERROR') console.error('Discord:', message.data && message.data.message);
    }
  });
  socket.on('error', () => { }); // 'close' comes after it
  socket.on('close', () => {
    if (discordSocket !== socket) return; // closed by us
    closeDiscord();
    if (!opened && number < 9) connectDiscord(number + 1);
    else discordTimer = setTimeout(updateDiscord, 30000); // Discord is not open: try again later
  });
}

function updateDiscord() {
  clearTimeout(discordTimer);
  if (!discordOn) return closeDiscord();
  if (!discordSocket) { if (discordSong) connectDiscord(0); return; }
  // Discord takes about 5 changes in 20 seconds. The short wait also skips the pause between two songs.
  if (discordReady) discordTimer = setTimeout(sendDiscordSong, Math.max(500, discordSentAt + 4000 - Date.now()));
}

function sendDiscordSong() {
  const text = JSON.stringify(discordSong);
  if (!discordReady || text === discordShown) return;
  const song = discordSong;
  const page = 'https://github.com/' + REPO;
  const activity = song ? {
    type: 2, // 2 = "Listening to"
    details: song.details.slice(0, 128).padEnd(2, '\u200b'), // Discord wants 2 letters or more
    state: song.state ? song.state.slice(0, 128).padEnd(2, '\u200b') : undefined,
    // start + end = a time bar. Radio has only a start: how long the app is open.
    timestamps: { start: song.radio ? APP_STARTED_AT : song.start, end: song.end || undefined },
    // The cover of the song, else the picture uploaded to the Discord app. (A large_text would be shown as a third line.)
    // The cover of the song with our logo in its corner, else only the logo. A click on the cover opens the page.
    assets: { large_image: song.image || 'icon', large_url: page, small_image: song.image ? 'icon' : undefined },
    buttons: [{ label: "kaaninho's mp3 on GitHub", url: page }]
  } : undefined; // no activity = remove the status
  writeDiscord(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(Date.now()) });
  discordShown = text;
  discordSentAt = Date.now();
}

// Discord can only show a picture from the internet. A YouTube thumbnail is changed to the size without black bars.
function discordImage(address) {
  if (typeof address !== 'string' || !address.startsWith('https://')) return '';
  const video = address.match(/ytimg\.com\/vi(?:_webp)?\/([\w-]{11})\//);
  if (video) return 'https://i.ytimg.com/vi/' + video[1] + '/mqdefault.jpg';
  return address.length <= 256 ? address : ''; // a longer address is refused
}

// Called for every 'player-state' (about 1 per second). Discord gets a message only for a new song, pause or jump.
function setDiscordSong(state) {
  let song = null;
  if (state.playing === true) {
    const radio = state.radio === true;
    // A name with " - " is shown in two lines, in the same order as in the app. A station name stays in one piece.
    const cut = radio ? -1 : state.title.indexOf(' - ');
    const start = Date.now() - Math.round((Number(state.position) || 0) * 1000);
    const length = Math.round((Number(state.length) || 0) * 1000);
    song = {
      details: cut > 0 ? state.title.slice(0, cut) : state.title,
      state: radio ? 'Live radio' : cut > 0 ? state.title.slice(cut + 3) : '',
      radio,
      image: discordImage(state.art),
      start,
      end: length > 0 && Number.isFinite(length) ? start + length : 0
    };
  }
  const old = discordSong;
  const same = old && song && old.details === song.details && old.state === song.state && old.radio === song.radio && old.image === song.image &&
    (song.radio || (Math.abs(old.start - song.start) < 3000 && Math.abs(old.end - song.end) < 3000));
  if (same || (!old && !song)) return;
  discordSong = song;
  if (discordOn) updateDiscord();
}

ipcMain.on('set-discord', (event, on) => {
  discordOn = on === true;
  updateDiscord();
});

// The renderer says which song plays, how far it is and if it is paused (end of renderer.js).
ipcMain.on('player-cover', (event, src) => setCover(src));

ipcMain.on('player-state', (event, state) => {
  if (!state || typeof state.title !== 'string') return;
  setPlayerState(state);
  setDiscordSong(state);
  if (state.playing === true) registerMediaKeys(); // the song of the last time is only shown, it does not take them
});

// ---- Only one copy of the app ----
// Two copies would both write playlists.json (one can delete the songs of the other)
// and the second copy cannot get the global shortcuts. So if the app is opened again,
// the new copy closes and the window of the first copy comes to the front.
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showWindow();
  });
}

// ---- App start ----
// When Electron is ready: make the window, then prepare yt-dlp.
app.whenReady().then(() => {
  if (!gotSingleLock) return;
  // Same id as "appId" in package.json. Windows uses it for the taskbar button, so it shows our icon (not the Electron one).
  app.setAppUserModelId('com.kaaninho.mp3');
  createWindow();

  prepareYtDlp();


  // macOS: click on the dock icon and there is no window -> make a new one.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// Close the app when all windows are closed (but not on macOS, apps stay open there).
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Remove all global shortcuts when the app closes (important, or they can stay blocked).
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});