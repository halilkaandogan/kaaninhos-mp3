// ytdlp.js = everything about yt-dlp and YouTube (runs in the MAIN process).
// Search, audio stream link, "can this video be played", version and update.

const { app, ipcMain, net } = require('electron');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');

// The project folder (yt-dlp_win.zip is there in dev mode).
const APP_ROOT = path.join(__dirname, '..', '..');

// ---- yt-dlp ----
// yt-dlp gets the audio link from YouTube.
// It comes as a zip and is unpacked to userData. The single yt-dlp.exe unpacks itself at every start,
// that made every song about 1 second slower. It is updated there (the install folder is often read-only).
const USER_DATA_PATH = app.getPath('userData');
const YT_DLP_ZIP = 'yt-dlp_win.zip';
const YT_DLP_RELEASE = 'https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/';
// This file holds the name of the folder that is in use. It is written only after a full unpack.
const YT_DLP_CURRENT_FILE = path.join(USER_DATA_PATH, 'yt-dlp-now.txt');
// The single .exe of older versions of this app.
const OLD_YT_DLP_PATH = path.join(USER_DATA_PATH, 'yt-dlp.exe');
// Time of the last yt-dlp update check (auto update at start, and the update button in the settings).
const UPDATE_CHECK_FILE = path.join(USER_DATA_PATH, 'last_update_check.json');
let ytDlpInstall = null; // set while the first unpack runs

// ---- Stream link cache ----
// YouTube audio links expire. We keep them in memory until then (60 songs at most), so the same song starts fast.
// Format: streamCache[videoUrl] = { url: directAudioUrl, time: savedTimeMs }
const streamCache = {};
const CACHE_EXPIRY = 3600000; // when a link does not say how long it works
const MAX_CACHE_SIZE = 60;

// Save a stream link to the cache. If the cache is full, delete the OLDEST one first.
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
  // YouTube writes the end of a link into it (expire=seconds). We stop 10 minutes before that.
  const expire = Number((/[?&]expire=(\d+)/.exec(streamUrl) || [])[1]) * 1000;
  streamCache[videoUrl] = { url: streamUrl, time: Date.now(), until: expire ? expire - 600000 : Date.now() + CACHE_EXPIRY };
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

// ---- Where yt-dlp is, and how it gets there ----
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const folderFor = sum => 'yt-dlp-' + sum.slice(0, 12); // one folder for every version

function currentFolder() {
  try { return fs.readFileSync(YT_DLP_CURRENT_FILE, 'utf8').trim(); } catch (e) { return ''; }
}

// The unpacked yt-dlp.exe that is in use, or null.
function unpackedPath() {
  const folder = currentFolder();
  const exe = path.join(USER_DATA_PATH, folder, 'yt-dlp.exe');
  return folder && fs.existsSync(exe) ? exe : null;
}

// Also used as getYtDlpPath for PlaylistImporter.
// 'yt-dlp' = from the system PATH (not Windows).
function getExecutablePath() {
  return unpackedPath() || (fs.existsSync(OLD_YT_DLP_PATH) ? OLD_YT_DLP_PATH : 'yt-dlp');
}

// Unpack a yt-dlp zip into its own folder and use it from now on. The tar of Windows can read zip files.
async function installYtDlp(zipPath, folder) {
  const target = path.join(USER_DATA_PATH, folder);
  await fs.promises.rm(target, { recursive: true, force: true });
  await fs.promises.mkdir(target, { recursive: true });
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  await new Promise((resolve, reject) => execFile(tar, ['-xf', zipPath, '-C', target], { windowsHide: true, timeout: 60000 },
    error => error ? reject(error) : resolve()));
  fs.writeFileSync(YT_DLP_CURRENT_FILE, folder);
}

// Delete the versions that are not used any more. Only at start: later a yt-dlp may still run from them.
function removeOldYtDlp() {
  const current = currentFolder();
  if (!current || !unpackedPath()) return;
  for (const name of fs.readdirSync(USER_DATA_PATH)) {
    if (/^yt-dlp-[0-9a-f]{12}$/.test(name) && name !== current) {
      fs.promises.rm(path.join(USER_DATA_PATH, name), { recursive: true, force: true }).catch(() => {});
    }
  }
  fs.promises.rm(OLD_YT_DLP_PATH, { force: true }).catch(() => {});
}

