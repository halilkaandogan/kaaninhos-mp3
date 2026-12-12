// main.js
// MAIN PROCESS of the Electron app (runs in Node.js, not in the browser).
// Jobs of this file:
//   1) make the app window (frameless + transparent, the size follows the UI size choice in the settings panel)
//   2) global keyboard shortcuts (work even when another app/game is open)
//   3) talk with the renderer (renderer.js) using IPC (ipcMain.on / ipcMain.handle)
//   4) search YouTube and get the audio stream link with yt-dlp
//   5) read cover images from local mp3 files
//   6) import playlists (uses src/js/playlistImporter.js)
//   7) keep yt-dlp updated (one check per day)
// The renderer side is: index.html + renderer.js + audioManager.js + playlist.js + game.js
//
// Empty fake File class. Some libraries look for a global File, and it can be missing
// in the Node version of Electron. This stops errors at start.
global.File = class File { };

// ---- Imports ----
const { app, BrowserWindow, ipcMain, screen, globalShortcut, shell } = require('electron');
const path = require('path');
const https = require('https');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
// Playlist import logic (YouTube/Spotify). It is in src/js/. Created later as 'importer'.
const PlaylistImporter = require('./src/js/playlistImporter');

// ---- yt-dlp setup ----
// yt-dlp = the tool that gives us the audio link from YouTube. File name depends on the OS.
const isWin = process.platform === 'win32';
const YT_DLP_NAME = isWin ? 'yt-dlp.exe' : 'yt-dlp';
// userData = Electron folder for app data (playlists.json is saved here too, see playlist.js).
// We copy yt-dlp here, so it can update itself (the install folder is often read-only).
const USER_DATA_PATH = app.getPath('userData');
const YT_DLP_TARGET_PATH = path.join(USER_DATA_PATH, YT_DLP_NAME);
// Time of the last yt-dlp update check (auto update at start, and the update button in the settings).
const UPDATE_CHECK_FILE = path.join(USER_DATA_PATH, 'last_update_check.json');

// ---- Stream link cache ----
// YouTube audio links expire. We keep them in memory for 1 hour, so the same song starts fast.
// Format: streamCache[videoUrl] = { url: directAudioUrl, time: savedTimeMs }
const streamCache = {};
// CACHE_EXPIRY = 1 hour in milliseconds. MAX_CACHE_SIZE = max 20 songs in the cache.
const CACHE_EXPIRY = 3600000;
const MAX_CACHE_SIZE = 20;

// Save a stream link to the cache. If the cache is full (20), delete the OLDEST one first.
function addToCache(videoUrl, streamUrl) {
  const keys = Object.keys(streamCache);
  if (keys.length >= MAX_CACHE_SIZE) {
    let oldestKey = keys[0];
    let oldestTime = streamCache[oldestKey].time;
    for (let i = 1; i < keys.length; i++) {
      if (streamCache[keys[i]].time < oldestTime) {
        oldestTime = streamCache[keys[i]].time;
        oldestKey = keys[i];
      }
    }
    delete streamCache[oldestKey];
  }
  streamCache[videoUrl] = { url: streamUrl, time: Date.now() };
}

// Check that a value is a safe http(s) URL string.
// Without this check, a bad URL could be used as a yt-dlp option or in a shell command.
function isSafeHttpUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch (e) {
    return false;
  }
}

// Only allow real YouTube links for the stream request.
function isYouTubeUrl(value) {
  if (!isSafeHttpUrl(value)) return false;
  const host = new URL(value).hostname.toLowerCase();
  return host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com');
}

// Only read cover art from audio files, never from any random file.
const COVER_EXTENSIONS = ['.mp3', '.m4a', '.mp4', '.aac'];

// Find where yt-dlp is. Order (first one that exists wins):
//   1) userData folder (the copy that can auto-update)  2) packaged app resources folder
//   3) next to main.js (dev mode)  4) just 'yt-dlp' from the system PATH
// Also used as getYtDlpPath for PlaylistImporter.
function getExecutablePath() {
  if (fs.existsSync(YT_DLP_TARGET_PATH)) return YT_DLP_TARGET_PATH;
  const packagedPath = path.join(process.resourcesPath, YT_DLP_NAME);
  if (app.isPackaged && fs.existsSync(packagedPath)) return packagedPath;
  const localPath = path.join(__dirname, YT_DLP_NAME);
  if (fs.existsSync(localPath)) return localPath;
  return 'yt-dlp';
}

// ---- User scale choice (settings panel > UI SIZE) ----
// uiScalePref = a number like 1.05 (1 = 100%). The user changes it with the + and - buttons in the settings panel.
// It is saved in settings.json in the userData folder, and main.js reads it BEFORE the window is made,
// so the app opens in the right size. Base window size: 545 = normal height, 635 = widest layout (with the side panel open).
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
  const fit = Math.min((workArea.height * 0.95) / 545, (workArea.width * 0.95) / 635);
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

