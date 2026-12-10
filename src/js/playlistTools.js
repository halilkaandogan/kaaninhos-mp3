// ===================================================================
// playlistTools.js = two playlist tools:
//   1) Drag and drop: drop audio files or folders from Windows Explorer onto the app, or drag a song
//      from the YouTube search results onto a playlist card, to add it to a playlist.
//   2) Playlist checker (CHECK button in the playlist view): finds broken YouTube links and missing
//      local files. Each broken song can be fixed (new link / pick the file again) or deleted.
// This is a normal script (not a module), loaded after renderer.js, so it can use the names from renderer.js:
// el, ipcRenderer, path, playlistMgr, isPlaylistOpen, showCustomAlert, escapeHtml,
// renderPlaylistsGrid, renderPlaylistDetail, checkFavStatus.
// renderer.js calls handlePlaylistDrop (from the playlist cards) and sets YT_DRAG_TYPE data on the search results.
// ===================================================================

const toolsFs = require('fs');

// ---- 1) DRAG AND DROP ----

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
        showCustomAlert('No audio files found. (mp3, mp4, m4a, wav, ogg, flac, aac, opus)', 'Oops!');
        return;
    }
    let added = 0;
    for (const file of files) {
        const track = { title: path.basename(file, path.extname(file)), url: file, thumbnail: 'assets/icon.png', type: 'local' };
        if (playlistMgr.addTo(playlistId, track, false)) added++;
    }
    if (added > 0) playlistMgr.save();
    refreshAfterPlaylistChange(playlistId);
    const skipped = files.length - added;
    let message = added + (added === 1 ? ' song' : ' songs') + " added to '" + p.name + "'.";
    if (skipped > 0) message += ' ' + skipped + ' already there.';
    if (files.length >= MAX_DROP_FILES) message += ' (max ' + MAX_DROP_FILES + ' files in one drop)';
    showCustomAlert(message, 'Added');
}

// Drop on a playlist (a card, or the open playlist). Returns true if it was files or a YouTube song
// (then it is handled here), false for other drags (playlist cards and songs are moved by renderer.js).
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
            const added = playlistMgr.addTo(playlistId, {
                title: data.title,
                url: data.url,
                thumbnail: data.thumbnail || 'assets/icon.png',
                type: 'youtube'
            });
            refreshAfterPlaylistChange(playlistId);
            if (!added && p) showCustomAlert("Already in '" + p.name + "'.", 'Notice');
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


// ---- 2) PLAYLIST CHECKER ----

const checkEl = {
    openBtn: document.getElementById('check-playlist-btn'),
    modal: document.getElementById('check-playlist-modal'),
    closeBtn: document.getElementById('check-close-btn'),
    label: document.getElementById('check-progress-label'),
    fill: document.getElementById('check-progress-fill'),
    stats: document.getElementById('check-stats'),
    list: document.getElementById('check-list'),
    cancelBtn: document.getElementById('check-cancel-btn'),
    deleteAllBtn: document.getElementById('check-delete-all-btn'),
    doneBtn: document.getElementById('check-done-btn')
};

// How many songs are checked at the same time. Local files are instant, a YouTube check is one small request.
const CHECK_PARALLEL = 6;
// checkRunId: a new number for every check. Closing the popup changes it, so the running check stops.
// checkCancelId: the CANCEL button puts the number of the running check here (it stops, but shows its result).
let checkRunId = 0;
let checkCancelId = -1;
let checkPlaylistId = null;
// The broken songs that are still in the list: [{ track, row }]
let brokenTracks = [];

// Small button inside a row of the list.
function makeCheckRowButton(text, color) {
    const btn = document.createElement('button');
    btn.textContent = text;
    btn.style.cssText = 'background: transparent; border: none; cursor: pointer; font-family: inherit; font-size: 8px; padding: 2px 4px; color: ' + color + ';';
    return btn;
}

// Show "DELETE ALL BROKEN" only when there is something to delete.
function updateCheckButtons() {
    checkEl.deleteAllBtn.style.display = brokenTracks.length > 0 && checkEl.doneBtn.style.display !== 'none' ? 'block' : 'none';
}

// The row is finished (fixed or deleted): show the result text instead of the buttons.
function finishBrokenRow(item, resultText, color) {
    brokenTracks = brokenTracks.filter(b => b !== item);
    item.buttons.innerHTML = '';
    const done = document.createElement('span');
    done.textContent = resultText;
    done.style.cssText = 'font-size: 8px; color: ' + color + ';';
    item.buttons.appendChild(done);
    updateCheckButtons();
}

