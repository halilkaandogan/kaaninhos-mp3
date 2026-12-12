// renderer.js
// MAIN UI LOGIC. Runs in the renderer process (the page index.html).
// This is the biggest file. It connects the HTML buttons with the player, playlists, queue, mini player and import.
//
// Files it uses:
//   src/js/audioManager.js  -> plays the sound + effects (object 'player')
//   src/js/playlist.js      -> saves/loads playlists (object 'playlistMgr')
//   main.js                 -> via ipcRenderer (YouTube search/stream, local cover, window resize, shortcuts, import)
//   game.js                 -> separate file; we only call window.pauseGameLoop / resumeGameLoop
// Other parts of the UI are in their own files (loaded after this one, they use the names from here):
//   queue.js (QUEUE tab), importUI.js (import popup), playbackTools.js (A/B loop, crossfade, end silence),
//   settings.js (settings panel),
//   miniPlayer.js (Mini Player), playlistTools.js (drag and drop + playlist checker)
//
// MAP OF THIS FILE (search these words):
//   1) State + element list ('el')       4) Playing: playTrack/playNext/Prev
//   2) Modals (prompt/confirm/alert)     5) Controls: effects, volume, progress bar
//   3) Playlists UI (grid + detail)      6) Shortcuts + keyboard
//
// Track object (used everywhere):
//   { title, url, thumbnail, type: 'youtube' | 'local' }   (url = YouTube link or local file path)
const { ipcRenderer } = require('electron');
const path = require('path');

// Load our own modules with full paths (they are in src/js/).
// Make text safe before we put it in innerHTML.
// Track titles come from the internet (YouTube/Spotify). A title with <img onerror=...> could run code,
// and this app has nodeIntegration on, so that code could control the computer.
function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const AudioManager = require(path.join(__dirname, 'src', 'js', 'audioManager.js'));
const PlaylistManager = require(path.join(__dirname, 'src', 'js', 'playlist.js'));

// ONE audio player and ONE playlist manager for the whole app.
const player = new AudioManager();
const playlistMgr = new PlaylistManager();

// ---- App state ----
// queue = 'Up Next' list (plays BEFORE the playlist songs). Only in memory, not saved.
// currentTrackData = the song that is playing now (null = nothing yet).
// lastPlaylistTrack / lastPlaylistId = last song played FROM a playlist. Next/Prev uses these
//   to know where we are in the playlist, even if a queue song is playing now.
// isPlaylistOpen = side panel is open or not. isPlaylistDragging = a playlist card is being dragged
//   (then we ignore clicks).
let queue = [];
let currentTrackData = null;
let lastPlaylistTrack = null;
let lastPlaylistId = null;
let isPlaylistOpen = false;
let isPlaylistDragging = false;

// Callbacks for the custom modals (we cannot use alert/prompt/confirm in Electron nicely, so we made our own).
let promptCallback = null;
let confirmCallback = null;
// Track that waits for the user to pick a playlist (in the 'add to playlist' popup).
let pendingTrackToAdd = null;

// 'el' = all HTML elements in one object (id names come from index.html).
// If you rename an id in index.html, change it here too, or the button will not work.
// Names that start with 'pip' = Mini Player elements.
const el = {
    playBtn: document.getElementById('play-btn'),
    progressBar: document.getElementById('progress-bar'),
    currTime: document.getElementById('current-time'),
    durTime: document.getElementById('duration'),
    title: document.getElementById('song-title'),

    favBtn: document.getElementById('fav-btn'),
    listToggle: document.getElementById('list-toggle-btn'),
    playlistSidebar: document.getElementById('playlist-sidebar'),
    favList: document.getElementById('fav-list'),
    tabQueueBtn: document.getElementById('tab-queue-btn'),
    queueContainer: document.getElementById('queue-container'),
    queueList: document.getElementById('queue-list'),
    clearQueueBtn: document.getElementById('clear-queue-btn'),
    saveQueueBtn: document.getElementById('save-queue-btn'),
    tabPlaylistBtn: document.getElementById('tab-playlists-btn'),
    playlistContainer: document.getElementById('playlists-container'),
    queueBackBtn: document.getElementById('queue-back-btn'),

    // Playlist panel: grid view (all playlists) and detail view (songs of one playlist)
    playlistsGridView: document.getElementById('playlists-grid-view'),
    playlistDetailView: document.getElementById('playlist-detail-view'),
    playlistsGrid: document.getElementById('playlists-grid'),
    backToGridBtn: document.getElementById('back-to-grid-btn'),
    currentPlaylistTitle: document.getElementById('current-playlist-title'),
    playlistSearchInput: document.getElementById('playlist-search-input'),
    playlistSearchClear: document.getElementById('playlist-search-clear'),

    // Popup windows: prompt (input), confirm (ok/cancel), add-to-playlist, alert (message)
    promptModal: document.getElementById('custom-prompt-modal'),
    promptTitle: document.getElementById('prompt-title'),
    promptInput: document.getElementById('prompt-input'),
    promptOk: document.getElementById('prompt-ok'),
    promptCancel: document.getElementById('prompt-cancel'),

    confirmModal: document.getElementById('custom-confirm-modal'),
    confirmTitle: document.getElementById('confirm-title'),
    confirmOk: document.getElementById('confirm-ok'),
    confirmCancel: document.getElementById('confirm-cancel'),

    addModal: document.getElementById('add-to-playlist-modal'),
    modalGrid: document.getElementById('modal-playlists-grid'),
    closeAddModalBtn: document.getElementById('close-add-modal-btn'),

    alertModal: document.getElementById('custom-alert-modal'),
    alertTitle: document.getElementById('alert-title'),
    alertMessage: document.getElementById('alert-message'),
    alertOk: document.getElementById('alert-ok'),

    // YouTube search panel
    ytToggle: document.getElementById('yt-toggle-btn'),
    ytPanel: document.getElementById('yt-panel'),
    ytInput: document.getElementById('yt-search-input'),
    ytClearBtn: document.getElementById('yt-clear-btn'),
    ytSearchBtn: document.getElementById('yt-search-btn'),
    ytResults: document.getElementById('yt-results'),
    ytClose: document.getElementById('yt-close-btn'),

    // Effect buttons (main player). Class 'active' = effect is ON.
    slow: document.getElementById('slow-btn'),
    speed: document.getElementById('speed-btn'),
    reverb: document.getElementById('reverb-btn'),
    btn8d: document.getElementById('8d-btn'),
    muffle: document.getElementById('muffle-btn'),
    bass: document.getElementById('bass-btn'),

    // Volume, loop, shuffle, window buttons (close/minimize)
    vol: document.getElementById('volume-slider'),
    loop: document.getElementById('loop-btn'),
    shuffle: document.getElementById('shuffle-btn'),
    closeBtn: document.getElementById('close-btn'),
    minBtn: document.getElementById('min-btn'),

    // Local mp3 file button + hidden file input
    localBtn: document.getElementById('local-file-btn'),
    fileInput: document.getElementById('file-input'),

    // Color theme dots (data-theme attribute). They are inside the settings panel.
    themeDots: document.querySelectorAll('.theme-dot'),

    // Mini Player (PiP) elements
    restartBtn: document.getElementById('restart-btn'),
    addBtn: document.getElementById('add-btn'),
    pipToggleBtn: document.getElementById('pip-toggle-btn'),
    pipPlayerContainer: document.getElementById('pip-player-container'),
    playerContainer: document.querySelector('.player-container'),
    pipExpandBtn: document.getElementById('pip-expand-btn'),
    pipCloseBtn: document.getElementById('pip-close-btn'),
    pipCoverImg: document.getElementById('pip-cover-img'),
    pipAmbientGlow: document.getElementById('pip-ambient-glow'),
    pipPlayBtn: document.getElementById('pip-play-btn'),
    pipPrevBtn: document.getElementById('pip-prev-btn'),
    pipNextBtn: document.getElementById('pip-next-btn'),
    pipLoopBtn: document.getElementById('pip-loop-btn'),
    pipShuffleBtn: document.getElementById('pip-shuffle-btn'),
    pipMuteBtn: document.getElementById('pip-mute-btn'),
    pipVolSlider: document.getElementById('pip-vol-slider'),
    pipFxBtn: document.getElementById('pip-fx-btn'),
    pipFxPopover: document.getElementById('pip-fx-popover'),
    pipProgressBar: document.getElementById('pip-progress-bar'),
    pipCurrTime: document.getElementById('pip-current-time'),
    pipDurTime: document.getElementById('pip-duration'),
    pipSongTitle: document.getElementById('pip-song-title'),
    pipSongArtist: document.getElementById('pip-song-artist'),
    pipPlayIcon: document.getElementById('pip-play-icon'),
    pipResizeGrip: document.getElementById('pip-resize-grip'),
    pipFxSlow: document.getElementById('pip-fx-slow'),
    pipFxSpeed: document.getElementById('pip-fx-speed'),
    pipFxReverb: document.getElementById('pip-fx-reverb'),
    pipFxBass: document.getElementById('pip-fx-bass'),
    pipFx8d: document.getElementById('pip-fx-8d'),
    pipFxMuffle: document.getElementById('pip-fx-muffle'),

    // Import playlist popup elements (used by importUI.js)
    importModal: document.getElementById('import-playlist-modal'),
    importUrlInput: document.getElementById('import-url-input'),
    importStartBtn: document.getElementById('import-start-btn'),
    importCloseBtn: document.getElementById('import-close-btn'),
    importStep1: document.getElementById('import-step-1'),
    importStep2: document.getElementById('import-step-2'),
    importProgressLabel: document.getElementById('import-progress-label'),
    importProgressFill: document.getElementById('import-progress-fill'),
    importStats: document.getElementById('import-stats'),
    importLog: document.getElementById('import-log'),
    importCancelBtn: document.getElementById('import-cancel-btn'),
    importDoneBtn: document.getElementById('import-done-btn'),
    importErrorMsg: document.getElementById('import-error-msg')
};