// Seconds -> text. 75 -> '1:15', 3725 -> '1:02:05'. Used for yt-dlp search results.
function formatDurationSec(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return m + ':' + String(s).padStart(2, '0');
}

// ---- YouTube search ----
// Way 1 (fast): download the YouTube search page and read the JSON 'ytInitialData' inside it.
// WARNING: this is scraping. If YouTube changes the page, it will reject (not found) and
// searchYouTubeVideos() will use yt-dlp as a backup.
// Returns [{ title, timestamp, channel, views, videoId, thumbnail, url }], max "limit" videos.
// timestamp = text like "3:45". views = number. Timeout = 10 seconds.
// keepAlive = the connection to YouTube stays open and the next search uses it again
// (no new TLS handshake for every search, this helps a lot in the Spotify import with many searches).
const youtubeAgent = new https.Agent({ keepAlive: true, maxSockets: 6 });

function searchYouTubeDirect(query, limit = 15) {
  return new Promise((resolve, reject) => {
    const searchUrl = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query) + '&hl=en&gl=US';
    const req = https.get(searchUrl, {
      agent: youtubeAgent,
      maxHeaderSize: 131072,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html'
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      let data = '';
      res.on('data', chunk => {
        data += chunk;
        // Stop if the page is too big (more than 5 MB) to save memory.
        if (data.length > 5 * 1024 * 1024) req.destroy(new Error('Response too large'));
      });
      res.on('end', () => {
        try {
          // find the big JSON in the page (two different formats)
          const match = data.match(/var ytInitialData = (\{.*?\});<\/script>/) || data.match(/window\["ytInitialData"\] = (\{.*?\});/);
          if (!match) {
            reject(new Error('ytInitialData not found'));
            return;
          }
          const json = JSON.parse(match[1]);
          // go through the result sections, take only normal videos (videoRenderer), skip ads/shorts/playlists
          const contents = json?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
          const videos = [];
          for (const section of contents) {
            const items = section?.itemSectionRenderer?.contents || [];
            for (const item of items) {
              const v = item.videoRenderer;
              if (!v || !v.videoId) continue;
              const title = v.title?.runs?.map(r => r.text).join('') || v.title?.simpleText || '';
              const timestamp = v.lengthText?.simpleText || '';
              const channel = v.ownerText?.runs?.map(r => r.text).join('') || '';
              const viewText = v.viewCountText?.simpleText || v.shortViewCountText?.simpleText || '';
              const views = parseInt(String(viewText).replace(/[^0-9]/g, ''), 10) || 0;
              const thumbs = v.thumbnail?.thumbnails || [];
              const thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url : 'https://i.ytimg.com/vi/' + v.videoId + '/hqdefault.jpg';
              videos.push({
                title,
                timestamp,
                channel,
                views,
                videoId: v.videoId,
                thumbnail,
                url: 'https://www.youtube.com/watch?v=' + v.videoId
              });
              if (videos.length >= limit) break;
            }
            if (videos.length >= limit) break;
          }
          resolve(videos);
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error('Timeout'));
    });
  });
}

// Way 2 (backup, slower): ask yt-dlp for a search ('ytsearchN:query').
// Note: this result has NO 'channel' and NO 'views' fields.
// (the scoring in playlistImporter.js uses them, so Spotify matching is a little worse with this backup.)
// Never rejects: on error it returns an empty array.
function searchYouTubeViaYtDlp(query, limit = 15) {
  return new Promise((resolve) => {
    const ytDlpPath = getExecutablePath();
    const args = ['--flat-playlist', '--dump-json', '--no-warnings', 'ytsearch' + limit + ':' + query];
    // (spawn does not use a shell, so the query cannot run commands.)
    const child = spawn(ytDlpPath, args, { windowsHide: true });
    // Stop yt-dlp if it takes more than 20 seconds, so the search does not hang forever.
    const killTimer = setTimeout(() => { try { child.kill(); } catch (e) { } }, 20000);
    let stdout = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.on('close', () => {
      clearTimeout(killTimer);
      const videos = [];
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try {
          const info = JSON.parse(line);
          if (!info.id) continue;
          videos.push({
            title: info.title || info.fulltitle || 'Unknown',
            timestamp: info.duration ? formatDurationSec(info.duration) : '',
            videoId: info.id,
            thumbnail: info.thumbnail || info.thumbnails?.[0]?.url || 'https://i.ytimg.com/vi/' + info.id + '/hqdefault.jpg',
            url: 'https://www.youtube.com/watch?v=' + info.id
          });
        } catch (e) { }
      }
      resolve(videos);
    });
    child.on('error', () => { clearTimeout(killTimer); resolve([]); });
  });
}