// FIX for a local file: the user picks the file again (for example it was moved to another folder).
function fixLocalTrack(item) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*,.mp4';
    input.onchange = () => {
        const file = input.files[0];
        if (!file || !file.path) return;
        const p = playlistMgr.getPlaylist(checkPlaylistId);
        if (!p) return;
        if (p.tracks.some(t => t !== item.track && t.url === file.path)) {
            // This file is already in the playlist, so the broken copy is not needed.
            playlistMgr.removeTracks(checkPlaylistId, [item.track]);
            finishBrokenRow(item, 'ALREADY IN LIST, REMOVED', 'var(--accent-color)');
        } else {
            item.track.url = file.path;
            item.track.thumbnail = 'assets/icon.png'; // the cover is read again when the song plays
            playlistMgr.save();
            finishBrokenRow(item, 'FIXED', '#28c840');
        }
        refreshAfterPlaylistChange(checkPlaylistId);
    };
    input.click();
}

// FIX for a YouTube song: search the song name on YouTube and use the first result that is not the old link
// and not already in the playlist. The song name stays the same (it may be a name the user wrote).
async function fixYouTubeTrack(item) {
    item.buttons.innerHTML = '';
    const wait = document.createElement('span');
    wait.textContent = 'SEARCHING...';
    wait.style.fontSize = '8px';
    item.buttons.appendChild(wait);

    let results = [];
    try { results = await ipcRenderer.invoke('yt-search-list', item.track.title); } catch (e) { }
    const p = playlistMgr.getPlaylist(checkPlaylistId);
    const pick = p && (results || []).find(r => r.url !== item.track.url && !p.tracks.some(t => t.url === r.url));
    if (!pick) {
        // Still broken: keep it in the list and keep the DEL button.
        item.buttons.innerHTML = '';
        const notFound = document.createElement('span');
        notFound.textContent = 'NOT FOUND';
        notFound.style.cssText = 'font-size: 8px; opacity: 0.7;';
        item.buttons.appendChild(notFound);
        item.buttons.appendChild(item.delBtn);
        return;
    }
    item.track.url = pick.url;
    item.track.thumbnail = pick.thumbnail || 'assets/icon.png';
    playlistMgr.save();
    // Show which video was chosen, so the user can see if it is the right one.
    item.name.textContent = item.track.title + '  →  ' + pick.title;
    item.name.title = pick.title;
    finishBrokenRow(item, 'FIXED', '#28c840');
    refreshAfterPlaylistChange(checkPlaylistId);
}

// One row in the list for a broken song: name + reason, and the FIX / DEL buttons.
function addBrokenRow(track) {
    const row = document.createElement('div');
    row.className = 'import-log-item';
    row.style.gap = '4px';

    const name = document.createElement('span');
    name.style.cssText = 'flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
    name.textContent = track.title;
    name.title = track.type === 'local' ? 'File not found: ' + track.url : 'Video is deleted or private';

    const reason = document.createElement('span');
    reason.style.cssText = 'font-size: 7px; opacity: 0.6; white-space: nowrap;';
    reason.textContent = track.type === 'local' ? 'NO FILE' : 'BROKEN';

    const buttons = document.createElement('span');
    buttons.style.cssText = 'display: flex; align-items: center; white-space: nowrap;';
    const fixBtn = makeCheckRowButton('FIX', 'var(--accent-color)');
    const delBtn = makeCheckRowButton('DEL', 'var(--heart-color)');
    buttons.appendChild(fixBtn);
    buttons.appendChild(delBtn);

    row.appendChild(name);
    row.appendChild(reason);
    row.appendChild(buttons);
    checkEl.list.appendChild(row);

    const item = { track, row, name, buttons, delBtn };
    brokenTracks.push(item);

    fixBtn.onclick = () => {
        if (track.type === 'local') fixLocalTrack(item);
        else fixYouTubeTrack(item);
    };
    delBtn.onclick = () => {
        playlistMgr.removeTracks(checkPlaylistId, [track]);
        finishBrokenRow(item, 'DELETED', 'var(--heart-color)');
        refreshAfterPlaylistChange(checkPlaylistId);
    };
}