// ---- Tabs in the side panel: QUEUE and PLAYLISTS ----
// Only one tab is visible at a time. The class 'active' paints the tab button (theme colors, see .tab-btn in style.css).
function showSidebarTab(tab) {
    const isQueue = tab === 'queue';
    el.tabQueueBtn.classList.toggle('active', isQueue);
    el.tabPlaylistBtn.classList.toggle('active', !isQueue);
    el.queueContainer.style.display = isQueue ? 'flex' : 'none';
    el.playlistContainer.style.display = isQueue ? 'none' : 'flex';
    if (isQueue) renderQueue();
}
el.tabQueueBtn.onclick = () => showSidebarTab('queue');
el.tabPlaylistBtn.onclick = () => showSidebarTab('playlists');
// Back arrow in the queue tab goes to the playlists tab. (CLEAR and SAVE of the queue are in queue.js.)
el.queueBackBtn.onclick = () => showSidebarTab('playlists');
// Arrow above the playlist cards: close the panel (same as the LIST button).
document.getElementById('playlists-close-btn').onclick = () => el.listToggle.click();

// ---- Custom modals ----
// showPrompt(title, defaultValue, callback, maxLength): text input popup. callback gets the typed text.
// Enter = OK, Escape = cancel.
function showPrompt(title, defaultValue, callback, maxLength = null) {
    el.promptTitle.innerText = title;
    el.promptInput.value = defaultValue || "";
    if (maxLength) el.promptInput.setAttribute('maxlength', maxLength);
    else el.promptInput.removeAttribute('maxlength');
    el.promptModal.classList.remove('hidden');
    promptCallback = callback;
    el.promptInput.focus();
}

function hidePrompt() {
    el.promptModal.classList.add('hidden');
    promptCallback = null;
}

el.promptOk.onclick = () => {
    if (promptCallback) promptCallback(el.promptInput.value);
    hidePrompt();
};
el.promptCancel.onclick = hidePrompt;
el.promptInput.onkeydown = (e) => {
    if (e.key === 'Enter') el.promptOk.click();
    if (e.key === 'Escape') hidePrompt();
};

// showConfirm(title, callback): callback gets true (OK) or false (Cancel).
function showConfirm(title, callback) {
    el.confirmTitle.innerText = title;
    el.confirmModal.classList.remove('hidden');
    confirmCallback = callback;
}

function hideConfirm() {
    el.confirmModal.classList.add('hidden');
    confirmCallback = null;
}

el.confirmOk.onclick = () => {
    if (confirmCallback) confirmCallback(true);
    hideConfirm();
};
el.confirmCancel.onclick = () => {
    if (confirmCallback) confirmCallback(false);
    hideConfirm();
};

// showCustomAlert(message, title): simple message popup with an OK button.
function showCustomAlert(message, title = "Notice") {
    el.alertTitle.innerText = title;
    el.alertMessage.innerText = message;
    el.alertModal.classList.remove('hidden');
}
el.alertOk.onclick = () => {
    el.alertModal.classList.add('hidden');
};

