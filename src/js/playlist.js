// playlist.js
// Runs in the renderer process (uses localStorage and ipcRenderer).
// PlaylistManager keeps all user playlists and saves them.
// Data shape:
//   playlists = [{ id, name, cover (optional, file address of the picture chosen by the user), tracks: [ { title, url, thumbnail, type, ... } ] }]
//   activeId  = id of the playlist that is selected now
// Saving: BOTH localStorage and a file (playlists.json in the Electron userData folder).
// Covers are NOT saved inside playlists.json (see 'Cover files' below).
// Used by: renderer.js

const fs = require('fs');
const path = require('path');
const { ipcRenderer, nativeImage } = require('electron');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

// ---- Cover files ----
// A base64 cover is about 220 KB of text. With many local songs, playlists.json became many MB,
// and the app read all of it into memory at start and wrote all of it at every save.
// So covers are image files in the 'covers' folder and track.thumbnail keeps only the file address.
const EXTENSIONS = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };

// "data:image/jpeg;base64,...." -> writes covers/<hash>.jpg and returns its file:// address.
// The name is the hash of the image, so the same cover is saved only one time.
// Returns null if the text is not a base64 image or the file cannot be written (the caller keeps the old value).
function dataUrlToFile(dataUrl, coversDir) {
    if (typeof dataUrl !== 'string') return null;
    const match = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(dataUrl);
    if (!match) return null;
    const ext = EXTENSIONS[match[1].toLowerCase()];
    if (!ext) return null;
    try {
        const buffer = Buffer.from(dataUrl.slice(match[0].length), 'base64');
        if (!buffer.length) return null;
        const name = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 20) + '.' + ext;
        const filePath = path.join(coversDir, name);
        if (!fs.existsSync(filePath)) {
            fs.mkdirSync(coversDir, { recursive: true });
            fs.writeFileSync(filePath, buffer);
        }
        return pathToFileURL(filePath).href;
    } catch (e) {
        console.error('Error saving cover file', e);
        return null;
    }
}

// A picture chosen by the user for a playlist card: cut to a square, made 256 px at most (a big photo would
// fill the memory when it is shown), saved in the covers folder. Returns its file:// address, or null if it fails.
function pictureToCover(filePath, coversDir) {
    try {
        if (typeof filePath !== 'string' || !fs.statSync(filePath).isFile() || fs.statSync(filePath).size > 30 * 1024 * 1024) return null;
        let image = nativeImage.createFromPath(filePath);
        if (image.isEmpty()) return null;
        const { width, height } = image.getSize();
        const side = Math.min(width, height);
        image = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
        if (side > 256) image = image.resize({ width: 256, height: 256, quality: 'good' });
        const buffer = image.toJPEG(88);
        const name = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 20) + '.jpg';
        fs.mkdirSync(coversDir, { recursive: true });
        fs.writeFileSync(path.join(coversDir, name), buffer);
        return pathToFileURL(path.join(coversDir, name)).href;
    } catch (e) {
        console.error('Error making the playlist cover', e);
        return null;
    }
}

// Goes through all tracks and changes every base64 cover to a file address (in place).
// Returns how many covers were changed.
function moveCoversToFiles(playlists, coversDir) {
    let changed = 0;
    for (const p of playlists) {
        for (const t of p.tracks) {
            if (typeof t.thumbnail === 'string' && t.thumbnail.startsWith('data:')) {
                const fileUrl = dataUrlToFile(t.thumbnail, coversDir);
                if (fileUrl) {
                    t.thumbnail = fileUrl;
                    changed++;
                }
            }
        }
    }
    return changed;
}

// Deletes cover files that no track uses any more (for example after a song or playlist is deleted).
function removeUnusedCovers(playlists, coversDir) {
    try {
        if (!fs.existsSync(coversDir)) return;
        const used = new Set();
        for (const p of playlists) {
            if (typeof p.cover === 'string' && p.cover.startsWith('file:')) used.add(path.basename(decodeURIComponent(p.cover)));
            for (const t of p.tracks) {
                if (typeof t.thumbnail === 'string' && t.thumbnail.startsWith('file:')) {
                    used.add(path.basename(decodeURIComponent(t.thumbnail)));
                }
            }
        }
        for (const name of fs.readdirSync(coversDir)) {
            if (!used.has(name)) fs.unlinkSync(path.join(coversDir, name));
        }
    } catch (e) {
        console.error('Error cleaning cover files', e);
    }
}

