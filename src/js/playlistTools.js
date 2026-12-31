// playlistTools.js = drag and drop: audio files / folders from Explorer, or a YouTube search result, onto
// a playlist. Loaded after renderer.js. playlistsUI.js calls handlePlaylistDrop.

const toolsFs = require('fs');

// Audio files we accept from a drop (mp4 = only its sound is played). Folders are searched for these files (sub folders too, max 5 levels).
const DROP_AUDIO_EXTENSIONS = ['.mp3', '.mp4', '.m4a', '.wav', '.ogg', '.flac', '.aac', '.opus'];
// Max files from one drop, so a drop of a very big folder (for example the whole C: drive) cannot freeze the app.
const MAX_DROP_FILES = 2000;
// Data type of a YouTube song that is dragged from the search results (see renderer.js, ytSearchBtn).
const YT_DRAG_TYPE = 'application/x-kaaninho-yt';

function dragHasFiles(e) {
    return !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
}

function dragHasYtTrack(e) {
    return !!e.dataTransfer && Array.from(e.dataTransfer.types).includes(YT_DRAG_TYPE);
}

// Find all audio files in the dropped paths (files and folders). Files in a folder are sorted by name
// with numbers in mind ("2 song" before "10 song"), so an album keeps its order.
async function collectAudioPaths(paths) {
    const result = [];
    const walk = async (p, depth) => {
        if (result.length >= MAX_DROP_FILES) return;
        let stat;
        try { stat = await toolsFs.promises.stat(p); } catch (e) { return; }
        if (stat.isDirectory()) {
            if (depth > 5) return;
            let names;
            try { names = await toolsFs.promises.readdir(p); } catch (e) { return; }
            names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            for (const name of names) await walk(path.join(p, name), depth + 1);
        } else if (stat.isFile() && DROP_AUDIO_EXTENSIONS.includes(path.extname(p).toLowerCase())) {
            result.push(p);
        }
    };
    for (const p of paths) await walk(p, 0);
    return result;
}

// Redraw what is visible after a playlist changed (track count on the cards, the song list, the heart button).
function refreshAfterPlaylistChange(playlistId) {
    checkFavStatus();
    if (!isPlaylistOpen) return;
    // setTimeout: this can run inside a drop event of a card, and the redraw removes that card.
    setTimeout(() => {
        if (el.playlistDetailView.style.display !== 'none') {
            if (playlistMgr.activeId === playlistId) renderPlaylistDetail();
        } else {
            renderPlaylistsGrid();
        }
    }, 0);
}

// Add the dropped files/folders to a playlist and tell the user how many songs were added.
// Cover images are not read here (that is slow for many files). The cover is read when the song plays.
// isNewPlaylist = the playlist was made only for this drop (NEW PLAYLIST card), so it is deleted again if no song is found.
async function addFilesToPlaylist(paths, playlistId, isNewPlaylist = false) {
    const p = playlistMgr.getPlaylist(playlistId);
    if (!p) return;
    const files = await collectAudioPaths(paths);
    if (files.length === 0) {
        if (isNewPlaylist && p.tracks.length === 0) {
            playlistMgr.deletePlaylist(playlistId);
            refreshAfterPlaylistChange(playlistId);
        }
        showCustomAlert('No music files were found.', 'Oops!');
        return;
    }
    let added = 0;
    const there = []; // already in the list: added again only if the user wants
    for (const file of files) {
        const track = { title: path.basename(file, path.extname(file)), url: file, thumbnail: 'assets/icon.png', type: 'local' };
        if (playlistMgr.addTo(playlistId, track, false)) added++;
        else there.push(track);
    }
    if (added > 0) playlistMgr.save();
    refreshAfterPlaylistChange(playlistId);
    let message = added + (added === 1 ? ' song was' : ' songs were') + " added to\n'" + p.name + "'.";
    if (files.length >= MAX_DROP_FILES) message += '\nOnly ' + MAX_DROP_FILES + ' files at one time.';
    if (there.length === 0) return showCustomAlert(message, 'Added');
    const already = there.length + (there.length === 1 ? ' song is' : ' songs are') + ' already in the playlist.';
    askAgain((added ? message + '\n' : '') + already, () => {
        there.forEach(track => playlistMgr.addTo(playlistId, track, false, true));
        playlistMgr.save();
        refreshAfterPlaylistChange(playlistId);
    });
}

// Drop on a playlist (a card, or the open playlist). Returns true if it was files or a YouTube song
// (handled here), false for other drags (playlist cards and songs are moved by playlistsUI.js).
// isNewPlaylist: see addFilesToPlaylist.
function handlePlaylistDrop(e, playlistId, isNewPlaylist = false) {
    if (dragHasFiles(e)) {
        e.stopPropagation();
        // The file list can be read only now, inside the drop event (not after an await).
        const paths = Array.from(e.dataTransfer.files).map(f => f.path).filter(Boolean);
        addFilesToPlaylist(paths, playlistId, isNewPlaylist);
        return true;
    }
    if (dragHasYtTrack(e)) {
        e.stopPropagation();
        let data = null;
        try { data = JSON.parse(e.dataTransfer.getData(YT_DRAG_TYPE)); } catch (err) { }
        if (data && typeof data.url === 'string' && typeof data.title === 'string') {
            const p = playlistMgr.getPlaylist(playlistId);
            const track = { title: data.title, url: data.url, thumbnail: data.thumbnail || 'assets/icon.png', type: 'youtube' };
            const added = playlistMgr.addTo(playlistId, track);
            refreshAfterPlaylistChange(playlistId);
            if (!added && p) askForList(p.name, true, () => {
                playlistMgr.addTo(playlistId, track, true, true);
                refreshAfterPlaylistChange(playlistId);
            });
        }
        return true;
    }
    return false;
}

// A drop that is not on a playlist card: files can be dropped anywhere in the window, a YouTube song only on
// the playlist panel. Both go to the active playlist (the one you opened last).
// preventDefault on dragover = "a drop is allowed here". Without it, Windows shows the "not allowed" cursor.
document.addEventListener('dragover', (e) => {
    if (dragHasFiles(e) || (dragHasYtTrack(e) && el.playlistSidebar.contains(e.target))) {
        e.preventDefault();
    }
});

document.addEventListener('drop', (e) => {
    if (dragHasFiles(e) || (dragHasYtTrack(e) && el.playlistSidebar.contains(e.target))) {
        e.preventDefault();
        handlePlaylistDrop(e, playlistMgr.activeId);
    }
});