// ---- Playlists UI ----
// Draw the grid of playlist cards. First two cards are special: '+' (new) and IMPORT.
// Playlist names are cut to 12 characters (UI is small).
// Drag and drop: drag a playlist card to change the order, or drop a TRACK on a card to MOVE it to that playlist.
// Names are cleaned with escapeHtml before they go into innerHTML.
function renderPlaylistsGrid() {
    el.playlistsGrid.innerHTML = '';

    const addCard = document.createElement('div');
    addCard.className = 'playlist-card';
    addCard.innerHTML = '<div class="playlist-card-icon">+</div><div class="playlist-card-title">NEW PLAYLIST</div>';
    addCard.ondragover = (e) => { e.preventDefault(); addCard.classList.add('drag-over'); };
    addCard.ondragleave = () => addCard.classList.remove('drag-over');
    addCard.ondrop = (e) => {
        e.preventDefault();
        addCard.classList.remove('drag-over');
        // Files or a YouTube song dropped here -> make a new playlist for them.
        // Name = the dropped folder (or file) name, max 12 characters like the other names.
        if (dragHasFiles(e) || dragHasYtTrack(e)) {
            const firstFile = dragHasFiles(e) && e.dataTransfer.files[0] ? e.dataTransfer.files[0].path : '';
            const name = (firstFile ? path.basename(firstFile, path.extname(firstFile)) : 'New List').trim().substring(0, 12) || 'New List';
            const newId = playlistMgr.createPlaylist(name);
            handlePlaylistDrop(e, newId, true);
            setTimeout(() => renderPlaylistsGrid(), 0);
            return;
        }
        const data = e.dataTransfer.getData('text/plain');
        if (data && data.startsWith('playlist_')) {
            const fromIndex = parseInt(data.replace('playlist_', ''));
            playlistMgr.movePlaylist(fromIndex, 0);
            setTimeout(() => renderPlaylistsGrid(), 50);
        }
    };
    addCard.onclick = () => {
        if (isPlaylistDragging) return;
        showPrompt("New Playlist Name:", "", (name) => {
            if (name && name.trim()) {
                playlistMgr.createPlaylist(name.trim().substring(0, 12));
                renderPlaylistsGrid();
            }
        }, 12);
    };
    el.playlistsGrid.appendChild(addCard);

    // IMPORT card -> opens the import popup
    const importCard = document.createElement('div');
    importCard.className = 'playlist-card';
    importCard.innerHTML = '<div class="playlist-card-icon"><span class="import-music-badge"><span class="import-music-badge-plus">+</span><span>🎵</span></span></div><div class="playlist-card-title">IMPORT</div>';
    importCard.onclick = () => {
        if (isPlaylistDragging) return;
        openImportModal();
    };
    el.playlistsGrid.appendChild(importCard);

    // One card for every playlist (can be edited with the pencil, deleted with the X, dragged)
    playlistMgr.getAllPlaylists().forEach((p, index) => {
        const card = document.createElement('div');
        card.className = 'playlist-card';
        card.draggable = true;
        
        card.innerHTML = `
            <button class="card-action-btn edit" title="Rename">✏️</button>
            <button class="card-action-btn delete" title="Delete">❌</button>
            <div class="playlist-card-icon">🎵</div>
            <div class="playlist-card-title">${escapeHtml(p.name)}</div>
            <div class="playlist-card-count">${p.tracks.length} tracks</div>
        `;

        card.ondragstart = (e) => {
            isPlaylistDragging = true;
            e.dataTransfer.setData('text/plain', 'playlist_' + index);
            card.style.opacity = '0.5';
        };
        card.ondragend = () => {
            card.style.opacity = '1';
            setTimeout(() => isPlaylistDragging = false, 100);
        };

        card.ondragover = (e) => {
            e.preventDefault();
            card.classList.add('drag-over');
        };
        card.ondragleave = () => card.classList.remove('drag-over');
        card.ondrop = (e) => {
            e.preventDefault();
            card.classList.remove('drag-over');
            // Files from Windows Explorer or a song from the YouTube search -> add to this playlist (playlistTools.js).
            if (handlePlaylistDrop(e, p.id)) return;
            const data = e.dataTransfer.getData('text/plain');
            if (data && data.startsWith('playlist_')) {
                const fromIndex = parseInt(data.replace('playlist_', ''));
                if (fromIndex !== index) {
                    playlistMgr.movePlaylist(fromIndex, index);
                    setTimeout(() => renderPlaylistsGrid(), 50);
                }
            } else if (data && data.startsWith('track_')) {
                const trackIdx = parseInt(data.replace('track_', ''));
                const activeP = playlistMgr.getPlaylist(playlistMgr.activeId);
                if (activeP && p.id !== activeP.id && activeP.tracks[trackIdx]) {
                    const track = activeP.tracks[trackIdx];
                    activeP.tracks.splice(trackIdx, 1);
                    // Do not add the same song two times (a playlist must not have the same url twice).
                    if (!p.tracks.some(t => t.url === track.url)) p.tracks.push(track);
                    playlistMgr.save();
                    renderPlaylistDetail(); 
                }
            }
        };

        // Click on the card: pencil = rename, X = delete (asks first), else open the playlist
        card.onclick = (e) => {
            if (isPlaylistDragging) return;
            if (e.target.classList.contains('edit')) {
                showPrompt("Rename Playlist:", p.name, (newName) => {
                    if (newName && newName.trim()) {
                        p.name = newName.trim().substring(0, 12);
                        playlistMgr.save();
                        renderPlaylistsGrid();
                    }
                }, 12);
                return;
            }
            if (e.target.classList.contains('delete')) {
                showConfirm(`Delete '${p.name}'?`, (confirmed) => {
                    if (confirmed) {
                        if (!playlistMgr.deletePlaylist(p.id)) {
                            showCustomAlert("Cannot delete the last playlist!", "Error");
                        }
                        renderPlaylistsGrid();
                    }
                });
                return;
            }

            playlistMgr.setActive(p.id);
            openPlaylistDetail();
        };

        el.playlistsGrid.appendChild(card);
    });
}

// Switch between the grid view and the detail view of the playlists panel.
// A new playlist always opens with an empty search box.
function openPlaylistDetail() {
    el.playlistsGridView.style.display = 'none';
    el.playlistDetailView.style.display = 'flex';
    el.playlistSearchInput.value = '';
    renderPlaylistDetail();
}

function openPlaylistsGrid() {
    el.playlistDetailView.style.display = 'none';
    el.playlistsGridView.style.display = 'flex';
    renderPlaylistsGrid();
}

el.backToGridBtn.onclick = openPlaylistsGrid;