class PlaylistManager {
    constructor() {
        // Ask main.js for the userData folder path (sync = wait for the answer).
        // IPC channel name: 'get-user-data-path' (it is handled in main.js)
        this.userDataPath = ipcRenderer.sendSync('get-user-data-path');
        this.jsonPath = path.join(this.userDataPath, 'playlists.json');
        this.coversDir = path.join(this.userDataPath, 'covers');
        
        // ---- Load data. Order: 1) playlists.json file  2) old localStorage  3) empty default ----
        let loaded = false;
        if (fs.existsSync(this.jsonPath)) {
            try {
                const fileData = fs.readFileSync(this.jsonPath, 'utf8');
                const parsed = JSON.parse(fileData);
                this.playlists = Array.isArray(parsed.playlists) && parsed.playlists.length ? parsed.playlists : [{ id: 'default', name: 'My Playlist', tracks: [] }];
                // The last opened playlist is kept in localStorage (setActive only writes there, it is very small).
                const lastActive = localStorage.getItem('activePlaylistId');
                const lastActiveExists = lastActive && this.playlists.some(p => p.id === lastActive);
                this.activeId = lastActiveExists ? lastActive : (parsed.activeId || this.playlists[0].id);
                loaded = true;
            } catch (e) {
                console.error("Error reading playlists.json", e);
            }
        }
        
        // File not found or broken -> try localStorage (this is also the migration from old versions)
        if (!loaded) {
            // Bad JSON in localStorage must not crash the app, so we parse it safely.
            const safeParse = (key) => {
                try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
            };
            const stored = localStorage.getItem('myPlaylists');
            const storedParsed = safeParse('myPlaylists');
            if (stored && storedParsed) {
                const parsed = storedParsed;
                // Very old format: it was only an array of tracks
                if (Array.isArray(parsed)) {
                    this.playlists = [{ id: 'default', name: 'My Playlist', tracks: parsed }];
                } else {
                    this.playlists = parsed.playlists || [{ id: 'default', name: 'My Playlist', tracks: [] }];
                }
            } else {
                // Oldest format: key 'myPlaylist' (single list)
                const oldList = safeParse('myPlaylist');
                if (oldList && Array.isArray(oldList)) {
                    this.playlists = [{ id: 'default', name: 'My Playlist', tracks: oldList }];
                } else {
                    // First start of the app: one empty playlist
                    this.playlists = [{ id: 'default', name: 'My Playlist', tracks: [] }];
                }
            }
            this.activeId = localStorage.getItem('activePlaylistId') || this.playlists[0].id;
            this.save(); // write to playlists.json now, so next time the file is used
        }

        // Safety: if activeId points to a playlist that does not exist, use the first one
        if (!this.getPlaylist(this.activeId)) {
            this.activeId = this.playlists[0].id;
        }

        // Old versions saved covers as big base64 texts. Move them to image files one time.
        // The old playlists.json is copied to playlists.json.bak first (only if there is no .bak yet), so nothing is lost.
        const hasBase64Covers = this.playlists.some(p => p.tracks.some(t => typeof t.thumbnail === 'string' && t.thumbnail.startsWith('data:')));
        if (hasBase64Covers) {
            try {
                const bakPath = this.jsonPath + '.bak';
                if (fs.existsSync(this.jsonPath) && !fs.existsSync(bakPath)) fs.copyFileSync(this.jsonPath, bakPath);
            } catch (e) {
                console.error("Error making playlists.json.bak", e);
            }
            this.save(); // save() changes the covers to files
        }
        removeUnusedCovers(this.playlists, this.coversDir);
    }

    // The track array of the active playlist (getter, use it like a property: this.activeList)
    get activeList() {
        return this.getPlaylist(this.activeId).tracks;
    }

    // Find one playlist by id. Returns undefined if not found.
    getPlaylist(id) {
        return this.playlists.find(p => p.id === id);
    }

    // Make a new empty playlist. Id is 'pl_' + time, so it is always different. Returns the new id.
    createPlaylist(name) {
        const id = 'pl_' + Date.now();
        this.playlists.push({ id, name, tracks: [] });
        this.save();
        return id;
    }

    // Own cover of a playlist card. filePath = a picture file, or null = go back to the covers of the songs.
    // Returns false if the picture cannot be used.
    setCover(id, filePath) {
        const p = this.getPlaylist(id);
        if (!p) return false;
        if (filePath) {
            const url = pictureToCover(filePath, this.coversDir);
            if (!url) return false;
            p.cover = url;
        } else {
            delete p.cover;
        }
        this.save();
        return true;
    }

