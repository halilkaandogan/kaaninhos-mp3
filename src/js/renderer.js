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
//   playlistsUI.js (playlists panel), queue.js (QUEUE tab), importUI.js (import popup), playbackTools.js (A/B loop, crossfade, end silence),
//   settings.js (settings panel),
//   miniPlayer.js (Mini Player), playlistTools.js (drag and drop + playlist checker)
//
// MAP OF THIS FILE (search these words):
//   1) State + element list ('el')       4) Playing: playTrack/playNext/Prev
//   2) Modals (prompt/confirm/alert)     5) Controls: effects, volume, progress bar
//   3) Themes, sizes, YouTube search     6) Shortcuts + keyboard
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
let promptCover = null; // rename popup of a playlist: null = cover not changed, 'auto' = songs' covers, or the path of a picked picture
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
    promptCoverRow: document.getElementById('prompt-cover-row'),
    promptCoverPreview: document.getElementById('prompt-cover-preview'),
    promptCoverPick: document.getElementById('prompt-cover-pick'),
    promptCoverAuto: document.getElementById('prompt-cover-auto'),
    promptCoverFile: document.getElementById('prompt-cover-file'),
    promptDelete: document.getElementById('prompt-delete'),
    playlistEditBtn: document.getElementById('playlist-edit-btn'),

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
// Only one tab is visible at a time. The class 'active' paints the tab button (theme colors, see .tab-btn in base.css).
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
// coverInfo = { view, autoView, onDelete }: for editing a playlist. view = how the cover is now, autoView = how it is with the
// covers of the songs ({ cls, inner } from playlistCoverView in playlistsUI.js). It shows the cover picture, PICK / AUTO and DELETE.
// Then callback gets a second value: null (cover not changed), 'auto' or the path of a picture.
let promptView = null;
let promptAutoView = null;
let promptDeleteCallback = null;

// Puts a cover view in the picture of the popup. Pictures of a collage are loaded here (they only have data-src).
function showPromptCover(view) {
    el.promptCoverPreview.className = 'prompt-cover-preview ' + view.cls.replace('cover', '').trim();
    el.promptCoverPreview.innerHTML = view.inner;
    el.promptCoverPreview.querySelectorAll('img[data-src]').forEach(img => { img.src = img.dataset.src; });
}

function showPrompt(title, defaultValue, callback, maxLength = null, coverInfo = null) {
    promptCover = null;
    promptView = coverInfo ? coverInfo.view : null;
    promptAutoView = coverInfo ? coverInfo.autoView : null;
    promptDeleteCallback = coverInfo && coverInfo.onDelete ? coverInfo.onDelete : null;
    el.promptModal.firstElementChild.classList.toggle('prompt-wide', !!coverInfo);
    el.promptCoverPreview.classList.toggle('hidden', !coverInfo);
    el.promptCoverRow.classList.toggle('hidden', !coverInfo);
    el.promptDelete.classList.toggle('hidden', !promptDeleteCallback);
    if (coverInfo) showPromptCover(promptView);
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
    promptCover = null;
}