// Draw the songs of the ACTIVE playlist. Current song has the 'current' class (color + a ▶️ from CSS).
// Each row: click = play, ➕ = add to queue, ✏️ = rename, ❌ = remove. Rows can be dragged to reorder.
// Search box: only the songs whose name has the typed text are shown (the numbers stay the real place in the list).
// While a search is active, the rows cannot be dragged, because the order you see is not the full list.
function renderPlaylistDetail() {
    const activeP = playlistMgr.getPlaylist(playlistMgr.activeId);
    if (!activeP) return;

    el.currentPlaylistTitle.innerText = activeP.name;
    el.favList.innerHTML = '';
    const filter = el.playlistSearchInput.value.trim().toLowerCase();
    el.playlistSearchClear.style.visibility = filter ? 'visible' : 'hidden';

    if (activeP.tracks.length === 0) {
        el.favList.innerHTML = '<p class="list-empty">EMPTY LIST</p>';
        return;
    }

    // The rows are built in a fragment and added to the page at once (one layout, not one for each row).
    const rows = document.createDocumentFragment();
    let shown = 0;
    activeP.tracks.forEach((track, index) => {
        if (filter && !String(track.title || '').toLowerCase().includes(filter)) return;
        shown++;
        const div = document.createElement('div');
        div.className = 'fav-item';
        div.draggable = !filter;
        div.trackUrl = track.url; // used by markCurrentRow

        // is this row the song that plays now?
        const isCurrent = (currentTrackData && currentTrackData.url === track.url);

        div.innerHTML = `
            <div class="row-title${isCurrent ? ' current' : ''}">${index + 1}. ${escapeHtml(track.title)}</div>
            <div class="row-buttons">
                <button class="row-btn add-queue-btn" title="Add to Queue">➕</button>
                <button class="row-btn edit-track-btn" title="Rename">✏️</button>
                <button class="row-btn delete-btn" title="Remove">❌</button>
            </div>
        `;

        // drag and drop inside the playlist = change the order
        div.ondragstart = (e) => {
            e.dataTransfer.setData('text/plain', 'track_' + index);
            div.style.opacity = '0.5';
        };
        div.ondragend = () => div.style.opacity = '1';
        div.ondragover = (e) => e.preventDefault();
        div.ondrop = (e) => {
            e.preventDefault();
            const data = e.dataTransfer.getData('text/plain');
            if (data.startsWith('track_') && !filter) {
                const fromIndex = parseInt(data.replace('track_', ''));
                playlistMgr.move(fromIndex, index);
                renderPlaylistDetail();
            }
        };

        // click on the row (but not on the small buttons) = play this song from this playlist
        div.onclick = (e) => {
            if (e.target.closest('.delete-btn') || e.target.closest('.edit-track-btn') || e.target.closest('.add-queue-btn')) return;
            playTrack(track, playlistMgr.activeId, false);
        };

        // rename: also updates the title on the main player and the Mini Player if it is the current song
        const editBtn = div.querySelector('.edit-track-btn');
        editBtn.onclick = () => {
            showPrompt("Rename Track:", track.title, (newName) => {
                if (newName && newName.trim()) {
                    track.title = newName.trim();
                    playlistMgr.save();
                    renderPlaylistDetail();
                    
                    if (currentTrackData && currentTrackData.url === track.url) {
                        currentTrackData.title = track.title;
                        el.title.innerText = track.title.toUpperCase();
                        syncPipTrackInfo(currentTrackData);
                    }
                }
            });
        };

        const delBtn = div.querySelector('.delete-btn');
        delBtn.onclick = () => {
            showConfirm(`Remove from playlist?`, (confirmed) => {
                if (confirmed) {
                    playlistMgr.remove(track.url);
                    renderPlaylistDetail();
                    checkFavStatus();
                }
            });
        };

        // add to queue (queue.js); if the queue was empty and nothing plays yet, it starts playing now
        div.querySelector('.add-queue-btn').onclick = (e) => {
            e.stopPropagation();
            addToQueue(track);
        };

        rows.appendChild(div);
    });

    if (shown === 0) el.favList.innerHTML = '<p class="list-empty">NO MATCH</p>';
    else el.favList.appendChild(rows);
}

// Song changed: move the 'current' class to the new song's row. Much faster than drawing the list again.
function markCurrentRow() {
    const url = currentTrackData ? currentTrackData.url : null;
    for (const row of el.favList.children) {
        if (!row.trackUrl) continue;
        const title = row.firstElementChild;
        const isCurrent = row.trackUrl === url;
        if (title.classList.contains('current') !== isCurrent) title.classList.toggle('current', isCurrent);
    }
}

// Search box of the open playlist. The list is drawn again a moment after the last key
// (not on every key), so typing stays fast in a big playlist. Escape or × = clear the search.
let playlistSearchTimer = null;
el.playlistSearchInput.oninput = () => {
    clearTimeout(playlistSearchTimer);
    playlistSearchTimer = setTimeout(renderPlaylistDetail, 120);
};
function clearPlaylistSearch() {
    clearTimeout(playlistSearchTimer);
    el.playlistSearchInput.value = '';
    renderPlaylistDetail();
}
el.playlistSearchInput.onkeydown = (e) => {
    if (e.key === 'Escape') {
        clearPlaylistSearch();
        el.playlistSearchInput.blur();
    }
};
el.playlistSearchClear.onclick = clearPlaylistSearch;

// Check if the current song is in ANY playlist, and update the heart button (main + Mini Player).
// Call this every time the song or a playlist changes.
function checkFavStatus() {
    if (!currentTrackData) {
        if (el.favBtn) el.favBtn.classList.remove('active');
        return;
    }
    const isFav = playlistMgr.getAllPlaylists().some(p => p.tracks.some(t => t.url === currentTrackData.url));
    if (el.favBtn) el.favBtn.classList.toggle('active', isFav);
}

// Heart button -> open the 'add to playlist' popup for the current song.
el.favBtn.onclick = () => {
    if (!currentTrackData) {
        showCustomAlert("Play a track first!", "Oops!");
        return;
    }
    openAddTrackModal(currentTrackData);
};

// Open/close the side panel. The window also gets wider: 635 px open, 340 px closed (base size, without scale).
// When closing, we wait 300 ms (CSS animation time) before making the window smaller.
// If you change the panel width in CSS, change 635 here, in settings.js (for the settings panel) and in resolveScale() in main.js.
let playlistResizeTimeout = null;
el.listToggle.onclick = () => {
    clearTimeout(playlistResizeTimeout);
    isPlaylistOpen = !isPlaylistOpen;
    if (isPlaylistOpen) {
        // The settings panel (settings.js) uses the same slot, close it first.
        if (typeof closeSettingsPanel === 'function') closeSettingsPanel(true);
        ipcRenderer.send('resize-window', 635, 545);
        el.playlistSidebar.classList.add('active');
        // The lists are not drawn while the panel is closed (see refreshSidebarLists), so draw them now.
        refreshSidebarLists();
    } else {
        el.playlistSidebar.classList.remove('active');
        playlistResizeTimeout = setTimeout(() => {
            if (!isPlaylistOpen) {
                ipcRenderer.send('resize-window', 340, 545);
            }
        }, 300);
    }
};