// Search YouTube. Try the direct way first. If it fails or gives nothing, use yt-dlp.
async function searchYouTubeVideos(query, limit = 15) {
  // Query must be a normal, short string.
  if (typeof query !== 'string' || !query.trim() || query.length > 200) return [];
  try {
    const videos = await searchYouTubeDirect(query, limit);
    if (videos && videos.length > 0) return videos;
  } catch (e) { }
  return await searchYouTubeViaYtDlp(query, limit);
}

// IPC: renderer search box -> list of 15 videos. Returns [] on error.
ipcMain.handle('yt-search-list', async (event, query) => {
  try {
    return await searchYouTubeVideos(query, 15);
  } catch (e) {
    return [];
  }
});

// IPC: get the real audio URL of a YouTube video, so audioManager can play it.
//   forceRefresh = true -> ignore the cache (used when an old link stopped working)
// 'yt-dlp -f bestaudio -g' prints the direct link of the best audio. We take the last line that starts with http.
// Returns { success: true, url } or { success: false, error }.
ipcMain.handle('yt-get-stream', async (event, videoUrl, forceRefresh = false) => {
  // Only YouTube links are allowed.
  if (!isYouTubeUrl(videoUrl)) {
    return { success: false, error: "Invalid link." };
  }
  const now = Date.now();
  if (!forceRefresh && streamCache[videoUrl] && now - streamCache[videoUrl].time < CACHE_EXPIRY) {
    return { success: true, url: streamCache[videoUrl].url };
  }
  if (forceRefresh) {
    delete streamCache[videoUrl];
  }

  // The same song is already asked (for example the preload of the next song is still running and the user
  // presses next): wait for that answer, do not start a second yt-dlp.
  const key = videoUrl + (forceRefresh ? '|refresh' : '');
  if (streamRequests.has(key)) return streamRequests.get(key);
  const request = getStreamWithYtDlp(videoUrl);
  streamRequests.set(key, request);
  try {
    return await request;
  } finally {
    streamRequests.delete(key);
  }
});

// Stream requests that are running now. key = video url (+ '|refresh'), value = the Promise of the answer.
const streamRequests = new Map();

// Ask yt-dlp for the direct audio link. Returns { success, url } or { success: false, error }.
function getStreamWithYtDlp(videoUrl) {
  const ytDlpExecutable = getExecutablePath();
  // execFile does not use a shell, so the URL cannot run extra commands (command injection).
  // '--' tells yt-dlp that the next value is a URL, not an option.
  const args = ['-f', 'bestaudio', '-g', '--no-playlist', '--', videoUrl];

  return new Promise((resolve) => {
    execFile(ytDlpExecutable, args, { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        resolve({ success: false, error: "Could not get the audio link." });
        return;
      }
      const lines = stdout.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const streamUrl = lines.reverse().find(l => l.startsWith('http'));
      if (streamUrl) {
        addToCache(videoUrl, streamUrl);
        resolve({ success: true, url: streamUrl });
      } else {
        resolve({ success: false, error: "No audio link found." });
      }
    });
  });
}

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

// Ask yt-dlp if the video can be played. Does not download anything.
function checkVideoWithYtDlp(videoUrl) {
  return new Promise((resolve) => {
    const args = ['--skip-download', '--no-warnings', '--no-playlist', '--print', 'id', '--', videoUrl];
    execFile(getExecutablePath(), args, { windowsHide: true, timeout: 30000 }, (error, stdout, stderr) => {
      if (!error) { resolve('ok'); return; }
      // These yt-dlp messages mean the video is really gone. Any other error = we do not know.
      const text = String(stderr || '').toLowerCase();
      const gone = ['private video', 'video unavailable', 'has been removed', 'account associated', 'terminated', 'does not exist'];
      resolve(gone.some(w => text.includes(w)) ? 'broken' : 'unknown');
    });
  });
}