el.promptOk.onclick = () => {
    if (promptCallback) promptCallback(el.promptInput.value, promptCover);
    hidePrompt();
};
el.promptDelete.onclick = () => {
    const run = promptDeleteCallback;
    hidePrompt();
    if (run) run();
};
el.promptCoverPick.onclick = () => el.promptCoverFile.click();
el.promptCoverPreview.onclick = () => el.promptCoverFile.click();
el.promptCoverFile.onchange = () => {
    const file = el.promptCoverFile.files[0];
    el.promptCoverFile.value = '';
    if (file && file.path) {
        promptCover = file.path;
        showPromptCover({ cls: 'cover', inner: '<img src="' + require('url').pathToFileURL(file.path).href + '">' });
    }
};
el.promptCoverAuto.onclick = () => {
    promptCover = 'auto';
    showPromptCover(promptAutoView);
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
function showCustomAlert(message, title = "Notice", align = "") {
    el.alertTitle.innerText = title;
    el.alertMessage.innerText = message;
    el.alertMessage.style.textAlign = align; // "left" for a numbered list
    el.alertModal.classList.remove('hidden');
}
el.alertOk.onclick = () => {
    el.alertModal.classList.add('hidden');
};

// Open/close the side panel. The window also gets wider: 667 px open, 340 px closed (base size, without scale).
// When closing, we wait 300 ms (CSS animation time) before making the window smaller.
// If you change the panel width in CSS, change 667 here, in settings.js (for the settings panel) and in resolveScale() in main.js.
let playlistResizeTimeout = null;
el.listToggle.onclick = () => {
    clearTimeout(playlistResizeTimeout);
    isPlaylistOpen = !isPlaylistOpen;
    if (isPlaylistOpen) {
        // The settings panel (settings.js) uses the same slot, close it first.
        if (typeof closeSettingsPanel === 'function') closeSettingsPanel(true);
        ipcRenderer.send('resize-window', 667, 545);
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

// ---- Radio mode ----
// A radio station is a live stream (type 'radio', see radio.js). It has no end, no speed and no next song,
// so setRadioMode(true) puts body.radio-mode (CSS locks those buttons) and shows LIVE instead of the time.
let radioModeOn = false;
function isRadio() {
    return !!currentTrackData && currentTrackData.type === 'radio';
}
function setRadioMode(on) {
    if (on === radioModeOn) return;
    radioModeOn = on;
    document.body.classList.toggle('radio-mode', on);
    el.restartBtn.title = on ? 'Previous station' : 'Previous';
    el.addBtn.title = on ? 'Next station' : 'Next';
    if (on) {
        el.slow.classList.remove('active');
        el.speed.classList.remove('active');
        player.setSpeed('normal');
        abStart = abEnd = null;
        showAbState();
        el.progressBar.value = 100; paintFill(el.progressBar); // a full bar = live
        el.pipProgressBar.value = 100;
        el.pipProgressBar.style.setProperty('--pip-prog-pct', '100%');
        el.currTime.textContent = el.pipCurrTime.textContent = shownCurrTime = 'LIVE';
        el.durTime.textContent = el.pipDurTime.textContent = shownDurTime = '';
    } else {
        el.progressBar.value = 0; paintFill(el.progressBar);
        el.pipProgressBar.value = 0;
        el.pipProgressBar.style.setProperty('--pip-prog-pct', '0%');
        el.currTime.textContent = el.durTime.textContent = shownCurrTime = shownDurTime = "0:00";
        el.pipCurrTime.textContent = el.pipDurTime.textContent = "0:00";
    }
}

// Update the song lists of the side panel, but only when the panel is open.
// The playlist rows are not built again, only the "now playing" mark moves (see markCurrentRow).
function refreshSidebarLists() {
    if (!isPlaylistOpen) return;
    if (el.playlistDetailView.style.display !== 'none') markCurrentRow();
    renderQueue();
}

async function playTrack(track, forcePlaylistId = null, isFromQueue = false) {
    const requestId = ++playRequestId;
    streamRecoverTries = 0;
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
    setRadioMode(track.type === 'radio');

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
        // YouTube sometimes fails for a moment: wait a bit and try one last time before the error message.
        if (!result.success && result.error !== "Live videos cannot be played.") {
            await new Promise(r => setTimeout(r, 2500));
            if (requestId !== playRequestId) return;
            result = await ipcRenderer.invoke('yt-get-stream', track.url, true);
            if (requestId !== playRequestId) return;
        }
        if (result.success) {
            // If the link does not work, the 'error' event gets a new link (see recoverStream below).
            player.play(result.url).catch(() => {});
            el.title.innerText = track.title.toUpperCase();
            
            currentTrackData = track;
            rememberTrack(track);
            onTrackStarted(track); // A/B loop of this song + end checks (playbackTools.js)
            el.playBtn.innerText = "❚❚";
            checkFavStatus();
            preloadNextTrack();
            refreshSidebarLists();
            syncPipTrackInfo(track);
        } else {
            if (await playLocalInstead(track, requestId)) return;
            el.title.innerText = "ERROR";
            showPlayError(result.error === "Live videos cannot be played." ? result.error : null);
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
        player.play(track.url).catch(() => {}); // a missing file gives an 'error' event (see recoverStream)
        el.title.innerText = track.title.toUpperCase();

        currentTrackData = track;
        rememberTrack(track);
        onTrackStarted(track);
        el.playBtn.innerText = "❚❚";
        checkFavStatus();
        preloadNextTrack();
        refreshSidebarLists();
        syncPipTrackInfo(track);
    // Radio station: a live stream, nothing to look up, no A/B loop, no preload.
    } else if (track.type === 'radio') {
        player.play(track.url).catch(() => {}); // a dead stream gives an 'error' event (see recoverStream)
        el.title.innerText = track.title.toUpperCase();
        currentTrackData = track;
        rememberTrack(track);
        el.playBtn.innerText = "❚❚";
        refreshSidebarLists();
        syncPipTrackInfo(track);
    }
}

// ---- Last song ----
// It is saved, so the next start shows it (paused, from the beginning). Nothing is loaded until ▶ is pressed.
// × in the title box clears it, and so does the sleep timer with END SONG / END QUEUE.
const LAST_TRACK_KEY = 'lastTrack';
const titleBox = el.title.parentElement;

function rememberTrack(track) {
    // A radio station is not remembered: the next start opens the home page, not the radio.
    if (track.type === 'radio') {
        localStorage.removeItem(LAST_TRACK_KEY);
        titleBox.classList.add('has-song');
        return;
    }
    // A big cover (data:) is not kept, it is read from the file again.
    const thumbnail = String(track.thumbnail || '').startsWith('data:') ? 'assets/icon.png' : track.thumbnail;
    localStorage.setItem(LAST_TRACK_KEY, JSON.stringify({ track: { ...track, thumbnail }, playlistId: lastPlaylistId }));
    titleBox.classList.add('has-song');
}

function restoreLastTrack() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LAST_TRACK_KEY)); } catch (e) { }
    if (!saved || !saved.track || typeof saved.track.url !== 'string') return;
    if (saved.track.type === 'radio') { localStorage.removeItem(LAST_TRACK_KEY); return; } // saved by an older version
    const list = playlistMgr.getPlaylist(saved.playlistId);
    const inList = list && list.tracks.find(t => t.url === saved.track.url);
    const track = inList || saved.track; // the one in the playlist has the newest name
    currentTrackData = track;
    if (inList) {
        lastPlaylistTrack = track;
        lastPlaylistId = list.id;
    }
    titleBox.classList.add('has-song');
    el.title.innerText = String(track.title).toUpperCase();
    checkFavStatus();
    syncPipTrackInfo(track);
    sendPlayerState();
}