// ---- PLAYING MUSIC ----
// playTrack(track, forcePlaylistId, isFromQueue): the main function to play a song.
//   - if the song is in a playlist, remember it (lastPlaylistTrack/Id) so next/prev work
//   - YOUTUBE: ask main.js for the audio stream link (yt-get-stream). If it fails, try again with forceRefresh.
//     If play() fails (old link), get a new link and try one more time.
//   - LOCAL: read the cover from the file if there is none, then play the file path directly.
//   - after it starts: update title, play button, heart, preload the next song, redraw lists, sync Mini Player
// Effects 'slow'/'fast' are set again here because a new song can reset the speed.
// playRequestId: every call gets a new number. After each await we check it, so if the user clicked
// another song in the meantime, the old (slower) answer does not start the wrong song.
let playRequestId = 0;

// Update the song lists of the side panel, but only when the panel is open.
// The playlist rows are not built again, only the "now playing" mark moves (see markCurrentRow).
function refreshSidebarLists() {
    if (!isPlaylistOpen) return;
    if (el.playlistDetailView.style.display !== 'none') markCurrentRow();
    renderQueue();
}

async function playTrack(track, forcePlaylistId = null, isFromQueue = false) {
    const requestId = ++playRequestId;
    streamRecoverTried = false;
    if (!isFromQueue) {
        let pId = forcePlaylistId || playlistMgr.activeId;
        let p = playlistMgr.getPlaylist(pId);
        let list = p ? p.tracks : [];
        if (list.some(t => t.url === track.url)) {
            lastPlaylistTrack = track;
            lastPlaylistId = pId;
        }
    }
    el.title.innerText = "LOADING...";
    
    if (el.slow && el.slow.classList.contains('active')) player.setSpeed('slow');
    else if (el.speed && el.speed.classList.contains('active')) player.setSpeed('fast');
    
    // YouTube song
    if (track.type === 'youtube') {
        let result = await ipcRenderer.invoke('yt-get-stream', track.url);
        if (requestId !== playRequestId) return;
        if (!result.success) {
            result = await ipcRenderer.invoke('yt-get-stream', track.url, true);
            if (requestId !== playRequestId) return;
        }
        if (result.success) {
            // If the link does not work, the 'error' event gets a new link (see recoverStream below).
            player.play(result.url).catch(() => {});
            el.title.innerText = track.title.toUpperCase();
            
            currentTrackData = track;
            onTrackStarted(track); // A/B loop of this song + end checks (playbackTools.js)
            el.playBtn.innerText = "❚❚";
            checkFavStatus();
            preloadNextTrack();
            refreshSidebarLists();
            syncPipTrackInfo(track);
        } else {
            showCustomAlert("Broken link or no internet.", "Error");
            el.title.innerText = "ERROR";
        }
    // Local file song
    } else if (track.type === 'local') {
        if (!track.thumbnail || track.thumbnail === 'assets/icon.png') {
            try {
                const cover = await ipcRenderer.invoke('get-local-cover', track.url);
                if (cover) {
                    track.thumbnail = cover;
                    playlistMgr.save();
                }
            } catch (e) { }
            if (requestId !== playRequestId) return;
        }
        player.play(track.url);
        el.title.innerText = track.title.toUpperCase();

        currentTrackData = track;
        onTrackStarted(track);
        el.playBtn.innerText = "❚❚";
        checkFavStatus();
        preloadNextTrack();
        refreshSidebarLists();
        syncPipTrackInfo(track);
    }
}

// ---- Local file: pick an mp3 -> play it (file name without extension becomes the title) ----
el.localBtn.onclick = () => el.fileInput.click();

el.fileInput.onchange = async (e) => {
    const file = e.target.files[0];
    if (file) {
        let cover = null;
        try {
            cover = await ipcRenderer.invoke('get-local-cover', file.path);
        } catch (err) { }
        playTrack({
            title: file.name.replace(/\.[^/.]+$/, ""),
            url: file.path,
            thumbnail: cover || 'assets/icon.png',
            type: 'local'
        });
    }
};

// ---- Themes: click a dot -> change data-theme on <html> (CSS uses it) and save to localStorage.
// 'default' = no attribute. The saved theme is loaded when the app starts.
el.themeDots.forEach(dot => {
    dot.onclick = () => {
        const theme = dot.getAttribute('data-theme');
        if (theme === 'default') document.documentElement.removeAttribute('data-theme');
        else document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem('pixel_theme', theme);
    };
});
// ---- Border widths for every UI size ----
// The UI size is a zoom (main.js). With a zoom below 1, a 2px border is for example 1.8 screen pixels, and the browser
// rounds it down to 1 pixel, so frames look thin or disappear. Here we change --b2, --b3, --b4 (used in style.css)
// to the closest WHOLE number of screen pixels. devicePixelRatio = screen pixels for one CSS pixel (includes the zoom).
let lastBorderRatio = 0;
function updateBorderWidths() {
    const ratio = window.devicePixelRatio || 1;
    if (ratio === lastBorderRatio) return;
    lastBorderRatio = ratio;
    [2, 3, 4].forEach(n => {
        const screenPixels = Math.max(1, Math.round(n * ratio));
        // + 0.02: a tiny extra, so a rounding error (1.9999 screen pixels) is never cut down to 1 pixel by the browser.
        document.documentElement.style.setProperty('--b' + n, ((screenPixels + 0.02) / ratio) + 'px');
    });
}
updateBorderWidths();

// ---- Font sizes for every UI size ----
// The pixel font (Press Start 2P) looks right only when its size is a whole number of screen pixels.
// With UI size 90%, 8px is 7.2 screen pixels and Windows drops one pixel row of the letters (B looks like D, f like t).
// So every px font size in style.css is changed to the closest whole number of screen pixels, like the borders above.
// Never under 7 screen pixels: this font cannot draw its letters with 6 pixels (BASS looks like DASS).
// The sizes from the file are read once at start, so every zoom change starts from them.
// (Sizes with clamp() in the Mini Player are not changed, they grow with the window.)
const baseFontSizes = []; // [rule style, size in px from style.css]
function collectFontSizes(rules) {
    for (const rule of rules) {
        if (rule.style && rule.style.fontSize.endsWith('px')) baseFontSizes.push([rule.style, parseFloat(rule.style.fontSize)]);
        if (rule.cssRules) collectFontSizes(rule.cssRules); // rules inside @media and similar
    }
}
for (const sheet of document.styleSheets) {
    try { collectFontSizes(sheet.cssRules); } catch (e) { } // a sheet from another place cannot be read
}
let lastFontRatio = 0;
function updateFontSizes() {
    const ratio = window.devicePixelRatio || 1;
    if (ratio === lastFontRatio) return;
    lastFontRatio = ratio;
    baseFontSizes.forEach(([style, px]) => {
        const screenPixels = Math.max(Math.min(7, Math.round(px)), Math.round(px * ratio));
        style.fontSize = (screenPixels / ratio) + 'px';
    });
}
updateFontSizes();

