// main.js
// MAIN PROCESS of the app (Node.js, not the browser).
// It makes the window, the global shortcuts and the media keys, answers the renderer (IPC),
// reads covers of local mp3 files and shows the song on Discord (only if the user turns it on).
// YouTube and yt-dlp: src/js/ytdlp.js. Playlist import: src/js/playlistImporter.js.
// Taskbar buttons and the widget: src/js/taskbar.js (+ widget.html).
//
// Empty fake File class: some libraries look for a global File, and the Node of Electron may not have it.
global.File = class File { };

// No Windows media panel: without this, Chromium shows every playing song there (as "unknown app").
// The media keys of the keyboard are registered below instead.
require('electron').app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');

const { app, BrowserWindow, ipcMain, screen, globalShortcut, shell } = require('electron');
const path = require('path');
const https = require('https');
const fs = require('fs');
const net = require('net');
const PlaylistImporter = require('./src/js/playlistImporter');

const { prepareYtDlp, getExecutablePath, searchYouTubeVideos, youtubeAgent,
  isSafeHttpUrl } = require('./src/js/ytdlp');
const { attachTaskbar, setCover, setPlayerState, showWindow, resetWidget } = require('./src/js/taskbar');

// userData = the folder for app data (playlists.json and settings.json).
const USER_DATA_PATH = app.getPath('userData');

// Only read cover art from audio files, never from any random file.
const COVER_EXTENSIONS = ['.mp3', '.m4a', '.mp4', '.aac'];

// ---- UI size (settings panel > UI SIZE) ----
// uiScalePref: 1 = 100%. It is kept in settings.json and read before the window is made, so the app
// opens in the right size. 545 and 635 in resolveScale are the biggest height and width of the window
// (with a side panel open), change them if the window size changes.
const SETTINGS_FILE = path.join(USER_DATA_PATH, 'settings.json');
const UI_SCALE_MIN = 0.85;
const UI_SCALE_MAX = 1.15;
let uiScalePref = 1;