// Back to the look of a first start.
function clearTrack() {
    playRequestId++; // a song that is still loading must not start
    player.unload();
    setRadioMode(false);
    currentTrackData = lastPlaylistTrack = preloadedNextTrackData = null;
    lastPlaylistId = null;
    localStorage.removeItem(LAST_TRACK_KEY);
    titleBox.classList.remove('has-song');
    el.title.innerText = "kaaninho's mp3";
    el.playBtn.innerText = "▶";
    abStart = abEnd = null;
    showAbState();
    el.progressBar.value = 0; paintFill(el.progressBar);
    el.currTime.textContent = el.durTime.textContent = shownCurrTime = shownDurTime = "0:00";
    el.pipProgressBar.value = 0;
    el.pipProgressBar.style.setProperty('--pip-prog-pct', '0%');
    el.pipCurrTime.textContent = el.pipDurTime.textContent = "0:00";
    el.pipSongTitle.innerText = "kaaninho's mp3";
    el.pipSongArtist.innerText = '';
    el.pipCoverImg.src = 'assets/icon.png';
    resetScreenCover(); // the game screen shows the app icon again
    updatePipPlayIcon(false);
    checkFavStatus();
    refreshSidebarLists();
    // The widget and the taskbar buttons too.
    sentState = sentCover = coverColor = '';
    ipcRenderer.send('player-cover', '');
    ipcRenderer.send('player-state', { title: "kaaninho's mp3", playing: false, accent: themeAccent });
}
document.getElementById('title-clear-btn').onclick = clearTrack;
// After all scripts are loaded (the restore uses names from the other files).
window.addEventListener('load', restoreLastTrack);