// a zoom change also fires "resize"
window.addEventListener('resize', () => {
    updateBorderWidths();
    updateFontSizes();
});

let savedTheme = localStorage.getItem('pixel_theme');
// Some themes were renamed or replaced. Move old saved choices to the new name:
// "sunset" is now "peach", "lavender" is now "silver" (light grey), and some colors got fruit names.
const renamedThemes = { sunset: 'peach', lavender: 'silver', yellow: 'banana', pink: 'strawberry', blue: 'blueberry' };
if (renamedThemes[savedTheme]) {
    savedTheme = renamedThemes[savedTheme];
    localStorage.setItem('pixel_theme', savedTheme);
}
if (savedTheme && savedTheme !== 'default') document.documentElement.setAttribute('data-theme', savedTheme);

// Open/close the YouTube search panel (stopPropagation so other click handlers do not close it).
el.ytToggle.onclick = (e) => {
    if (e) e.stopPropagation();
    el.ytPanel.classList.toggle('hidden');
};

el.ytClose.onclick = (e) => {
    if (e) e.stopPropagation();
    el.ytPanel.classList.add('hidden');
};

// Double click on the dark background of a popup = close it and clear its callback.
document.addEventListener('dblclick', (e) => {
    if (e.target.classList.contains('custom-modal')) {
        e.target.classList.add('hidden');
        if (e.target === el.promptModal) promptCallback = null;
        if (e.target === el.confirmModal) confirmCallback = null;
        if (e.target === el.addModal) pendingTrackToAdd = null;
    }
});

// Popup: choose a playlist for the song (trackData). Does nothing if the song is already in that playlist.
// After adding, refresh the playlist views if the side panel is open.
function openAddTrackModal(trackData) {
    pendingTrackToAdd = trackData;
    el.modalGrid.innerHTML = '';
    
    playlistMgr.getAllPlaylists().forEach(p => {
        const card = document.createElement('div');
        card.className = 'playlist-card';
        card.innerHTML = `<div class="playlist-card-icon">🎵</div><div class="playlist-card-title">${escapeHtml(p.name)}</div>`;
        card.onclick = () => {
            const exists = p.tracks.some(t => t.url === pendingTrackToAdd.url);
            if (!exists) {
                p.tracks.push(pendingTrackToAdd);
                playlistMgr.save();
                checkFavStatus(); 
            }
            el.addModal.classList.add('hidden');
            pendingTrackToAdd = null;
            
            if (isPlaylistOpen) {
                renderPlaylistsGrid();
                if (el.playlistDetailView.style.display !== 'none' && playlistMgr.activeId === p.id) {
                    renderPlaylistDetail();
                }
            }
        };
        el.modalGrid.appendChild(card);
    });
    
    el.addModal.classList.remove('hidden');
}

// X button of the add-to-playlist popup
el.closeAddModalBtn.onclick = () => {
    el.addModal.classList.add('hidden');
    pendingTrackToAdd = null;
};

// ---- YouTube search panel ----
// Clear button: empty input + show default text. Enter key = search.
el.ytClearBtn.onclick = () => {
    el.ytInput.value = '';
    el.ytResults.innerHTML = '<p class="yt-hint">SEARCH TO PLAY</p>';
};

el.ytInput.onkeydown = (e) => {
    if (e.key === 'Enter') el.ytSearchBtn.click();
};

// Search button: ask main.js ('yt-search-list'), then draw the results.
// Each result: click = play, ➕ = queue, ❤ = add to playlist (popup). Title is cut to 30 characters.
el.ytSearchBtn.onclick = async () => {
    const query = el.ytInput.value;
    if (!query) return;

    el.ytResults.innerHTML = '<p class="list-empty">Searching...</p>';

    try {
        const videos = await ipcRenderer.invoke('yt-search-list', query);
        el.ytResults.innerHTML = '';

        if (!videos || videos.length === 0) {
            el.ytResults.innerHTML = '<p class="list-empty">NO RESULTS</p>';
            return;
        }

        videos.forEach(v => {
            const div = document.createElement('div');
            div.className = 'yt-item';

            const isFav = playlistMgr.getAllPlaylists().some(p => p.tracks.some(t => t.url === v.url));

            div.innerHTML = `
                <img src="${escapeHtml(v.thumbnail)}" referrerpolicy="no-referrer" class="yt-thumb">
                <div class="yt-meta"><div class="yt-meta-title">${escapeHtml(v.title)}</div><div class="yt-meta-time">${escapeHtml(v.timestamp)}</div></div>
                <div class="row-buttons">
                    <button class="heart-btn add-queue-btn-yt" title="Add to Queue">➕</button>
                    <button class="heart-btn add-fav-btn ${isFav ? 'active' : ''}">❤</button>
                </div>
            `;
            
            // Drag the result onto a playlist card (or the open playlist) to add it there (see playlistTools.js).
            div.draggable = true;
            div.ondragstart = (e) => {
                e.dataTransfer.setData(YT_DRAG_TYPE, JSON.stringify({ title: v.title, url: v.url, thumbnail: v.thumbnail }));
                e.dataTransfer.effectAllowed = 'copy';
            };

            div.onclick = (e) => {
                if(e.target.closest('.add-fav-btn') || e.target.closest('.add-queue-btn-yt')) return;
                playTrack({ title: v.title, url: v.url, thumbnail: v.thumbnail, type: 'youtube' });
            };
            
            div.querySelector('.add-queue-btn-yt').onclick = (e) => {
                e.stopPropagation();
                addToQueue({ title: v.title, url: v.url, thumbnail: v.thumbnail, type: 'youtube' });
            };
            
            const heartBtn = div.querySelector('.add-fav-btn');
            if (heartBtn) {
                heartBtn.onclick = (e) => {
                    e.stopPropagation();
                    openAddTrackModal({ title: v.title, url: v.url, thumbnail: v.thumbnail, type: 'youtube' });
                };
            }
            
            el.ytResults.appendChild(div);
        });
    } catch (err) {
        el.ytResults.innerHTML = '<p class="list-empty list-error">ERROR</p>';
    }
};

// Main play/pause button. Mini Player icon is updated too.
el.playBtn.onclick = () => {
    const isPlaying = player.togglePlay();
    el.playBtn.innerText = isPlaying ? "❚❚" : "▶";
    updatePipPlayIcon(isPlaying);
};

