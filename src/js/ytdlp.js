// ytdlp.js = everything about yt-dlp and YouTube (runs in the MAIN process). Moved out of main.js.
// Search, audio stream link, "can this video be played", version and update.

const { app, ipcMain } = require('electron');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { execFile, spawn } = require('child_process');
const fs = require('fs');

// The project folder (yt-dlp.exe is there in dev mode).
const APP_ROOT = path.join(__dirname, '..', '..');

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

// Find where yt-dlp is. Order (first one that exists wins):
//   1) userData folder (the copy that can auto-update)  2) packaged app resources folder
//   3) in the project folder (dev mode)  4) just 'yt-dlp' from the system PATH
// Also used as getYtDlpPath for PlaylistImporter.
function getExecutablePath() {
  if (fs.existsSync(YT_DLP_TARGET_PATH)) return YT_DLP_TARGET_PATH;
  const packagedPath = path.join(process.resourcesPath, YT_DLP_NAME);
  if (app.isPackaged && fs.existsSync(packagedPath)) return packagedPath;
  const localPath = path.join(APP_ROOT, YT_DLP_NAME);
  if (fs.existsSync(localPath)) return localPath;
  return 'yt-dlp';
}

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
        'Accept': 'text/html',
        'Accept-Encoding': 'gzip' // the page is about 4 times smaller, so a search is much faster
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      let data = '';
      const body = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
      body.on('error', reject);
      body.setEncoding('utf8'); // a letter like "ş" must not be cut between two parts
      body.on('data', chunk => {
        data += chunk;
        // Stop if the page is too big (more than 5 MB) to save memory.
        if (data.length > 5 * 1024 * 1024) req.destroy(new Error('Response too large'));
      });
      body.on('end', () => {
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
              // No length = a live video. The player cannot play it (HLS stream), so it is not listed.
              if (!timestamp) continue;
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
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { stdout += d; });
    child.on('close', () => {
      clearTimeout(killTimer);
      const videos = [];
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try {
          const info = JSON.parse(line);
          if (!info.id || !info.duration) continue; // no length = live, see above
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
function getStreamWithYtDlp(videoUrl, retried = false) {
  const ytDlpExecutable = getExecutablePath();
  // execFile does not use a shell, so the URL cannot run extra commands (command injection).
  // '--' tells yt-dlp that the next value is a URL, not an option.
  const args = ['-f', 'bestaudio', '-g', '--no-playlist', '--', videoUrl];

  return new Promise((resolve) => {
    execFile(ytDlpExecutable, args, { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        // Write the reason to the console, so we can see why it failed. Try once more if it failed fast (YouTube is sometimes slow or busy).
        const reason = String(stderr || '').split(/\r?\n/).find(l => l.startsWith('ERROR:')) || error.message;
        console.error('yt-dlp could not get the audio link:', reason.slice(0, 200));
        if (!retried && !error.killed) {
          resolve(getStreamWithYtDlp(videoUrl, true));
          return;
        }
        resolve({ success: false, error: "Could not get the audio link." });
        return;
      }
      const lines = stdout.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const streamUrl = lines.reverse().find(l => l.startsWith('http'));
      if (streamUrl && streamUrl.includes('.m3u8')) {
        resolve({ success: false, error: "Live videos cannot be played." });
      } else if (streamUrl) {
        addToCache(videoUrl, streamUrl);
        resolve({ success: true, url: streamUrl });
      } else {
        resolve({ success: false, error: "No audio link found." });
      }
    });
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

// Called once when the app is ready: copy yt-dlp to userData and update it once a day.
function prepareYtDlp() {
  try {
    // Where the original yt-dlp file is: resources folder (built app) or project folder (dev).
    const sourcePath = app.isPackaged
      ? path.join(process.resourcesPath, YT_DLP_NAME)
      : path.join(APP_ROOT, YT_DLP_NAME);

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
}

module.exports = {
  prepareYtDlp,
  getExecutablePath,
  searchYouTubeVideos,
  checkVideoWithYtDlp,
  youtubeAgent,
  isSafeHttpUrl,
  isYouTubeUrl
};