// ---- No internet: a YouTube song cannot start, so a song from the computer plays ----
// First a local song of the same playlist (the next one after this song), then any playlist.
// Returns false when the internet works (or there is no local song): then the normal error is shown.
let offlineNoticeShown = false; // one notice, until a YouTube song plays again

async function playLocalInstead(track, requestId) {
    const online = await ipcRenderer.invoke('is-online');
    if (online || requestId !== playRequestId) return requestId !== playRequestId;
    const playing = getPlayingPlaylistId();
    const ids = [playing, ...playlistMgr.playlists.map(p => p.id)];
    for (const id of ids) {
        const p = playlistMgr.getPlaylist(id);
        if (!p) continue;
        const at = p.tracks.findIndex(t => t.url === track.url) + 1; // 0 when the song is not in this list
        for (const local of [...p.tracks.slice(at), ...p.tracks.slice(0, at)]) {
            if (local.type !== 'local') continue;
            const answer = await ipcRenderer.invoke('check-track', { type: local.type, url: local.url });
            if (requestId !== playRequestId) return true;
            if (answer.status !== 'ok') continue;
            playTrack(local, id, false);
            if (!offlineNoticeShown) showCustomAlert("No internet. Playing a song from your computer.");
            offlineNoticeShown = true;
            return true;
        }
    }
    return false;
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
// rounds it down to 1 pixel, so frames look thin or disappear. Here we change --b2, --b3, --b4 (used in the CSS files)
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
// So every px font size in the CSS files is changed to the closest whole number of screen pixels, like the borders above.
// Never under 7 screen pixels: this font cannot draw its letters with 6 pixels (BASS looks like DASS).
// The sizes from the file are read once at start, so every zoom change starts from them.
// (Sizes with clamp() in the Mini Player are not changed, they grow with the window.)
const baseFontSizes = []; // [rule style, size in px from the CSS file]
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
    // Radio: pause = disconnect (a paused live stream would only grow old and keep downloading). Play = connect again.
    if (isRadio() && player.isPlaying) {
        player.unload();
        el.playBtn.innerText = "▶";
        updatePipPlayIcon(false);
        return;
    }
    if (!player.src) {
        // The song of the last time is only shown, it is loaded now.
        if (currentTrackData) playTrack(currentTrackData, lastPlaylistId);
        return;
    }
    const isPlaying = player.togglePlay();
    el.playBtn.innerText = isPlaying ? "❚❚" : "▶";
    updatePipPlayIcon(isPlaying);
};

// The round frame around the play button also looks like a button (hand cursor, goes down when pressed), so a click on it counts too.
document.querySelector('.play-shell').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) el.playBtn.click();
});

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

// Preload: ask main.js for stream links before they are needed (they go to the cache in main.js).
// First the next song, after it the previous one (not both at once, so only one yt-dlp runs).
function preloadLink(track) {
    if (!track || track.type !== 'youtube') return Promise.resolve();
    return ipcRenderer.invoke('yt-get-stream', track.url).catch(() => {});
}