// ---- Next / Previous / Shuffle ----
// preloadedNextTrackData = the song we guess will play next (we already asked for its stream link, so it starts fast).
let preloadedNextTrackData = null;
let isShuffleEnabled = false;

// The playlist that next/prev use: the last playlist a song was played from.
// If that playlist was deleted, use the open (active) playlist, else next/prev would do nothing.
function getPlayingPlaylistId() {
    if (lastPlaylistId && playlistMgr.getPlaylist(lastPlaylistId)) return lastPlaylistId;
    return playlistMgr.activeId;
}

// Preload: find the next song and ask main.js for its stream link now (it goes to the cache in main.js).
// Order is the same as playNext: queue first, then playlist (random if shuffle is on).
function preloadNextTrack() {
    if (queue.length > 0) {
        if (queue[0].type === 'youtube') ipcRenderer.invoke('yt-get-stream', queue[0].url).catch(() => {});
        return;
    }
    const pId = getPlayingPlaylistId();
    const p = playlistMgr.getPlaylist(pId);
    if (!p || p.tracks.length === 0) return;
    const list = p.tracks;
    let nextTrack = null;
    let refTrack = lastPlaylistTrack || currentTrackData;
    if (!refTrack) return;
    if (isShuffleEnabled) {
        // Pick a random song that is not the current one. (The old while loop never ended
        // if every song in the list had the same url, and the app froze.)
        const others = list.filter(t => t.url !== refTrack.url);
        nextTrack = others.length ? others[Math.floor(Math.random() * others.length)] : list[0];
    } else {
        const idx = list.findIndex(t => t.url === refTrack.url);
        if (idx !== -1 && idx < list.length - 1) nextTrack = list[idx + 1];
        else if (idx === list.length - 1) nextTrack = list[0];
    }
    preloadedNextTrackData = nextTrack;
    if (nextTrack && nextTrack.type === 'youtube') ipcRenderer.invoke('yt-get-stream', nextTrack.url).catch(() => {});
}

// Go to the next song. Order: 1) queue 2) playlist (uses the preloaded song if it is still valid,
// else random if shuffle, else the next one; at the end it goes back to the first song).
function playNext() {
    if (queue.length > 0) {
        const nextTrack = queue.shift();
        renderQueue();
        playTrack(nextTrack, null, true);
        return;
    }
    const pId = getPlayingPlaylistId();
    const p = playlistMgr.getPlaylist(pId);
    if (!p || p.tracks.length === 0) return;
    const list = p.tracks;
    
    if (preloadedNextTrackData && list.some(t => t.url === preloadedNextTrackData.url)) {
        playTrack(preloadedNextTrackData, pId, false);
    } else {
        if (isShuffleEnabled) {
            let rIdx = Math.floor(Math.random() * list.length);
            playTrack(list[rIdx], pId, false);
        } else {
            let refTrack = lastPlaylistTrack || currentTrackData;
            if (!refTrack) return;
            const idx = list.findIndex(t => t.url === refTrack.url);
            if (idx !== -1 && idx < list.length - 1) playTrack(list[idx + 1], pId, false);
            else playTrack(list[0], pId, false);
        }
    }
}

// Go to the previous song in the playlist (from the first song it goes to the last one).
function playPrev() {
    const pId = getPlayingPlaylistId();
    const p = playlistMgr.getPlaylist(pId);
    if (!p || p.tracks.length === 0) return;
    const list = p.tracks;
    let refTrack = lastPlaylistTrack || currentTrackData;
    if (!refTrack) return;
    const idx = list.findIndex(t => t.url === refTrack.url);
    if (idx > 0) playTrack(list[idx - 1], pId, false);
    else playTrack(list[list.length - 1], pId, false);
}

// 'add-btn' = next button. restartBtn = previous button.
// Previous button, Alt+Left and the Mini Player previous button all use restartOrPlayPrev:
// if the song is playing for more than 3 seconds, restart the song; if not, go to the previous song.
// With an A/B loop (playbackTools.js) "restart" means: go back to A, not to 0:00.
function restartOrPlayPrev() {
    const start = isAbActive() ? abStart : 0;
    if (player.currentTime > start + 3) player.currentTime = start;
    else playPrev();
}
if (el.addBtn) el.addBtn.onclick = playNext;
if (el.restartBtn) el.restartBtn.onclick = restartOrPlayPrev;

// ---- Effect buttons ----
// Slow and Speed cannot be ON together (turning one on turns the other off). Click again = normal speed.
el.slow.onclick = () => {
    if (el.slow.classList.toggle('active')) {
        el.speed.classList.remove('active');
        player.setSpeed('slow');
    } else player.setSpeed('normal');
};

el.speed.onclick = () => {
    if (el.speed.classList.toggle('active')) {
        el.slow.classList.remove('active');
        player.setSpeed('fast');
    } else player.setSpeed('normal');
};

// 8D, Bass, Reverb, Muffle: toggle the 'active' class and tell the audio player.
el.btn8d.onclick = () => player.set8D(el.btn8d.classList.toggle('active'));
el.bass.onclick = () => player.setBass(el.bass.classList.toggle('active'));
el.reverb.onclick = () => { el.reverb.classList.toggle('active'); player.setReverb(el.reverb.classList.contains('active')); };
el.muffle.onclick = () => { el.muffle.classList.toggle('active'); player.setMuffled(el.muffle.classList.contains('active')); };

// Volume slider (0-100) -> player volume (0-1). Also copy the value to the Mini Player slider.
el.vol.oninput = () => {
    player.setVolume(el.vol.value / 100);
    if (el.pipVolSlider) {
        el.pipVolSlider.value = el.vol.value;
        el.pipVolSlider.style.setProperty('--pip-vol-pct', el.vol.value + '%');
    }
};
// Mouse wheel = volume, only after a click on the volume slider (it has the focus until you click something else).
// Without the click the wheel does nothing, so the volume cannot change by accident.
document.querySelector('.controls-area').addEventListener('wheel', (e) => {
    if (document.activeElement !== el.vol || !e.deltaY) return;
    e.preventDefault();
    changeVolume(e.deltaY < 0 ? 4 : -4);
}, { passive: false });

// Loop: repeat the same song. Shuffle: random next song (preload again because the next song can change).
el.loop.onclick = () => { el.loop.classList.toggle('active'); player.setLoop(el.loop.classList.contains('active')); };
el.shuffle.onclick = () => {
    isShuffleEnabled = !isShuffleEnabled;
    el.shuffle.classList.toggle('active', isShuffleEnabled);
    if (currentTrackData) preloadNextTrack();
};

// When a song ends: go to the next one, but only if loop is OFF (with loop ON audio.loop repeats by itself).
// handleSongEnd (playbackTools.js) also handles the A/B loop and the crossfade.
player.onEnded(() => {
    if (!el.loop.classList.contains('active')) handleSongEnd();
});

