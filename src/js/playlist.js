// playlist.js
// Runs in the renderer process (uses localStorage and ipcRenderer).
// PlaylistManager keeps all user playlists and saves them.
// Data shape:
//   playlists = [{ id, name, tracks: [ { title, url, thumbnail, type, ... } ] }]
//   activeId  = id of the playlist that is selected now
// Saving: BOTH localStorage and a file (playlists.json in the Electron userData folder).
// Used by: renderer.js

const fs = require('fs');
const path = require('path');
const { ipcRenderer } = require('electron');

class PlaylistManager {
    constructor() {
        // Ask main.js for the userData folder path (sync = wait for the answer).
        // IPC channel name: 'get-user-data-path' (it is handled in main.js)
        this.userDataPath = ipcRenderer.sendSync('get-user-data-path');
        this.jsonPath = path.join(this.userDataPath, 'playlists.json');
        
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
    // We do NOT call save() here: the playlists did not change, and saving them is slow when there are big covers.
    // The choice is kept in localStorage and is also written to playlists.json at the next save().
    setActive(id) {
        if (this.getPlaylist(id)) {
            this.activeId = id;
            localStorage.setItem('activePlaylistId', id);
        }
    }

    // Add a track to the ACTIVE playlist. Same url cannot be added two times.
    // Returns true if added, false if it was already there.
    add(track) {
        const list = this.activeList;
        const exists = list.some(t => t.url === track.url);
        if (!exists) {
            list.push(track);
            this.save();
            return true;
        }
        return false;
    }

    // Remove a track from the ACTIVE playlist by its url (url is the unique id of a track)
    remove(trackUrl) {
        const p = this.getPlaylist(this.activeId);
        p.tracks = p.tracks.filter(t => t.url !== trackUrl);
        this.save();
    }

    // Save everything. Two places: playlists.json (main one) and a small backup in localStorage.
    // Every method above that changes data calls this.
    // NOTE: covers of local songs are saved inside the tracks as big base64 texts (can be many MB).
    // So the big file is written one time, and the localStorage backup has no base64 covers (it was the slow part).
    save() {
        localStorage.setItem('activePlaylistId', this.activeId);
        try {
            // Write to a temp file first, then rename. If the app crashes while saving,
            // playlists.json is not broken.
            const tmpPath = this.jsonPath + '.tmp';
            fs.writeFileSync(tmpPath, JSON.stringify({ playlists: this.playlists, activeId: this.activeId }), 'utf8');
            fs.renameSync(tmpPath, this.jsonPath);
        } catch (e) {
            console.error("Error saving playlists.json", e);
        }
        this._saveBackup();
    }

    // Small backup in localStorage (used only if playlists.json is missing or broken at the next start).
    // Base64 covers are replaced with the app icon, the app gets the real cover again when the song plays.
    _saveBackup() {
        try {
            const light = this.playlists.map(p => ({
                ...p,
                tracks: p.tracks.map(t => (typeof t.thumbnail === 'string' && t.thumbnail.startsWith('data:'))
                    ? { ...t, thumbnail: 'assets/icon.png' }
                    : t)
            }));
            localStorage.setItem('myPlaylists', JSON.stringify({ playlists: light }));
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