function preloadThenPrevious(nextTrack) {
    const requestId = playRequestId;
    preloadLink(nextTrack).then(() => {
        if (requestId !== playRequestId) return; // another song was chosen in the meantime
        const p = playlistMgr.getPlaylist(getPlayingPlaylistId());
        const refTrack = lastPlaylistTrack || currentTrackData;
        if (!p || !refTrack) return;
        const idx = p.tracks.findIndex(t => t.url === refTrack.url);
        if (idx !== -1) preloadLink(p.tracks[(idx + p.tracks.length - 1) % p.tracks.length]); // same order as playPrev
    });
}

// The next song, in the same order as playNext: queue first, then playlist (random if shuffle is on).
function preloadNextTrack() {
    if (isRadio()) return;
    if (queue.length > 0) {
        preloadThenPrevious(queue[0]);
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
    preloadThenPrevious(nextTrack);
}

// Go to the next song. Order: 1) queue 2) playlist (uses the preloaded song if it is still valid,
// else random if shuffle, else the next one; at the end it goes back to the first song).
function playNext() {
    if (isRadio()) { radioStep(1); return; } // next station (radio.js)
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
    if (isRadio()) { radioStep(-1); return; } // previous station (radio.js)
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
    if (isRadio()) { radioStep(-1); return; } // a live stream cannot restart, so it is always the previous station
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
    paintFill(el.vol);
    player.setVolume(el.vol.value / 100);
    syncPipVolume(Number(el.vol.value)); // Mini Player slider and mute icon (miniPlayer.js)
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
    if (isRadio()) { reconnectRadio(); return; } // a live stream never ends, so the connection was lost (radio.js)
    if (!el.loop.classList.contains('active')) handleSongEnd();
});

// ---- Broken YouTube link ----
// YouTube stream links stop working after some hours. If the song was paused for a long time
// (or the link was bad from the start), the audio element gives an 'error'. Then we get a NEW link
// and go on from the same second. Only one try, until the song plays again, so it never loops forever.
let streamRecoverTries = 0; // new links asked for the song that plays now
let badFilesInRow = 0; // local songs that could not be played, one after another
player.on('playing', () => {
    streamRecoverTries = 0;
    badFilesInRow = 0;
    if (currentTrackData && currentTrackData.type === 'youtube') offlineNoticeShown = false;
});

// The cover on the game screen goes back to the app icon (an error, or the song was cleared).
function resetScreenCover() {
    document.getElementById('screen-cover').classList.remove('has-cover');
}

// A YouTube song cannot be played: the cover goes away, and the message says what to do, by the reason.
// fixedMessage = a reason we already know (for example a live video). Without it we check the internet first.
async function showPlayError(fixedMessage) {
    resetScreenCover();
    if (fixedMessage) { showCustomAlert(fixedMessage, "Error"); return; }
    const online = await ipcRenderer.invoke('is-online');
    showCustomAlert(online
        ? "1- Update yt-dlp\n2- Check broken songs\n3- Maybe try again?"
        : "No internet. Check your connection and try again.", "Error", online ? "left" : "");
}

// A local file is missing or broken: go to the next song. After 3 in a row, stop (else it could go on forever).
function skipBadFile(track) {
    el.title.innerText = "ERROR";
    el.playBtn.innerText = "▶";
    updatePipPlayIcon(false);
    resetScreenCover();
    showCustomAlert("File not found or cannot be played: " + track.title, "Error");
    if (++badFilesInRow < 3) playNext();
}