// ---- Broken YouTube link ----
// YouTube stream links stop working after some hours. If the song was paused for a long time
// (or the link was bad from the start), the audio element gives an 'error'. Then we get a NEW link
// and go on from the same second. Only one try, until the song plays again, so it never loops forever.
let streamRecoverTried = false;
player.on('playing', () => { streamRecoverTried = false; });

async function recoverStream() {
    const track = currentTrackData;
    if (!track || track.type !== 'youtube' || streamRecoverTried) return;
    streamRecoverTried = true;
    const requestId = playRequestId;
    const resumeAt = player.currentTime || 0;
    el.title.innerText = "LOADING...";
    const result = await ipcRenderer.invoke('yt-get-stream', track.url, true);
    // The user started another song in the meantime -> do nothing.
    if (requestId !== playRequestId) return;
    el.title.innerText = track.title.toUpperCase();
    if (!result.success) {
        el.playBtn.innerText = "▶";
        updatePipPlayIcon(false);
        return;
    }
    player.play(result.url).then(() => {
        if (resumeAt > 0) player.currentTime = resumeAt;
    }).catch(() => {});
    el.playBtn.innerText = "❚❚";
    updatePipPlayIcon(true);
}
player.onError(recoverStream);

// ---- Progress bar ----
// isDragging = user is moving the bar, so we do not update it from the audio time (it would jump).
// Updates both the main bar and the Mini Player bar, and the time texts.
// The time texts change only once a second, so they are written only when the text is new (no work for nothing).
let isDragging = false;
let shownCurrTime = '';
let shownDurTime = '';
player.onTimeUpdate((curr, total) => {
    onPlaybackTime(curr, total); // crossfade + end silence (playbackTools.js)
    if (!isDragging) {
        const pct = total ? (curr / total) * 100 : 0;
        const cTime = formatTime(curr);
        const dTime = formatTime(total);
        el.progressBar.value = pct;
        if (el.pipProgressBar) {
            el.pipProgressBar.value = pct;
            el.pipProgressBar.style.setProperty('--pip-prog-pct', pct + '%');
        }
        if (cTime !== shownCurrTime) {
            shownCurrTime = cTime;
            el.currTime.textContent = cTime;
            if (el.pipCurrTime) el.pipCurrTime.textContent = cTime;
        }
        if (dTime !== shownDurTime) {
            shownDurTime = dTime;
            el.durTime.textContent = dTime;
            if (el.pipDurTime) el.pipDurTime.textContent = dTime;
        }
    }
});

// While dragging: only show the new time text. When released (onchange): jump to that time.
el.progressBar.oninput = () => {
    isDragging = true;
    shownCurrTime = ''; // the text now shows the drag time, so write the real time again after it
    const val = el.progressBar.value;
    const duration = player.duration;
    if (duration) el.currTime.innerText = formatTime((val / 100) * duration);
};

el.progressBar.onchange = () => {
    player.setTime(el.progressBar.value);
    isDragging = false;
    el.progressBar.blur();
};

// Close button closes the window (app quits when all windows are closed, see main.js). Minimize goes to main.js.
el.closeBtn.onclick = () => window.close();
el.minBtn.onclick = () => ipcRenderer.send('minimize-app');

// Seconds -> 'm:ss' text. Gives '0:00' if the value is empty or not a number.
function formatTime(s) {
    if (!s || isNaN(s)) return "0:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
}

// First start: set the volume from the slider and sync the Mini Player slider. Then draw the playlist grid.
player.setVolume(el.vol.value / 100);
if (el.pipVolSlider) {
    el.pipVolSlider.value = el.vol.value;
    el.pipVolSlider.style.setProperty('--pip-vol-pct', el.vol.value + '%');
}

renderPlaylistsGrid();


// ---- Global shortcuts ----
// These messages come from main.js (Alt+P, Alt+Right, Alt+Left, Alt+plus, Alt+minus).
// Previous: if the song is playing more than 3 seconds, restart it first.
ipcRenderer.on('global-shortcut-play-pause', () => {
    el.playBtn.click();
});
ipcRenderer.on('global-shortcut-next', () => {
    playNext();
});
ipcRenderer.on('global-shortcut-prev', restartOrPlayPrev);

// Change the volume by 'delta' percent (limit 0-100). Keeps both sliders and the mute icon in sync. Shortcuts use +2 / -2.
function changeVolume(delta) {
    let currentVol = parseFloat(el.vol.value);
    let newVol = Math.min(100, Math.max(0, currentVol + delta));
    el.vol.value = newVol;
    player.setVolume(newVol / 100);
    syncPipVolume(newVol);
}

ipcRenderer.on('global-shortcut-vol-up', () => {
    changeVolume(2);
});

ipcRenderer.on('global-shortcut-vol-down', () => {
    changeVolume(-2);
});

// Keyboard inside the app window:
//   Alt + / Alt - = volume (the same as the global shortcuts, for when the window is focused)
//   When the side panel is open: Arrow Up/Down and PageUp/PageDown scroll the list that you see
//   (playlist songs, queue, or playlist grid). Ignored when you type in an input.
window.addEventListener('keydown', (e) => {
    if (e.altKey) {
        if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') {
            e.preventDefault();
            changeVolume(2);
        } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
            e.preventDefault();
            changeVolume(-2);
        }
    } else if (isPlaylistOpen && !e.ctrlKey && !e.metaKey) {
        if (document.activeElement && document.activeElement.tagName === 'INPUT') {
            return;
        }
        if (e.key === 'ArrowUp' || e.key === 'PageUp') {
            e.preventDefault();
            const delta = e.key === 'PageUp' ? -200 : -60;
            if (el.playlistDetailView && el.playlistDetailView.style.display !== 'none') {
                el.favList.scrollBy({ top: delta, behavior: 'smooth' });
            } else if (el.queueContainer && el.queueContainer.style.display === 'flex') {
                el.queueList.scrollBy({ top: delta, behavior: 'smooth' });
            } else if (el.playlistsGridView) {
                el.playlistsGridView.scrollBy({ top: delta, behavior: 'smooth' });
            }
        } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
            e.preventDefault();
            const delta = e.key === 'PageDown' ? 200 : 60;
            if (el.playlistDetailView && el.playlistDetailView.style.display !== 'none') {
                el.favList.scrollBy({ top: delta, behavior: 'smooth' });
            } else if (el.queueContainer && el.queueContainer.style.display === 'flex') {
                el.queueList.scrollBy({ top: delta, behavior: 'smooth' });
            } else if (el.playlistsGridView) {
                el.playlistsGridView.scrollBy({ top: delta, behavior: 'smooth' });
            }
        }
    }
});
