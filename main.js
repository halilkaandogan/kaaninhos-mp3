// main.js
// MAIN PROCESS of the Electron app (runs in Node.js, not in the browser).
// Jobs of this file:
//   1) make the app window (frameless + transparent, size is auto scaled)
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
const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');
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

// ---- Window size scale ----
// Find a scale number for small screens, so the window fits. Max 1 (never bigger than normal),
// min 0.65, rounded to steps of 0.05. 545 = normal window height.
// 635 = I think this is the widest layout width (with the side panels open).
// If you change the base window size in the app, update these two numbers too.
function computeAutoScale(display) {
  const workArea = display && display.workAreaSize ? display.workAreaSize : { width: 1920, height: 1080 };
  const heightRatio = (workArea.height * 0.68) / 545;
  const widthRatio = (workArea.width * 0.85) / 635;
  const rawScale = Math.min(1, heightRatio, widthRatio);
  return Math.max(0.65, Math.round(rawScale * 20) / 20);
}

// uiScale = current scale. currentBaseW/H = window size WITHOUT scale (base size, 340x545 at start).
// resize-window handler below keeps them updated.
let uiScale = 1;
let currentBaseW = 340;
let currentBaseH = 545;

// Make the main window. Called when the app is ready (and on macOS 'activate').
function createWindow() {
  uiScale = computeAutoScale(screen.getPrimaryDisplay());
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
    icon: path.join(__dirname, 'assets', 'icon.png'),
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
  screen.on('display-metrics-changed', () => {
    if (win.isDestroyed()) return;
    const [cx, cy] = win.getPosition();
    const nextScale = computeAutoScale(screen.getDisplayNearestPoint({ x: cx, y: cy }));
    uiScale = nextScale;
    win.webContents.setZoomFactor(uiScale);
    win.setResizable(true);
    win.setMinimumSize(Math.round(210 * uiScale), Math.round(246 * uiScale));
    const targetW = Math.max(Math.round(210 * uiScale), Math.round(currentBaseW * uiScale));
    const targetH = Math.max(Math.round(246 * uiScale), Math.round(currentBaseH * uiScale));
    win.setBounds({
      x: cx,
      y: cy,
      width: targetW,
      height: targetH
    });
    win.setResizable(false);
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
  ipcMain.on('resize-window', (event, width, height, centerOnCurrent = false, isPhysicalSize = false) => {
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

    if (centerOnCurrent) {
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

    win.setBounds({ x: newX, y: newY, width: targetW, height: targetH });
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
function extractLocalCover(filePath) {
  let fd = null;
  try {
    // Only accept a string path with an audio file extension.
    if (typeof filePath !== 'string' || !COVER_EXTENSIONS.includes(path.extname(filePath).toLowerCase())) return null;
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    fd = fs.openSync(filePath, 'r');
    const readLength = Math.min(1024 * 1024 * 4, stat.size);
    const buf = Buffer.alloc(readLength);
    fs.readSync(fd, buf, 0, readLength, 0);
    fs.closeSync(fd);
    fd = null;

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
  } catch (e) {
    // Close the file if an error happened before closeSync (stops a file handle leak).
    if (fd !== null) { try { fs.closeSync(fd); } catch (err) { } }
  }
  return null;
}

// IPC: renderer sends a file path, gets the cover (data URL) or null.
ipcMain.handle('get-local-cover', async (event, filePath) => {
  return extractLocalCover(filePath);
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
function searchYouTubeDirect(query, limit = 15) {
  return new Promise((resolve, reject) => {
    const searchUrl = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query) + '&hl=en&gl=US';
    const req = https.get(searchUrl, {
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
// NOTE: the error texts are in Turkish and can be shown to the user.
ipcMain.handle('yt-get-stream', async (event, videoUrl, forceRefresh = false) => {
  // Only YouTube links are allowed.
  if (!isYouTubeUrl(videoUrl)) {
    return { success: false, error: "Geçersiz link." };
  }
  const now = Date.now();
  if (!forceRefresh && streamCache[videoUrl] && now - streamCache[videoUrl].time < CACHE_EXPIRY) {
    return { success: true, url: streamCache[videoUrl].url };
  }
  if (forceRefresh) {
    delete streamCache[videoUrl];
  }

  const ytDlpExecutable = getExecutablePath();
  // execFile does not use a shell, so the URL cannot run extra commands (command injection).
  // '--' tells yt-dlp that the next value is a URL, not an option.
  const args = ['-f', 'bestaudio', '-g', '--no-playlist', '--', videoUrl];

  return new Promise((resolve) => {
    execFile(ytDlpExecutable, args, { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        resolve({ success: false, error: "Dönüştürme hatası!" });
        return;
      }
      const lines = stdout.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const streamUrl = lines.reverse().find(l => l.startsWith('http'));
      if (streamUrl) {
        addToCache(videoUrl, streamUrl);
        resolve({ success: true, url: streamUrl });
      } else {
        resolve({ success: false, error: "Link bulunamadı." });
      }
    });
  });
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

// ---- App start ----
// When Electron is ready: make the window, then prepare yt-dlp.
app.whenReady().then(() => {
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
      // Only once every 24 hours (time is saved in last_update_check.json).
      const updateCheckFile = path.join(USER_DATA_PATH, 'last_update_check.json');
      let shouldCheck = true;
      try {
        if (fs.existsSync(updateCheckFile)) {
          const data = JSON.parse(fs.readFileSync(updateCheckFile, 'utf8'));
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
            fs.writeFileSync(updateCheckFile, JSON.stringify({ lastCheck: Date.now() }));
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