function loadUiScalePref() {
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const v = saved && saved.uiScale;
    // A saved number outside the allowed range is moved to the nearest allowed one.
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

// uiScale = current scale. currentBaseW/H = window size without scale (340x545 at start).
let uiScale = 1;
// Mini Player: where the main window was before it opened, and where the Mini Player was put (see 'resize-window').
let mainBoundsBeforePip = null;
let pipEnterPos = null;
let currentBaseW = 340;
let currentBaseH = 545;

// The main window (the widget is a second window, so "the first window" is not always this one).
let mainWindow = null;

function createWindow() {
  loadUiScalePref();
  uiScale = resolveScale(screen.getPrimaryDisplay());
  currentBaseW = 340;
  currentBaseH = 545;

  // No Windows title bar (the app draws its own) and no resizing by hand: the app does it ('resize-window').
  const win = new BrowserWindow({
    width: Math.round(currentBaseW * uiScale),
    height: Math.round(currentBaseH * uiScale),
    minWidth: Math.round(210 * uiScale),
    minHeight: Math.round(246 * uiScale),
    frame: false,
    transparent: true,
    resizable: false,
    // The window opens only when the page is ready ('page-ready' below). Without this, Windows can show
    // the Electron icon for a moment.
    show: false,
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    // nodeIntegration and no contextIsolation: the page files can use require() (playlist.js uses fs).
    // webSecurity off: audio streams from other domains can be read.
    // WARNING: not safe if the app ever loads a remote page. It loads only local files.
    // zoomFactor zooms the whole UI, so CSS pixels stay the same on small screens.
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

  // The page process can die (a crash inside Chromium). The window would stay empty, so the page is loaded again.
  // The reason is written to crash.log in the data folder.
  let lastCrash = 0;
  win.webContents.on('render-process-gone', (event, details) => {
    if (details.reason === 'clean-exit' || win.isDestroyed()) return;
    const line = new Date().toISOString() + ' ' + details.reason + ' ' + details.exitCode + '\n';
    try { fs.appendFileSync(path.join(USER_DATA_PATH, 'crash.log'), line); } catch (e) { }
    if (Date.now() - lastCrash > 10000) win.reload(); // not again and again
    lastCrash = Date.now();
  });

  // 'page-ready' = the saved view and colors are used (views.js sends it). 'ready-to-show' is too early:
  // the window opened in the BASIC look and changed to MP3 a moment later.
  ipcMain.once('page-ready', () => win.show());
  // If 'page-ready' never comes (a load error), the window is shown after 4 seconds.
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 4000);
  win.loadFile('index.html');

  // Set the zoom again after load, because Electron can reset it.
  win.webContents.on('dom-ready', () => {
    win.webContents.setZoomFactor(uiScale);
  });

  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(uiScale);
  });

  // Use a new UI size (settings panel, or another screen): zoom, minimum size and size. The window keeps
  // its top-left place, but is moved back if it would go out of the screen.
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
  ipcMain.on('get-ui-scale', (event) => {
    event.returnValue = uiScale;
  });

  ipcMain.on('minimize-app', () => {
    win.minimize();
  });

  // 'resize-window' (Mini Player, side panels, views).
  //   width, height = base size (without scale). isPhysicalSize = they are real pixels.
  //   centerOnCurrent = grow / shrink around the center, not from the top-left corner.
  //   anchor 'pip-enter' = the Mini Player opens with its expand button on the place of the Mini Player
  //   button (shift = how far the window moves, from miniPlayer.js). 'pip-exit' = back to the old place,
  //   or the same shift back if the Mini Player was moved.
  // The window is resizable only for a moment: setBounds does not work well on a window that is not.
  ipcMain.on('resize-window', (event, width, height, centerOnCurrent = false, isPhysicalSize = false, anchor = null, shift = null) => {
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

    const shiftX = Math.round((shift?.x || 0) * uiScale);
    const shiftY = Math.round((shift?.y || 0) * uiScale);
    if (anchor === 'pip-enter') {
      mainBoundsBeforePip = win.getBounds();
      newX = currentX + shiftX;
      newY = currentY + shiftY;
    } else if (anchor === 'pip-exit') {
      if (mainBoundsBeforePip && pipEnterPos && currentX === pipEnterPos.x && currentY === pipEnterPos.y) {
        newX = mainBoundsBeforePip.x;
        newY = mainBoundsBeforePip.y;
      } else {
        newX = currentX - shiftX;
        newY = currentY - shiftY;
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
    // The new size is ready (miniPlayer.js waits for this).
    if (!event.sender.isDestroyed()) event.sender.send('window-resized');
  });

  // Fast resize while the Mini Player corner is dragged (miniPlayer.js). 'resize-window' does too much for
  // every step, so the window is made resizable once and then only setBounds is called (real pixels).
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

  // 'screen-saver' level = the Mini Player also stays above most games.
  ipcMain.on('set-always-on-top', (event, flag) => {
    win.setAlwaysOnTop(flag === true, 'screen-saver');
  });

  ipcMain.on('get-user-data-path', (event) => {
    event.returnValue = USER_DATA_PATH;
  });

  // ---- Global shortcuts (also work when the app is not focused) ----
  // Alt+Right = next, Alt+Left = previous, Alt+P = play / pause. renderer.js does the work.
  globalShortcut.register('Alt+Right', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-next');
  });

  globalShortcut.register('Alt+Left', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-prev');
  });

  globalShortcut.register('Alt+P', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-play-pause');
  });

  // Keyboards write '+' in different ways, so more than one key is registered (register can throw).
  const volUpKeys = ['Alt+=', 'Alt+Plus', 'Alt+numadd'];
  volUpKeys.forEach(key => {
    try {
      globalShortcut.register(key, () => {
        if (!win.isDestroyed()) win.webContents.send('global-shortcut-vol-up');
      });
    } catch (e) { }
  });

  const volDownKeys = ['Alt+-', 'Alt+numsub'];
  volDownKeys.forEach(key => {
    try {
      globalShortcut.register(key, () => {
        if (!win.isDestroyed()) win.webContents.send('global-shortcut-vol-down');
      });
    } catch (e) { }
  });
}

// Cover of a local audio file, without a library: the first 4 MB are read and searched
// (MP3: the 'APIC' frame, M4A / MP4: the 'covr' atom). Returns a data URL or null, so some files
// show no cover. Files without a cover are remembered and not read again at every play.
const noCoverPaths = new Set();

async function extractLocalCover(filePath) {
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

    // MP3: after 'APIC' comes the frame size, then the picture (found by its JPEG / PNG first bytes).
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

    // M4A: 'covr', then 'data' inside it. The picture starts 12 bytes after 'data'.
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
    // Close the file after an error too.
    if (handle !== null) { try { await handle.close(); } catch (err) { } }
  }
  return null;
}

ipcMain.handle('get-local-cover', async (event, filePath) => {
  return await extractLocalCover(filePath);
});

// ---- Internet and local files ----
// Only the HTTP status code of a small request (0 = network error).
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