ipcMain.handle('check-track', async (event, track) => {
  if (!track || typeof track.url !== 'string') return { status: 'unknown' };
  if (track.type === 'local') {
    try {
      const stat = await fs.promises.stat(track.url);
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
    return { success: true, tracks: result.tracks || [], title: result.title || 'Spotify' };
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
    const matched = await importer.matchSpotifyTrackToYouTube(spotifyTrack, async (q) => {
      return await searchYouTubeVideos(q, 10);
    });
    return { success: !!matched, track: matched };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ---- yt-dlp version and update (settings panel > APP page) ----
// 'ytdlp-version' -> the version text of yt-dlp (like "2025.01.15"), or null if yt-dlp cannot run.
// 'ytdlp-update'  -> runs 'yt-dlp -U' and waits for it. Returns { success, status, version, error }:
//   status 'updated' = a new version was installed, 'latest' = it was already the newest version.
// Only one update runs at a time (a second click gets the answer of the running one).
function getYtDlpVersion() {
  return new Promise((resolve) => {
    execFile(getExecutablePath(), ['--version'], { windowsHide: true, timeout: 15000 }, (error, stdout) => {
      const version = String(stdout || '').trim().split(/\r?\n/)[0];
      resolve(error || !version ? null : version);
    });
  });
}

function updateYtDlp() {
  return new Promise((resolve) => {
    execFile(getExecutablePath(), ['-U'], { windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024 }, async (error, stdout, stderr) => {
      const output = String(stdout || '') + '\n' + String(stderr || '');
      const text = output.toLowerCase();
      const version = await getYtDlpVersion();
      if (text.includes('is up to date')) {
        resolve({ success: true, status: 'latest', version });
      } else if (text.includes('updated yt-dlp')) {
        // The daily auto update at start (see app.whenReady) does not need to run again today.
        try { fs.writeFileSync(UPDATE_CHECK_FILE, JSON.stringify({ lastCheck: Date.now() })); } catch (e) { }
        resolve({ success: true, status: 'updated', version });
      } else {
        // Show the first ERROR line of yt-dlp (for example "Unable to write to ..."), so the user knows why.
        const errorLine = output.split(/\r?\n/).find(l => l.startsWith('ERROR:'));
        resolve({ success: false, version, error: errorLine ? errorLine.slice(0, 140) : 'Update failed.' });
      }
    });
  });
}

ipcMain.handle('ytdlp-version', () => getYtDlpVersion());

let ytDlpUpdateRequest = null;
ipcMain.handle('ytdlp-update', () => {
  if (!ytDlpUpdateRequest) {
    ytDlpUpdateRequest = updateYtDlp().finally(() => { ytDlpUpdateRequest = null; });
  }
  return ytDlpUpdateRequest;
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

// ---- Only one copy of the app ----
// Two copies would both write playlists.json (one can delete the songs of the other)
// and the second copy cannot get the global shortcuts. So if the app is opened again,
// the new copy closes and the window of the first copy comes to the front.
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

// ---- App start ----
// When Electron is ready: make the window, then prepare yt-dlp.
app.whenReady().then(() => {
  if (!gotSingleLock) return;
  // Same id as "appId" in package.json. Windows uses it for the taskbar button, so it shows our icon (not the Electron one).
  app.setAppUserModelId('com.kaaninho.mp3');
  createWindow();

  try {
    // Where the original yt-dlp file is: resources folder (built app) or project folder (dev).
    const sourcePath = app.isPackaged
      ? path.join(process.resourcesPath, YT_DLP_NAME)
      : path.join(__dirname, YT_DLP_NAME);

    // First start: copy yt-dlp to the userData folder (so it can be updated there).
    if (!fs.existsSync(YT_DLP_TARGET_PATH)) {
      if (fs.existsSync(sourcePath)) {
        fs.copyFileSync(sourcePath, YT_DLP_TARGET_PATH);
      }
    }

    // Use the userData copy if it exists, if not use the original.
    const execPath = fs.existsSync(YT_DLP_TARGET_PATH) ? YT_DLP_TARGET_PATH : (fs.existsSync(sourcePath) ? sourcePath : null);
    if (execPath) {
      // Auto update of yt-dlp (it breaks often when YouTube changes, so we update it).
      // Only once every 24 hours (time is saved in last_update_check.json). The user can also update by hand
      // in the settings panel (APP page, see 'ytdlp-update').
      let shouldCheck = true;
      try {
        if (fs.existsSync(UPDATE_CHECK_FILE)) {
          const data = JSON.parse(fs.readFileSync(UPDATE_CHECK_FILE, 'utf8'));
          // 86400000 ms = 24 hours
          if (Date.now() - data.lastCheck < 86400000) {
            shouldCheck = false;
          }
        }
      } catch (e) { }

      // Run 'yt-dlp -U' 20 seconds after start, in the background (detached), so the app start is not slow.
      // The time is saved BEFORE the update, so a failed update does not run every start.
      if (shouldCheck) {
        setTimeout(() => {
          try {
            fs.writeFileSync(UPDATE_CHECK_FILE, JSON.stringify({ lastCheck: Date.now() }));
            const updateProcess = spawn(execPath, ['-U'], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true
            });
            updateProcess.unref();
          } catch (e) { }
        }, 20000);
      }
    }

  } catch (err) {
  }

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