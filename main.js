global.File = class File { };

const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');
const path = require('path');
const https = require('https');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const PlaylistImporter = require('./src/js/playlistImporter');

const isWin = process.platform === 'win32';
const YT_DLP_NAME = isWin ? 'yt-dlp.exe' : 'yt-dlp';
const USER_DATA_PATH = app.getPath('userData');
const YT_DLP_TARGET_PATH = path.join(USER_DATA_PATH, YT_DLP_NAME);

const streamCache = {};
const CACHE_EXPIRY = 3600000;
const MAX_CACHE_SIZE = 20;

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

function getExecutablePath() {
  if (fs.existsSync(YT_DLP_TARGET_PATH)) return YT_DLP_TARGET_PATH;
  const packagedPath = path.join(process.resourcesPath, YT_DLP_NAME);
  if (app.isPackaged && fs.existsSync(packagedPath)) return packagedPath;
  const localPath = path.join(__dirname, YT_DLP_NAME);
  if (fs.existsSync(localPath)) return localPath;
  return 'yt-dlp';
}

function computeAutoScale(display) {
  const workArea = display && display.workAreaSize ? display.workAreaSize : { width: 1920, height: 1080 };
  const heightRatio = (workArea.height * 0.68) / 545;
  const widthRatio = (workArea.width * 0.85) / 635;
  const rawScale = Math.min(1, heightRatio, widthRatio);
  return Math.max(0.65, Math.round(rawScale * 20) / 20);
}

let uiScale = 1;
let currentBaseW = 340;
let currentBaseH = 545;

function createWindow() {
  uiScale = computeAutoScale(screen.getPrimaryDisplay());
  currentBaseW = 340;
  currentBaseH = 545;

  const win = new BrowserWindow({
    width: Math.round(currentBaseW * uiScale),
    height: Math.round(currentBaseH * uiScale),
    minWidth: Math.round(210 * uiScale),
    minHeight: Math.round(246 * uiScale),
    frame: false,
    transparent: true,
    resizable: false,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webSecurity: false,
      zoomFactor: uiScale
    }
  });

  win.loadFile('index.html');

  win.webContents.on('dom-ready', () => {
    win.webContents.setZoomFactor(uiScale);
  });

  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(uiScale);
  });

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

  ipcMain.on('get-ui-scale', (event) => {
    event.returnValue = uiScale;
  });

  ipcMain.on('minimize-app', () => {
    win.minimize();
  });

  ipcMain.on('resize-window', (event, width, height, centerOnCurrent = false, isPhysicalSize = false) => {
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

  ipcMain.on('set-always-on-top', (event, flag) => {
    win.setAlwaysOnTop(flag, 'screen-saver');
  });

  ipcMain.on('get-user-data-path', (event) => {
    event.returnValue = USER_DATA_PATH;
  });

  globalShortcut.register('Alt+Right', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-next');
  });

  globalShortcut.register('Alt+Left', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-prev');
  });

  globalShortcut.register('Alt+P', () => {
    if (!win.isDestroyed()) win.webContents.send('global-shortcut-play-pause');
  });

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

function extractLocalCover(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    const fd = fs.openSync(filePath, 'r');
    const readLength = Math.min(1024 * 1024 * 4, stat.size);
    const buf = Buffer.alloc(readLength);
    fs.readSync(fd, buf, 0, readLength, 0);
    fs.closeSync(fd);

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
  } catch (e) { }
  return null;
}

ipcMain.handle('get-local-cover', async (event, filePath) => {
  return extractLocalCover(filePath);
});

function formatDurationSec(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return m + ':' + String(s).padStart(2, '0');
}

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
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const match = data.match(/var ytInitialData = (\{.*?\});<\/script>/) || data.match(/window\["ytInitialData"\] = (\{.*?\});/);
          if (!match) {
            reject(new Error('ytInitialData not found'));
            return;
          }
          const json = JSON.parse(match[1]);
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

