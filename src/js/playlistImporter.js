// playlistImporter.js
// Runs in the main process (it uses child_process, https, so not in the renderer).
// This class imports playlists from other places:
//   - YouTube / YouTube Music playlist -> uses yt-dlp.exe to read the video list
//   - Spotify playlist -> reads the public embed page, then finds each song on YouTube
// Spotify does not give audio, so every Spotify song is matched with a YouTube video.
// Used by: main.js (ipcMain handlers). The renderer asks main.js, main.js uses this class.

const { exec, spawn } = require('child_process');
const https = require('https');
const http = require('http');
const path = require('path');
const fs = require('fs');

class PlaylistImporter {
    // getYtDlpPath = a function from main.js that returns the path of yt-dlp.exe
    // (we use a function because the path can be different in dev and in the built app)
    constructor(getYtDlpPath) {
        this.getYtDlpPath = getYtDlpPath;
    }

    // Check the link and return 'spotify' | 'youtube' | null (null = not supported)
    detectPlatform(url) {
        if (/open\.spotify\.com\/playlist\//i.test(url)) return 'spotify';
        if (/music\.youtube\.com\/playlist/i.test(url) || /youtube\.com\/playlist/i.test(url) || /youtu\.be/i.test(url)) return 'youtube';
        return null;
    }

    // Simple GET request. Returns the page text (html/json) as a Promise.
    // Follows redirects (3xx). Timeout = 15 seconds. Fake browser User-Agent so sites do not block us.
    fetchPage(url) {
        return new Promise((resolve, reject) => {
            const client = url.startsWith('https') ? https : http;
            const req = client.get(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept-Language': 'en-US,en;q=0.9'
                },
                timeout: 15000
            }, (res) => {
                // redirect -> call again with the new address
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                    this.fetchPage(res.headers.location).then(resolve).catch(reject);
                    return;
                }
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => resolve(data));
            });
            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
        });
    }

    // Read song names from a public Spotify playlist (no login, no API key).
    // Returns { title, tracks: [{ title, artist, durationMs, spotifyId? }] }
    // We try 5 different ways, one after another. The first way that finds songs wins.
    // WARNING: this is scraping. If Spotify changes the embed page, these ways can break.
    async extractSpotifyTracks(url) {
        // use the embed version of the page, it is easier to read
        const embedUrl = url.replace('open.spotify.com/playlist/', 'open.spotify.com/embed/playlist/').split('?')[0];
        const html = await this.fetchPage(embedUrl);

        // Playlist name from the page title (remove "| Spotify" text)
        let playlistTitle = '';
        const titleMatch = html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i) || html.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch) {
            playlistTitle = titleMatch[1].replace(/\s*\|\s*Spotify/i, '').replace(/^Spotify\s*[-–]\s*/i, '').trim();
        }

        let tracks = [];

        // Way 1 (main way): JSON inside <script id="__NEXT_DATA__"> - has the full track list
        const scriptMatch = html.match(/<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
        if (scriptMatch) {
            try {
                const json = JSON.parse(scriptMatch[1]);
                const entity = json?.props?.pageProps?.state?.data?.entity;
                if (entity) {
                    if (entity.name || entity.title) playlistTitle = entity.name || entity.title;
                    if (entity.trackList) {
                        tracks = entity.trackList.map(t => ({
                            title: t.title || t.name,
                            artist: t.subtitle || (t.artists ? t.artists.map(a => a.name).join(', ') : ''),
                            durationMs: t.duration || 0,
                            spotifyId: t.uri ? t.uri.split(':').pop() : '' // used later to get the album cover
                        }));
                    }
                }
            } catch (e) { } // ignore parse error, try next way
        }

        // Way 2: JSON-LD data (application/ld+json), used for SEO
        if (tracks.length === 0) {
            const resourceMatch = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
            if (resourceMatch) {
                try {
                    const ld = JSON.parse(resourceMatch[1]);
                    if (ld.track) {
                        tracks = ld.track.map(t => ({
                            title: t.name,
                            artist: t.byArtist ? (t.byArtist.name || '') : '',
                            durationMs: this.parseDuration(t.duration) * 1000
                        }));
                    }
                } catch (e) { }
            }
        }

        // Way 3: old format "Spotify.Entity = {...}" in the page script
        if (tracks.length === 0) {
            const metaMatch = html.match(/Spotify\.Entity\s*=\s*({[\s\S]*?});/);
            if (metaMatch) {
                try {
                    const entity = JSON.parse(metaMatch[1]);
                    if (entity.tracks && entity.tracks.items) {
                        tracks = entity.tracks.items.map(item => {
                            const t = item.track || item;
                            return {
                                title: t.name,
                                artist: t.artists ? t.artists.map(a => a.name).join(', ') : '',
                                durationMs: t.duration_ms || 0
                            };
                        });
                    }
                } catch (e) { }
            }
        }

        // Way 4: <meta property="music:song"> tags. Only the title (from the link end), no artist.
        if (tracks.length === 0) {
            const titleRegex = /<meta[^>]*property="music:song"[^>]*content="([^"]+)"/g;
            let m;
            while ((m = titleRegex.exec(html)) !== null) {
                tracks.push({ title: decodeURIComponent(m[1].split('/').pop()), artist: '', durationMs: 0 });
            }
        }

        // Way 5 (last chance): read the html rows with data-testid="tracklist-row" using regex
        if (tracks.length === 0) {
            const trackRowRegex = /data-testid="tracklist-row"[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/g;
            let m;
            while ((m = trackRowRegex.exec(html)) !== null) {
                const title = m[1].replace(/<[^>]+>/g, '').trim();
                const artist = m[2].replace(/<[^>]+>/g, '').trim();
                if (title) tracks.push({ title, artist, durationMs: 0 });
            }
        }

        return { title: playlistTitle || 'Spotify', tracks };
    }

    // Change ISO 8601 duration (example "PT3M45S") to seconds. Returns 0 if empty/wrong.
    parseDuration(iso) {
        if (!iso) return 0;
        const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
        if (!m) return 0;
        return (parseInt(m[1] || 0) * 3600) + (parseInt(m[2] || 0) * 60) + parseInt(m[3] || 0);
    }

    // Read a YouTube playlist with yt-dlp and send each song LIVE (streaming).
    // So the UI can show songs one by one while yt-dlp is still working (good for big playlists).
    //   onTrack(track) = called for every song
    //   onDone(code)   = called when yt-dlp is finished (code 0 = ok)
    //   onError(err)   = called if yt-dlp cannot start (for example yt-dlp.exe is missing)
    // Returns the child process, so the caller can kill it (cancel import).
    streamYouTubeTracks(url, onTrack, onDone, onError) {
        const ytDlp = this.getYtDlpPath();
        // --flat-playlist = do not open every video (fast), --dump-json = print one JSON per video line
        const args = ['--flat-playlist', '--dump-json', '--no-warnings', url];
        const child = spawn(ytDlp, args, { windowsHide: true });
        let buffer = ''; // data can come in broken pieces, so we keep the unfinished line here

        child.stdout.on('data', (chunk) => {
            buffer += chunk.toString();
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop(); // last part may be half line, keep it for next time
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                    const info = JSON.parse(trimmed);
                    const track = {
                        title: info.title || info.fulltitle || 'Unknown',
                        url: `https://www.youtube.com/watch?v=${info.id}`,
                        thumbnail: info.thumbnail || info.thumbnails?.[0]?.url || '',
                        videoId: info.id,
                        type: 'youtube',
                        durationSec: info.duration || 0,
                        playlistTitle: info.playlist_title || info.playlist || '',
                        playlistCount: info.playlist_count || info.n_entries || 0
                    };
                    onTrack(track);
                } catch (e) { } // bad line, skip it
            }
        });

        child.stderr.on('data', () => {}); // ignore yt-dlp error text

        child.on('error', (err) => {
            if (onError) onError(err);
        });

        child.on('close', (code) => {
            // maybe the last line did not end with a new line, so read it now
            if (buffer.trim()) {
                try {
                    const info = JSON.parse(buffer.trim());
                    onTrack({
                        title: info.title || info.fulltitle || 'Unknown',
                        url: `https://www.youtube.com/watch?v=${info.id}`,
                        thumbnail: info.thumbnail || info.thumbnails?.[0]?.url || '',
                        videoId: info.id,
                        type: 'youtube',
                        durationSec: info.duration || 0
                    });
                } catch (e) { }
            }
            if (onDone) onDone(code);
        });

        return child;
    }

    // Same job as streamYouTubeTracks, but NOT live: waits for yt-dlp to finish, then returns ALL tracks.
    // maxBuffer 50MB = for very big playlists.
    // progressCb(current, total) is called but only after yt-dlp finished (so it is not real progress).
    // Rejects with an error if yt-dlp fails.
    async extractYouTubeTracks(url, progressCb) {
        const ytDlp = this.getYtDlpPath();
        const command = `"${ytDlp}" --flat-playlist --dump-json --no-warnings "${url}"`;

        return new Promise((resolve, reject) => {
            const child = exec(command, { maxBuffer: 1024 * 1024 * 50 }, (error, stdout) => {
                if (error) {
                    reject(new Error('yt-dlp playlist extraction failed'));
                    return;
                }
                const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
                const tracks = [];
                lines.forEach((line, i) => {
                    try {
                        const info = JSON.parse(line);
                        tracks.push({
                            title: info.title || info.fulltitle || 'Unknown',
                            url: `https://www.youtube.com/watch?v=${info.id}`,
                            thumbnail: info.thumbnail || info.thumbnails?.[0]?.url || '',
                            videoId: info.id,
                            type: 'youtube',
                            durationSec: info.duration || 0
                        });
                        if (progressCb) progressCb(tracks.length, lines.length);
                    } catch (e) { }
                });
                resolve(tracks);
            });
        });
    }

    // Search YouTube with a search function from main.js (ytSearchFn, probably the yt-search package).
    // Returns max 10 results. If there is an error, returns an empty array (never throws).
    async searchYouTube(query, ytSearchFn) {
        try {
            const results = await ytSearchFn(query);
            return results.videos ? results.videos.slice(0, 10) : results.slice(0, 10);
        } catch (e) {
            return [];
        }
    }

    // Change a timestamp text to seconds: "3:45" -> 225, "1:02:03" -> 3723
    parseTimestamp(ts) {
        if (!ts) return 0;
        const parts = ts.split(':').map(Number);
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        return parts[0] || 0;
    }

    // Is this YouTube video a "wrong version" (remix, live, cover, etc.)?
    // If the word is in the YouTube title but NOT in the Spotify title -> unwanted.
    // (So if the Spotify song itself is called "... (Remix)", the remix is allowed.)
    // To block more versions, add the word to blockedWords (lowercase).
    _isUnwantedVersion(videoTitle, spotifyTitle) {
        const vLower = (videoTitle || '').toLowerCase();
        const sLower = (spotifyTitle || '').toLowerCase();
        const blockedWords = [
            'remix', 'slowed', 'sped up', 'speed up', 'nightcore',
            '8d', 'bass boosted', 'cover', 'karaoke', 'instrumental',
            'live', 'concert', 'konser', 'reaction', 'edit audio',
            'tiktok', 'acoustic', 'akustik', 'mashup', 'remake', 'parody'
        ];
        for (const word of blockedWords) {
            if (vLower.includes(word) && !sLower.includes(word)) {
                return true;
            }
        }
        return false;
    }

    // Give a score to one YouTube result. Higher score = better match for the Spotify song.
    //   v = YouTube result, idx = its position in search results (0 = first),
    //   track = Spotify track, spotifyDurationSec = real length of the song
    // Score parts: search position, title match, artist match, "official/topic/vevo" channel,
    // view count (log scale, max +40), and a big penalty (-100) if the video length is very different.
    _scoreCandidate(v, idx, track, spotifyDurationSec) {
        const vLower = (v.title || '').toLowerCase();
        const chLower = (v.channel || '').toLowerCase();
        const artistFirst = (track.artist || '').split(',')[0].trim().toLowerCase(); // only the first artist
        const titleLower = (track.title || '').trim().toLowerCase();

        // Earlier result = more points (first = 120, second = 108, ...)
        let score = (10 - idx) * 12;

        if (titleLower && vLower.includes(titleLower)) score += 30;
        if (artistFirst && (vLower.includes(artistFirst) || chLower.includes(artistFirst))) score += 35;
        if (vLower.includes('official') || chLower.includes('topic') || chLower.includes('vevo')) score += 20;

        if (typeof v.views === 'number' && v.views > 0) {
            score += Math.min(40, Math.log10(v.views) * 4.5);
        }

        // Duration check: if video is too short or too long compared to the Spotify song,
        // it is probably a wrong video (podcast, 1 hour mix, short clip...)
        const dur = this.parseTimestamp(v.timestamp);
        if (spotifyDurationSec > 0 && dur > 0) {
            if (dur < Math.max(30, spotifyDurationSec * 0.5) || dur > Math.max(spotifyDurationSec * 2.4, spotifyDurationSec + 180)) {
                score -= 100;
            }
        }

        return score;
    }

    // From a list of YouTube results, choose the best one.
    // First remove unwanted versions (remix etc.). If nothing is left, use all results.
    // Then pick the highest score from _scoreCandidate. Returns null if the list is empty.
    _pickCleanBest(results, track, spotifyDurationSec) {
        if (!results || results.length === 0) return null;
        const clean = results.filter(v => !this._isUnwantedVersion(v.title, track.title));
        const pool = clean.length > 0 ? clean : results;

        let best = pool[0];
        let bestScore = -Infinity;
        for (let i = 0; i < pool.length; i++) {
            const s = this._scoreCandidate(pool[i], i, track, spotifyDurationSec);
            if (s > bestScore) {
                bestScore = s;
                best = pool[i];
            }
        }
        return best;
    }

    // Get the album cover of a Spotify song using Spotify oEmbed (public, no key).
    // The replace() changes the image to a bigger size (…1e02 -> …b273 is the 640px version).
    // Returns '' if anything fails.
    async fetchSpotifyTrackCover(spotifyId) {
        if (!spotifyId) return '';
        try {
            const raw = await this.fetchPage(`https://open.spotify.com/oembed?url=https://open.spotify.com/track/${spotifyId}`);
            const json = JSON.parse(raw);
            if (json && json.thumbnail_url) {
                return json.thumbnail_url.replace('ab67616d00001e02', 'ab67616d0000b273');
            }
        } catch (e) { }
        return '';
    }

    // MAIN MATCHING FUNCTION: one Spotify track -> one YouTube video.
    // Steps:
    //   1) search "title artist" on YouTube and get the album cover at the same time
    //   2) pick the best result
    //   3) if the best one is too long (+75 sec) or a wrong version, try again with "lyrics" added
    //      and accept the lyrics video only if its length is close to the real song
    //   4) if still nothing, last try with "lyrics" search
    // Returns { title: "Song - Artist", url, thumbnail, type: 'youtube' } or null if not found.
    // Thumbnail: Spotify cover is preferred, YouTube thumbnail is the backup.
    async matchSpotifyTrackToYouTube(track, ytSearchFn) {
        const spotifyDurationSec = track.durationMs ? Math.round(track.durationMs / 1000) : 0;
        const baseQuery = `${track.title} ${track.artist}`.trim();

        // run the search and the cover request in parallel (faster)
        const [mainResults, spotifyCover] = await Promise.all([
            this.searchYouTube(baseQuery, ytSearchFn),
            this.fetchSpotifyTrackCover(track.spotifyId)
        ]);
        let chosen = this._pickCleanBest(mainResults, track, spotifyDurationSec);

        // Check the chosen video. If it looks wrong, try the "lyrics" search.
        if (chosen && spotifyDurationSec > 0) {
            const chosenDur = this.parseTimestamp(chosen.timestamp);
            if (chosenDur > spotifyDurationSec + 75 || this._isUnwantedVersion(chosen.title, track.title)) {
                const lyricsResults = await this.searchYouTube(`${baseQuery} lyrics`, ytSearchFn);
                const lyricsPick = this._pickCleanBest(lyricsResults, track, spotifyDurationSec);
                if (lyricsPick && !this._isUnwantedVersion(lyricsPick.title, track.title)) {
                    const lyricsDur = this.parseTimestamp(lyricsPick.timestamp);
                    // accept only if length is between (real - 30s) and (real + 45s)
                    if (lyricsDur > 0 && lyricsDur <= spotifyDurationSec + 45 && lyricsDur >= Math.max(30, spotifyDurationSec - 30)) {
                        chosen = lyricsPick;
                    }
                }
            }
        }

        // Nothing found in the first search -> last try with "lyrics"
        if (!chosen) {
            const fallbackResults = await this.searchYouTube(`${baseQuery} lyrics`, ytSearchFn);
            chosen = this._pickCleanBest(fallbackResults, track, spotifyDurationSec);
        }

        if (chosen) {
            return {
                title: track.title + (track.artist ? ` - ${track.artist}` : ''),
                url: chosen.url || `https://www.youtube.com/watch?v=${chosen.videoId}`,
                thumbnail: spotifyCover || chosen.thumbnail || '',
                type: 'youtube'
            };
        }

        return null; // no match, caller should skip this song
    }
}

module.exports = PlaylistImporter;