// A file of the newest yt-dlp release.
async function fetchFromRelease(name) {
  const response = await net.fetch(YT_DLP_RELEASE + name, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error('GitHub answered ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}

// Get the newest yt-dlp if we do not have it. Returns true if a new one was installed.
// The download is only used if it matches the SHA-256 list of the release.
async function downloadYtDlp() {
  const sums = String(await fetchFromRelease('SHA2-256SUMS'));
  const sum = (/^([0-9a-f]{64}) +yt-dlp_win\.zip\r?$/m.exec(sums) || [])[1];
  if (!sum) throw new Error('No checksum for ' + YT_DLP_ZIP);
  if (folderFor(sum) === currentFolder() && unpackedPath()) return false;
  const zip = await fetchFromRelease(YT_DLP_ZIP);
  if (sha256(zip) !== sum) throw new Error('The download is broken.');
  const zipPath = path.join(USER_DATA_PATH, YT_DLP_ZIP);
  fs.writeFileSync(zipPath, zip);
  try {
    await installYtDlp(zipPath, folderFor(sum));
  } finally {
    fs.rmSync(zipPath, { force: true });
  }
  return true;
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
  if (!isYouTubeUrl(videoUrl)) {
    return { success: false, error: "Invalid link." };
  }
  const now = Date.now();
  if (!forceRefresh && streamCache[videoUrl] && now < streamCache[videoUrl].until) {
    return { success: true, url: streamCache[videoUrl].url };
  }
  if (forceRefresh) {
    delete streamCache[videoUrl];
  }

  await ytDlpInstall; // only at the very first start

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

// ---- yt-dlp version and update (settings panel > APP page) ----
// 'ytdlp-version' -> the version text of yt-dlp (like "2025.01.15"), or null if yt-dlp cannot run.
// 'ytdlp-update'  -> gets the newest version. Returns { success, status, version, error }:
//   status 'updated' = a new version was installed, 'latest' = it was already the newest version.
// Only one update runs at a time (a second click gets the answer of the running one).
async function getYtDlpVersion() {
  await ytDlpInstall;
  return new Promise((resolve) => {
    execFile(getExecutablePath(), ['--version'], { windowsHide: true, timeout: 15000 }, (error, stdout) => {
      const version = String(stdout || '').trim().split(/\r?\n/)[0];
      resolve(error || !version ? null : version);
    });
  });
}

async function updateYtDlp() {
  try {
    await ytDlpInstall;
    const updated = await downloadYtDlp();
    // The daily auto update does not need to run again today.
    fs.writeFileSync(UPDATE_CHECK_FILE, JSON.stringify({ lastCheck: Date.now() }));
    return { success: true, status: updated ? 'updated' : 'latest', version: await getYtDlpVersion() };
  } catch (error) {
    console.error('yt-dlp update failed:', error.message);
    return { success: false, version: await getYtDlpVersion(), error: 'Update failed. Check your internet.' };
  }
}

let ytDlpUpdateRequest = null;
function requestYtDlpUpdate() {
  if (!ytDlpUpdateRequest) {
    ytDlpUpdateRequest = updateYtDlp().finally(() => { ytDlpUpdateRequest = null; });
  }
  return ytDlpUpdateRequest;
}

ipcMain.handle('ytdlp-version', () => getYtDlpVersion());
ipcMain.handle('ytdlp-update', requestYtDlpUpdate);

// Called once when the app is ready: unpack yt-dlp at the first start and update it once a day.
function prepareYtDlp() {
  if (process.platform !== 'win32') return; // 'yt-dlp' from the system PATH is used there
  try {
    removeOldYtDlp();
    if (!unpackedPath()) {
      // The zip that came with the app: resources folder (built app) or project folder (dev).
      const bundled = path.join(app.isPackaged ? process.resourcesPath : APP_ROOT, YT_DLP_ZIP);
      ytDlpInstall = installYtDlp(bundled, folderFor(sha256(fs.readFileSync(bundled))))
        .catch(error => console.error('yt-dlp could not be unpacked:', error.message));
    }
  } catch (error) {
    console.error('yt-dlp could not be prepared:', error.message);
  }

  // Auto update (yt-dlp breaks often when YouTube changes). Once every 24 hours, 20 seconds after start,
  // so the app start is not slow. The user can also update by hand (settings panel, APP page).
  let lastCheck = 0;
  try { lastCheck = JSON.parse(fs.readFileSync(UPDATE_CHECK_FILE, 'utf8')).lastCheck; } catch (e) { }
  if (!(Date.now() - lastCheck < 86400000) || !unpackedPath()) setTimeout(requestYtDlpUpdate, 20000);
}

module.exports = {
  prepareYtDlp,
  getExecutablePath,
  searchYouTubeVideos,
  youtubeAgent,
  isSafeHttpUrl
};