    // Same as setCover, but the picture is on the internet (https only, 5 MB at most). Used by the Spotify import.
    // Fails quietly: the card then simply keeps the covers of its songs.
    setCoverFromUrl(id, url) {
        if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return;
        const tmp = path.join(require('os').tmpdir(), 'kaaninho-cover-' + Date.now() + '.img');
        const done = () => { try { fs.unlinkSync(tmp); } catch (e) { } };
        require('https').get(url, { timeout: 10000 }, (res) => {
            if (res.statusCode !== 200) { res.resume(); return; }
            const chunks = [];
            let size = 0;
            res.on('data', (c) => { size += c.length; if (size > 5 * 1024 * 1024) res.destroy(); else chunks.push(c); });
            res.on('end', () => {
                if (size > 5 * 1024 * 1024) return;
                try { fs.writeFileSync(tmp, Buffer.concat(chunks)); this.setCover(id, tmp); } catch (e) { }
                done();
            });
        }).on('error', () => { });
    }

    // Delete a playlist. Cannot delete the last one (returns false).
    // If we delete the active one, the first playlist becomes active.
    deletePlaylist(id) {
        if (this.playlists.length <= 1) return false;
        this.playlists = this.playlists.filter(p => p.id !== id);
        if (this.activeId === id) {
            this.activeId = this.playlists[0].id;
            localStorage.setItem('activePlaylistId', this.activeId);
        }
        this.save();
        return true;
    }

    // Select a playlist (the one that the UI shows and adds songs to).
    // We do NOT call save() here: the playlists did not change, so there is nothing new to save.
    // The choice is kept in localStorage and is also written to playlists.json at the next save().
    setActive(id) {
        if (this.getPlaylist(id)) {
            this.activeId = id;
            localStorage.setItem('activePlaylistId', id);
        }
    }

    // Add a track to the ACTIVE playlist. Same url cannot be added two times.
    // Returns true if added, false if it was already there.
    // shouldSave = false is used by the playlist import: it adds many songs and calls save() itself
    // only a few times, not after every song (every save writes the whole playlists.json).
    add(track, shouldSave = true) {
        return this.addTo(this.activeId, track, shouldSave);
    }

    // Same as add(), but for any playlist (used by drag and drop onto a playlist card).
    addTo(playlistId, track, shouldSave = true) {
        const p = this.getPlaylist(playlistId);
        if (!p) return false;
        if (p.tracks.some(t => t.url === track.url)) return false;
        p.tracks.push(track);
        if (shouldSave) this.save();
        return true;
    }

    // Remove these track objects from a playlist (used by the playlist checker). Saves one time.
    removeTracks(playlistId, tracks) {
        const p = this.getPlaylist(playlistId);
        if (!p) return;
        const toRemove = new Set(tracks);
        p.tracks = p.tracks.filter(t => !toRemove.has(t));
        this.save();
    }

    // Remove a track from the ACTIVE playlist by its url (url is the unique id of a track)
    remove(trackUrl) {
        const p = this.getPlaylist(this.activeId);
        p.tracks = p.tracks.filter(t => t.url !== trackUrl);
        this.save();
    }

    // Save everything. Two places: playlists.json (main one) and a small backup in localStorage.
    // Every method above that changes data calls this.
    // Covers that are still base64 (a new local song) are written to the covers folder first,
    // so playlists.json stays small and fast to write.
    save() {
        localStorage.setItem('activePlaylistId', this.activeId);
        moveCoversToFiles(this.playlists, this.coversDir);
        // Make the JSON text only one time, the file and the backup use the same text.
        const json = JSON.stringify({ playlists: this.playlists, activeId: this.activeId });
        try {
            // Write to a temp file first, then rename. If the app crashes while saving,
            // playlists.json is not broken.
            const tmpPath = this.jsonPath + '.tmp';
            fs.writeFileSync(tmpPath, json, 'utf8');
            fs.renameSync(tmpPath, this.jsonPath);
        } catch (e) {
            console.error("Error saving playlists.json", e);
        }
        this._saveBackup(json);
    }

    // Small backup in localStorage (used only if playlists.json is missing or broken at the next start).
    // Covers are file addresses now, so this stays small. The loader reads only 'playlists' from it.
    _saveBackup(json) {
        try {
            localStorage.setItem('myPlaylists', json);
        } catch (e) {
            console.error("Error saving playlist backup", e);
        }
    }

    // All playlists (for the playlist menu)
    getAllPlaylists() {
        return this.playlists;
    }

    // Move a track inside the active playlist (drag and drop). Wrong index = do nothing.
    move(fromIndex, toIndex) {
        const list = this.activeList;
        if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length) return;
        const item = list.splice(fromIndex, 1)[0];
        list.splice(toIndex, 0, item);
        this.save();
    }

    // Change the order of playlists (drag and drop in the playlist list)
    movePlaylist(fromIndex, toIndex) {
        if (fromIndex < 0 || fromIndex >= this.playlists.length || toIndex < 0 || toIndex >= this.playlists.length) return;
        const item = this.playlists.splice(fromIndex, 1)[0];
        this.playlists.splice(toIndex, 0, item);
        this.save();
    }
}

module.exports = PlaylistManager;