function searchYouTubeViaYtDlp(query, limit = 15) {
  return new Promise((resolve) => {
    const ytDlpPath = getExecutablePath();
    const args = ['--flat-playlist', '--dump-json', '--no-warnings', 'ytsearch' + limit + ':' + query];
    const child = spawn(ytDlpPath, args, { windowsHide: true });
    let stdout = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.on('close', () => {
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
    child.on('error', () => resolve([]));
  });
}

async function searchYouTubeVideos(query, limit = 15) {
  try {
    const videos = await searchYouTubeDirect(query, limit);
    if (videos && videos.length > 0) return videos;
  } catch (e) { }
  return await searchYouTubeViaYtDlp(query, limit);
}

ipcMain.handle('yt-search-list', async (event, query) => {
  try {
    return await searchYouTubeVideos(query, 15);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('yt-get-stream', async (event, videoUrl, forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && streamCache[videoUrl] && now - streamCache[videoUrl].time < CACHE_EXPIRY) {
    return { success: true, url: streamCache[videoUrl].url };
  }
  if (forceRefresh) {
    delete streamCache[videoUrl];
  }

  const ytDlpExecutable = getExecutablePath();
  const command = `"${ytDlpExecutable}" -f bestaudio -g "${videoUrl}"`;

  return new Promise((resolve) => {
    exec(command, (error, stdout, stderr) => {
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

const importer = new PlaylistImporter(getExecutablePath);

let activeYtStreamChild = null;

ipcMain.handle('import-youtube-stream-start', (event, url) => {
  if (activeYtStreamChild) {
    try { activeYtStreamChild.kill(); } catch (e) { }
    activeYtStreamChild = null;
  }
  activeYtStreamChild = importer.streamYouTubeTracks(
    url,
    (track) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('import-youtube-track', track);
      }
    },
    (code) => {
      activeYtStreamChild = null;
      if (!event.sender.isDestroyed()) {
        event.sender.send('import-youtube-done', { code });
      }
    },
    (err) => {
      activeYtStreamChild = null;
      if (!event.sender.isDestroyed()) {
        event.sender.send('import-youtube-error', { message: err.message });
      }
    }
  );
  return { started: true };
});

ipcMain.handle('import-youtube-cancel', () => {
  if (activeYtStreamChild) {
    try { activeYtStreamChild.kill(); } catch (e) { }
    activeYtStreamChild = null;
  }
  return { cancelled: true };
});

ipcMain.handle('import-detect-platform', async (event, url) => {
  return importer.detectPlatform(url);
});

ipcMain.handle('import-spotify-tracks', async (event, url) => {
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

ipcMain.handle('import-youtube-tracks', async (event, url) => {
  try {
    const tracks = await importer.extractYouTubeTracks(url);
    return { success: true, tracks };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('import-match-spotify', async (event, spotifyTrack) => {
  try {
    const matched = await importer.matchSpotifyTrackToYouTube(spotifyTrack, async (q) => {
      return await searchYouTubeVideos(q, 10);
    });
    return { success: !!matched, track: matched };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

app.whenReady().then(() => {
  createWindow();

  try {
    const sourcePath = app.isPackaged
      ? path.join(process.resourcesPath, YT_DLP_NAME)
      : path.join(__dirname, YT_DLP_NAME);

    if (!fs.existsSync(YT_DLP_TARGET_PATH)) {
      if (fs.existsSync(sourcePath)) {
        fs.copyFileSync(sourcePath, YT_DLP_TARGET_PATH);
      }
    }

    const execPath = fs.existsSync(YT_DLP_TARGET_PATH) ? YT_DLP_TARGET_PATH : (fs.existsSync(sourcePath) ? sourcePath : null);
    if (execPath) {
      const updateCheckFile = path.join(USER_DATA_PATH, 'last_update_check.json');
      let shouldCheck = true;
      try {
        if (fs.existsSync(updateCheckFile)) {
          const data = JSON.parse(fs.readFileSync(updateCheckFile, 'utf8'));
          if (Date.now() - data.lastCheck < 86400000) {
            shouldCheck = false;
          }
        }
      } catch (e) { }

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

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});