// Is a song of the computer still there? (renderer.js, when there is no internet)
ipcMain.handle('file-exists', async (event, filePath) => {
  if (typeof filePath !== 'string') return false;
  try {
    // The songs that come with the app have a path inside the app folder.
    return (await fs.promises.stat(path.resolve(__dirname, filePath))).isFile();
  } catch (e) {
    return false;
  }
});

// ---- Playlist import ----
const importer = new PlaylistImporter(getExecutablePath);

ipcMain.handle('import-detect-platform', async (event, url) => {
  if (typeof url !== 'string') return null;
  return importer.detectPlatform(url);
});

// Song names of a Spotify playlist (Spotify gives no audio).
ipcMain.handle('import-spotify-tracks', async (event, url) => {
  if (!isSafeHttpUrl(url)) return { success: false, error: 'Invalid URL' };
  try {
    const result = await importer.extractSpotifyTracks(url);
    if (Array.isArray(result)) {
      return { success: true, tracks: result, title: 'Spotify' };
    }
    return { success: true, tracks: result.tracks || [], title: result.title || 'Spotify', cover: result.cover || '', onlyFirst: !!result.onlyFirst };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// Waits until yt-dlp has read the whole playlist.
ipcMain.handle('import-youtube-tracks', async (event, url, jobId) => {
  if (!isSafeHttpUrl(url)) return { success: false, error: 'Invalid URL' };
  try {
    const tracks = await importer.extractYouTubeTracks(url, jobId);
    return { success: true, tracks };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// The import was cancelled: stop yt-dlp too (one job, or all without a jobId).
ipcMain.on('import-cancel', (event, jobId) => {
  importer.cancelYouTubeImport(jobId);
});

// Name of a Spotify song that came with its id only (null = not read).
ipcMain.handle('import-read-spotify', (event, spotifyId) => importer.fetchSpotifyTrack(spotifyId));

// The YouTube video of one Spotify song (track = null: not found).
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

// ---- Is there a new version of the app? ----
// DOWNLOAD in the settings only opens the release page, nothing is installed by itself.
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
    // The member list shows the song name, not the app name: it is the first line (2), but the second one (1)
    // for a radio song, because a station sends "Artist - Song".
    status_display_type: song.songBelow ? 1 : 2,
    details: song.details.slice(0, 128).padEnd(2, '\u200b'), // Discord wants 2 letters or more
    state: song.state ? song.state.slice(0, 128).padEnd(2, '\u200b') : undefined,
    // start + end = a time bar. Radio has only a start: how long the app is open.
    timestamps: { start: song.radio ? APP_STARTED_AT : song.start, end: song.end || undefined },
    // The cover of the song. Without one (a radio station): our logo, uploaded to the Discord app with the name "icon".
    // A click on the picture opens the page. large_text is the third line, only used for the station of a radio song.
    assets: { large_image: song.image || 'icon', large_url: page,
      large_text: song.station ? ('📻 ' + song.station).slice(0, 128) : undefined }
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
    // A station that sends the song name is shown like a song, with the station as the third line.
    const station = radio && typeof state.song === 'string' && state.song ? state.title : '';
    const name = station ? state.song : state.title;
    const cut = radio && !station ? -1 : name.indexOf(' - ');
    const start = Date.now() - Math.round((Number(state.position) || 0) * 1000);
    const length = Math.round((Number(state.length) || 0) * 1000);
    song = {
      details: cut > 0 ? name.slice(0, cut) : name,
      state: cut > 0 ? name.slice(cut + 3) : radio ? '📻 Live radio' : '',
      songBelow: radio && cut > 0, // a station sends "Artist - Song"
      station,
      radio,
      image: discordImage(state.art),
      start,
      end: length > 0 && Number.isFinite(length) ? start + length : 0
    };
  }
  const old = discordSong;
  const same = old && song && old.details === song.details && old.state === song.state && old.station === song.station && old.radio === song.radio && old.image === song.image &&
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
// Two copies would both write playlists.json, and the second one gets no global shortcuts.
// So a second start only brings the first window to the front.
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showWindow();
  });
}

// ---- App start ----
app.whenReady().then(() => {
  if (!gotSingleLock) return;
  // Same id as "appId" in package.json. Windows uses it for the taskbar button, so it shows our icon (not the Electron one).
  app.setAppUserModelId('com.kaaninho.mp3');
  createWindow();

  prepareYtDlp();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Remove all global shortcuts when the app closes (important, or they can stay blocked).
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});