// Show the end of a check: result text and the buttons.
function finishCheck(total, checked, unknown, cancelled) {
    checkEl.label.innerText = cancelled ? 'Check cancelled.' : 'Check completed!';
    checkEl.fill.style.width = '100%';
    let stats = checked + '/' + total + ' checked · ' + brokenTracks.length + ' broken';
    if (unknown > 0) stats += ' · ' + unknown + ' no answer (kept)';
    checkEl.stats.innerText = stats;
    if (brokenTracks.length === 0 && !cancelled) {
        const ok = document.createElement('div');
        ok.className = 'import-log-item';
        ok.innerHTML = '<span class="import-log-ok">ALL SONGS ARE OK ✓</span>';
        checkEl.list.appendChild(ok);
    }
    checkEl.cancelBtn.style.display = 'none';
    checkEl.doneBtn.style.display = 'block';
    updateCheckButtons();
}

// Check every song of the open playlist.
async function runPlaylistCheck() {
    const p = playlistMgr.getPlaylist(playlistMgr.activeId);
    if (!p) return;
    if (p.tracks.length === 0) {
        showCustomAlert('This playlist is empty.', 'Notice');
        return;
    }
    const runId = ++checkRunId;
    checkPlaylistId = p.id;
    brokenTracks = [];
    checkEl.list.innerHTML = '';
    checkEl.fill.style.width = '0%';
    checkEl.label.innerText = 'Checking ' + p.name + '...';
    checkEl.stats.innerText = '';
    checkEl.cancelBtn.style.display = 'block';
    checkEl.deleteAllBtn.style.display = 'none';
    checkEl.doneBtn.style.display = 'none';
    checkEl.modal.classList.remove('hidden');

    // A copy of the list, so songs that are deleted during the check do not break the loop.
    const tracks = p.tracks.slice();
    let next = 0;
    let checked = 0;
    let unknown = 0;
    const stopped = () => runId !== checkRunId || runId === checkCancelId;

    // CHECK_PARALLEL workers take the next song from the list until it is empty.
    const worker = async () => {
        while (next < tracks.length) {
            if (stopped()) return;
            const track = tracks[next++];
            let status = 'unknown';
            try {
                const answer = await ipcRenderer.invoke('check-track', { type: track.type, url: track.url });
                if (answer && answer.status) status = answer.status;
            } catch (e) { }
            if (stopped()) return;
            checked++;
            if (status === 'broken') addBrokenRow(track);
            else if (status === 'unknown') unknown++;
            checkEl.fill.style.width = Math.round((checked / tracks.length) * 100) + '%';
            checkEl.stats.innerText = checked + '/' + tracks.length + ' checked · ' + brokenTracks.length + ' broken';
        }
    };
    await Promise.all(Array.from({ length: Math.min(CHECK_PARALLEL, tracks.length) }, worker));

    // The popup was closed (or a new check started): do nothing more. Cancel button: show what was found until now.
    if (runId !== checkRunId) return;
    finishCheck(tracks.length, checked, unknown, runId === checkCancelId);
}

function closeCheckModal() {
    checkRunId++;
    checkEl.modal.classList.add('hidden');
}

if (checkEl.openBtn) checkEl.openBtn.onclick = runPlaylistCheck;
checkEl.closeBtn.onclick = closeCheckModal;
checkEl.doneBtn.onclick = closeCheckModal;
checkEl.cancelBtn.onclick = () => {
    checkCancelId = checkRunId; // the workers stop, then runPlaylistCheck shows the result
    checkEl.cancelBtn.style.display = 'none';
};

// DELETE ALL BROKEN asks first with a second click (the normal confirm popup would open BEHIND this popup).
let deleteAllArmed = false;
function resetDeleteAllButton() {
    deleteAllArmed = false;
    checkEl.deleteAllBtn.textContent = 'DELETE ALL BROKEN';
}
checkEl.deleteAllBtn.onclick = () => {
    const items = brokenTracks.slice();
    if (items.length === 0) return;
    if (!deleteAllArmed) {
        deleteAllArmed = true;
        checkEl.deleteAllBtn.textContent = 'SURE? CLICK AGAIN (' + items.length + ')';
        setTimeout(resetDeleteAllButton, 4000);
        return;
    }
    resetDeleteAllButton();
    playlistMgr.removeTracks(checkPlaylistId, items.map(b => b.track));
    items.forEach(item => finishBrokenRow(item, 'DELETED', 'var(--heart-color)'));
    refreshAfterPlaylistChange(checkPlaylistId);
};
// renderer.js closes any popup on a double click on its dark background. Stop the check then too.
document.addEventListener('dblclick', (e) => {
    if (e.target === checkEl.modal) checkRunId++;
});