async function recoverStream() {
    const track = currentTrackData;
    if (!track) return;
    if (track.type === 'local') { skipBadFile(track); return; }
    if (track.type === 'radio') { reconnectRadio(); return; }
    if (streamRecoverTries >= 2) {
        // The new links do not work either: say it, do not stay silent.
        el.title.innerText = "ERROR";
        el.playBtn.innerText = "▶";
        updatePipPlayIcon(false);
        showPlayError(null);
        return;
    }
    const secondTry = ++streamRecoverTries > 1;
    const requestId = playRequestId;
    const resumeAt = player.currentTime || 0;
    el.title.innerText = "LOADING...";
    if (secondTry) {
        await new Promise(r => setTimeout(r, 2500)); // a short problem of YouTube or the internet can pass
        if (requestId !== playRequestId) return;
    }
    const result = await ipcRenderer.invoke('yt-get-stream', track.url, true);
    // The user started another song in the meantime -> do nothing.
    if (requestId !== playRequestId) return;
    el.title.innerText = track.title.toUpperCase();
    if (!result.success) {
        if (await playLocalInstead(track, requestId)) return;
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
// Colors the part of a slider that is before the knob (CSS: --fill). Used for the progress bar and the volume.
function paintFill(input) {
    const range = (input.max - input.min) || 100;
    const pct = (input.value - input.min) / range * 100;
    input.style.setProperty('--fill', pct + '%');
    if (input === el.progressBar) waveUpdate(pct);
}

// PROGRESS WAVE (settings.js): the bar as a row of thin bars. The heights come from the name of the song (the same song always gets the
// same picture; it is not the real sound). The picture is made again only when the song or the width changes, and it is used as a CSS mask.
// The wave shows when PROGRESS WAVE is ON, and always in the SOFT button style.
function waveOn() {
    const root = document.documentElement;
    return root.getAttribute('data-wave') === 'on' || root.getAttribute('data-buttons') === 'soft';
}
const progressWrap = document.getElementById('progress-wrap');
const progressWave = progressWrap.querySelector('.progress-wave');
let waveKey = null;
let waveWidth = 0;

function buildWaveMask() {
    const key = currentTrackData ? String(currentTrackData.url || currentTrackData.title || '') : '';
    const width = progressWrap.clientWidth;
    if (!width || (key === waveKey && width === waveWidth)) return;
    waveKey = key;
    waveWidth = width;
    let seed = 2166136261;
    for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619) >>> 0;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const scale = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(20 * scale);
    const g = canvas.getContext('2d');
    g.scale(scale, scale);
    const count = Math.floor(width / 5);
    let level = 0.5;
    for (let i = 0; i < count; i++) {
        level = level * 0.4 + random() * 0.6; // a little smooth, like a real sound picture
        const height = Math.max(3, Math.round(3 + level * 17));
        g.fillRect(i * 5 + 1, (20 - height) / 2, 3, height);
    }
    progressWave.style.setProperty('--wave-mask', 'url(' + canvas.toDataURL() + ')');
}

function waveUpdate(pct) {
    progressWrap.style.setProperty('--wave-pct', pct + '%');
    if (waveOn()) buildWaveMask();
}

// Click or drag on the wave = jump to that place (the slider under it is hidden, so the mouse is handled here).
// It uses the same code as the slider: oninput while dragging, onchange when the mouse is released.
let waveDragging = false;
function waveSeek(e) {
    const rect = progressWrap.getBoundingClientRect();
    const pct = Math.min(100, Math.max(0, (e.clientX - rect.left) / rect.width * 100));
    el.progressBar.value = pct;
    el.progressBar.oninput();
}
progressWrap.addEventListener('pointerdown', (e) => {
    if (!waveOn()) return;
    waveDragging = true;
    progressWrap.setPointerCapture(e.pointerId);
    waveSeek(e);
});
progressWrap.addEventListener('pointermove', (e) => { if (waveDragging) waveSeek(e); });
progressWrap.addEventListener('pointerup', (e) => {
    if (!waveDragging) return;
    waveDragging = false;
    waveSeek(e);
    el.progressBar.onchange();
});

let isDragging = false;
let shownCurrTime = '';
let shownDurTime = '';
player.onTimeUpdate((curr, total) => {
    if (isRadio()) return; // a live stream has no time (the bar and LIVE are set in setRadioMode)
    onPlaybackTime(curr, total); // crossfade + end silence (playbackTools.js)
    if (!isDragging) {
        const pct = total ? (curr / total) * 100 : 0;
        const cTime = formatTime(curr);
        const dTime = formatTime(total);
        el.progressBar.value = pct;
        paintFill(el.progressBar);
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
    paintFill(el.progressBar);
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

// First start: set the volume from the slider and sync the Mini Player slider.
player.setVolume(el.vol.value / 100);
paintFill(el.vol);
if (el.pipVolSlider) {
    el.pipVolSlider.value = el.vol.value;
    el.pipVolSlider.style.setProperty('--pip-vol-pct', el.vol.value + '%');
}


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
    paintFill(el.vol);
    player.setVolume(newVol / 100);
    syncPipVolume(newVol);
    syncRadioMuteIcon(); // the speaker icon of the radio mode (radio.js)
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

// ---- Song, time and play/pause state for main.js (taskbar preview buttons, widget and Discord status) ----
let sentState = '';
let sentCover = '';
let coverColor = ''; // main color of the cover, for the widget (COLOR: COVER)
// Read once for each theme (asking the page for it 4 times a second costs CPU).
const readAccent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent-color').trim();
let themeAccent = readAccent();

// The cover is drawn very small, then the colorful pixels count more than the grey ones.
function readCoverColor(src) {
    coverColor = '';
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
        if (src !== sentCover) return;
        const c = document.createElement('canvas');
        c.width = c.height = 16;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 16, 16);
        const data = g.getImageData(0, 0, 16, 16).data;
        const sum = [0, 0, 0];
        let total = 0;
        for (let i = 0; i < data.length; i += 4) {
            const weight = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) + 1;
            for (let k = 0; k < 3; k++) sum[k] += data[i + k] * weight;
            total += weight;
        }
        // A dark cover gives a dark color, so it is made lighter to be seen on the dark widget.
        const rgb = sum.map(v => v / total);
        const boost = Math.max(1, 170 / Math.max(...rgb, 1));
        coverColor = '#' + rgb.map(v => Math.min(255, Math.round(v * boost)).toString(16).padStart(2, '0')).join('');
        sentState = '';
        sendPlayerState();
    };
    img.src = src || 'assets/icon.png';
}

function sendPlayerState() {
    if (!currentTrackData) return;
    const cover = currentTrackData.thumbnail || '';
    if (cover !== sentCover) {
        sentCover = cover;
        ipcRenderer.send('player-cover', cover);
        readCoverColor(cover);
    }
    const live = isRadio();
    const duration = player.duration || 0;
    const rate = player.audio.playbackRate || 1; // SLOW / SPEED change how long the song really takes
    const state = {
        title: currentTrackData.title,
        time: live ? 'LIVE' : formatTime(player.currentTime) + ' / ' + formatTime(duration),
        progress: live ? 100 : duration ? Math.round((player.currentTime / duration) * 100) : 0,
        playing: player.isPlaying,
        accent: themeAccent,
        coverColor,
        radio: live, // the widget shows the pixel radio instead of the cover
        art: /^https:\/\//.test(cover) ? cover : '', // cover address for Discord (a local cover has none)
        position: live ? 0 : player.currentTime / rate, // seconds, for the Discord time bar
        length: live ? 0 : duration / rate
    };
    // The time changes about 4 times a second, so send only when something is different.
    const key = state.title + state.time + state.playing + state.accent + state.coverColor + live;
    if (key === sentState) return;
    sentState = key;
    ipcRenderer.send('player-state', state);
}
['playing', 'pause', 'ended', 'timeupdate'].forEach(name => player.on(name, sendPlayerState));
el.themeDots.forEach(dot => dot.addEventListener('click', () => {
    themeAccent = readAccent();
    sendPlayerState();
}));
