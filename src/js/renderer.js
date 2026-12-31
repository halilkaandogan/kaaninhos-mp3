// renderer.js
// MAIN UI LOGIC of index.html: connects the buttons with the player, the playlists and the Mini Player.
//
//   audioManager.js -> sound and effects (object 'player')
//   playlist.js     -> saves / loads the playlists (object 'playlistMgr')
//   main.js         -> through ipcRenderer (YouTube, covers, window size, shortcuts, import)
// The files loaded after this one use the names from here:
//   playlistsUI.js, queue.js, importUI.js, playbackTools.js (crossfade, end silence), settings.js,
//   titleScroll.js (long names), miniPlayer.js, playlistTools.js (drag and drop), radio.js,
//   views.js (BASIC / MP3 view, scratching, MP3 menu, FX box)
//
// Track object used everywhere: { title, url, thumbnail, type: 'youtube' | 'local' | 'radio' }
//   (url = YouTube link, file path or stream address)
const { ipcRenderer } = require('electron');
const path = require('path');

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

const player = new AudioManager();
const playlistMgr = new PlaylistManager();

// ---- App state ----
// queue = 'Up Next', plays before the playlist songs, not saved.
// lastPlaylistTrack / lastPlaylistId = the last song played from a playlist, so Next / Prev know the
//   place also while a queue song plays.
// isPlaylistDragging = a playlist card is being dragged, clicks are ignored then.
let queue = [];
let currentTrackData = null;
let lastPlaylistTrack = null;
let lastPlaylistId = null;
let isPlaylistOpen = false;
let isPlaylistDragging = false;

// Our own popups are used (Electron has no window.prompt), these keep their callbacks.
let promptCallback = null;
let promptCover = null; // rename popup of a playlist: null = cover not changed, 'auto' = songs' covers, or the path of a picked picture
let confirmCallback = null;

// 'el' = the elements of index.html (a changed id there must be changed here). 'pip' = Mini Player.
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

    playlistsGridView: document.getElementById('playlists-grid-view'),
    playlistDetailView: document.getElementById('playlist-detail-view'),
    playlistsGrid: document.getElementById('playlists-grid'),
    backToGridBtn: document.getElementById('back-to-grid-btn'),
    currentPlaylistTitle: document.getElementById('current-playlist-title'),
    playlistSearchInput: document.getElementById('playlist-search-input'),
    playlistSearchClear: document.getElementById('playlist-search-clear'),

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
    alertCard: document.getElementById('alert-card'),
    alertTitle: document.getElementById('alert-title'),
    alertMessage: document.getElementById('alert-message'),
    alertOk: document.getElementById('alert-ok'),

    ytToggle: document.getElementById('yt-toggle-btn'),
    ytPanel: document.getElementById('yt-panel'),
    ytInput: document.getElementById('yt-search-input'),
    ytClearBtn: document.getElementById('yt-clear-btn'),
    ytSearchBtn: document.getElementById('yt-search-btn'),
    ytResults: document.getElementById('yt-results'),
    ytClose: document.getElementById('yt-close-btn'),

    // Effect buttons, class 'active' = ON.
    slow: document.getElementById('slow-btn'),
    speed: document.getElementById('speed-btn'),
    reverb: document.getElementById('reverb-btn'),
    btn8d: document.getElementById('8d-btn'),
    muffle: document.getElementById('muffle-btn'),
    bass: document.getElementById('bass-btn'),

    vol: document.getElementById('volume-slider'),
    loop: document.getElementById('loop-btn'),
    shuffle: document.getElementById('shuffle-btn'),
    closeBtn: document.getElementById('close-btn'),
    minBtn: document.getElementById('min-btn'),

    localBtn: document.getElementById('local-file-btn'),
    fileInput: document.getElementById('file-input'),

    themeDots: document.querySelectorAll('.theme-dot'),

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

    importModal: document.getElementById('import-playlist-modal'),
    importUrlInput: document.getElementById('import-url-input'),
    importStartBtn: document.getElementById('import-start-btn'),
    importCloseBtn: document.getElementById('import-close-btn'),
    importStep1: document.getElementById('import-step-1'),
    importStep2: document.getElementById('import-step-2'),
    importProgressLabel: document.getElementById('import-progress-label'),
    importProgressFill: document.getElementById('import-progress-fill'),
    importStats: document.getElementById('import-stats'),
    importAllBtn: document.getElementById('import-all-btn'),
    importFailedBtn: document.getElementById('import-failed-btn'),
    importLog: document.getElementById('import-log'),
    importMinBtn: document.getElementById('import-min-btn'),
    importMoreBtn: document.getElementById('import-more-btn'),
    importInfo: document.getElementById('import-info'),
    importTabs: document.getElementById('import-tabs'),
    importStopBtn: document.getElementById('import-stop-btn'),
    importPauseBtn: document.getElementById('import-pause-btn'),
    importDoneBtn: document.getElementById('import-done-btn'),
    importErrorMsg: document.getElementById('import-error-msg')
};


// ---- Tabs of the side panel, only one is open ----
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
el.queueBackBtn.onclick = () => showSidebarTab('playlists');
document.getElementById('playlists-close-btn').onclick = () => el.listToggle.click();

// ---- Popups ----
// showPrompt: a text input, Enter = OK, Escape = cancel, callback gets the text.
// coverInfo (editing a playlist) = { view, autoView, onDelete }: the cover now and with the song covers
// ({ cls, inner } from playlistCoverView). Then the popup shows the picture, PICK / AUTO and DELETE, and
// the callback gets a second value: null (not changed), 'auto' or the path of a picture.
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

// callback gets true (OK) or false (Cancel). safe = nothing is lost with OK, so it is not red.
// okText / cancelText = the words on the two buttons.
function showConfirm(title, callback, safe = false, okText = 'YES', cancelText = 'NO') {
    el.confirmOk.firstElementChild.textContent = okText;
    el.confirmCancel.firstElementChild.textContent = cancelText;
    el.confirmOk.classList.toggle('modal-btn-danger', !safe);
    el.confirmOk.classList.toggle('modal-btn-ok', safe);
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

// Keep every line short (about 30 letters), so a sentence does not break in a strange place.
const ERROR_TITLES = ['Error', 'No internet!', 'Radio']; // these popups are red
function showCustomAlert(message, title = "Notice") {
    el.alertCard.classList.toggle('error', ERROR_TITLES.includes(title));
    el.alertTitle.innerText = title;
    el.alertMessage.innerText = message;
    el.alertModal.classList.remove('hidden');
}
// A song that could not start does not stay on the screen as ERROR: back to the first look.
function closeAlert() {
    el.alertModal.classList.add('hidden');
    if (el.title.textContent !== 'ERROR') return;
    const track = lastPlaylistTrack, list = lastPlaylistId;
    clearTrack();
    lastPlaylistTrack = track; // next and previous still know where you were
    lastPlaylistId = list;
}
el.alertOk.onclick = closeAlert;

// Open / close the side panel: the window gets wider (635) or narrow again (340) after the animation.
// A new panel width in CSS needs new numbers here, in settings.js and in resolveScale() in main.js.
let playlistResizeTimeout = null;
el.listToggle.onclick = () => {
    clearTimeout(playlistResizeTimeout);
    isPlaylistOpen = !isPlaylistOpen;
    if (isPlaylistOpen) {
        // The settings panel (settings.js) uses the same slot, close it first.
        if (typeof closeSettingsPanel === 'function') closeSettingsPanel(true);
        // In the MP3 view the list opens inside the small display (views.js), so the window stays as it is.
        ipcRenderer.send('resize-window', ...mainSize(isMp3() ? 340 : 635));
        el.playlistSidebar.classList.add('active');
        // The lists are not drawn while the panel is closed (see refreshSidebarLists), so draw them now.
        refreshSidebarLists();
    } else {
        el.playlistSidebar.classList.remove('active');
        playlistResizeTimeout = setTimeout(() => {
            if (!isPlaylistOpen) {
                ipcRenderer.send('resize-window', ...mainSize(340));
            }
        }, 300);
    }
};

// ---- PLAYING MUSIC ----
// What the screen does when a song starts (all three kinds of songs).
function showStartedTrack(track) {
    songIsLoading = false;
    showSongName(track);
    currentTrackData = track;
    rememberTrack(track);
    onTrackStarted(); // end checks of this song (playbackTools.js)
    setPlayIcon(true);
    checkFavStatus();
    preloadNextTrack();
    refreshSidebarLists();
    syncPipTrackInfo(track);
}

// The same song can be in a list two times, so the same object is looked for first, then the url.
function trackIndex(list, track) {
    const at = list.indexOf(track);
    return at !== -1 ? at : list.findIndex(t => t.url === track.url);
}
// Is this row the song that plays? Of two same songs only the played one is marked.
function isPlayingTrack(track, list) {
    if (!currentTrackData || currentTrackData.url !== track.url) return false;
    return track === currentTrackData || !list.includes(currentTrackData);
}

// The main function to play a song. A song from a playlist is remembered, so Next / Prev work.
// YouTube: main.js gives the stream link (asked again if it fails). Local: the cover is read from the
// file. Radio: the stream is played directly.
// playRequestId: every call gets a new number, checked after each await, so a slow answer of an old
// click never starts the wrong song.
let playRequestId = 0;
let songIsLoading = false; // the new song is not in the player yet, so player.src can still be empty

// ---- Radio mode ----
// A radio station is a live stream (type 'radio', see radio.js). It has no end, no speed and no next song,
// so setRadioMode(true) puts body.radio-mode (CSS locks those buttons) and there is no time.
let radioModeOn = false;
function isRadio() {
    return !!currentTrackData && currentTrackData.type === 'radio';
}
function setRadioMode(on) {
    if (on === radioModeOn) return;
    radioModeOn = on;
    document.body.classList.toggle('radio-mode', on);
    el.slow.disabled = el.speed.disabled = on; // shown locked
    el.restartBtn.title = on ? 'Previous station' : 'Previous';
    el.addBtn.title = on ? 'Next station' : 'Next';
    if (on) {
        el.slow.classList.remove('active');
        el.speed.classList.remove('active');
        player.setSpeed('normal');
        el.progressBar.value = 100; paintFill(el.progressBar); // a full bar = live
        el.pipProgressBar.value = 100;
        el.pipProgressBar.style.setProperty('--pip-prog-pct', '100%');
        el.currTime.textContent = el.pipCurrTime.textContent = shownCurrTime = '';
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

// The name on the player: "Name - Artist" is shown in two lines, like on Discord. A station name stays in one piece.
const songArtist = document.getElementById('song-artist');
let shownName = '';
let radioSong = ''; // song on the station that plays (radio.js), shown as the second line
function showSongName(track) {
    const title = String(track.title);
    const at = track.type === 'radio' ? -1 : title.indexOf(' - ');
    shownName = (at > 0 ? title.slice(0, at) : title).toUpperCase();
    el.title.innerText = shownName;
    songArtist.textContent = at > 0 ? title.slice(at + 3) : '';
}
// Any other text in the title box (LOADING..., ERROR, the name of the app) has no second line.
new MutationObserver(() => {
    if (el.title.textContent !== shownName) songArtist.textContent = '';
}).observe(el.title, { childList: true, characterData: true, subtree: true });

async function playTrack(track, forcePlaylistId = null, isFromQueue = false) {
    const requestId = ++playRequestId;
    songIsLoading = true;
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

    if (el.slow.classList.contains('active')) player.setSpeed('slow');
    else if (el.speed.classList.contains('active')) player.setSpeed('fast');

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
            showStartedTrack(track);
        } else {
            if (await playLocalInstead(track, requestId)) return;
            songIsLoading = false;
            el.title.innerText = "ERROR";
            showPlayError(result.error === "Live videos cannot be played." ? result.error : null);
        }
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
        showStartedTrack(track);
    } else if (track.type === 'radio') {
        player.play(track.url).catch(() => {}); // a dead stream gives an 'error' event (see recoverStream)
        showStartedTrack(track);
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
    showSongName(track);
    checkFavStatus();
    syncPipTrackInfo(track);
    sendPlayerState();
}

// Back to the look of a first start.
function clearTrack() {
    playRequestId++; // a song that is still loading must not start
    songIsLoading = false;
    player.unload();
    setRadioMode(false);
    currentTrackData = lastPlaylistTrack = preloadedNextTrackData = null;
    lastPlaylistId = null;
    localStorage.removeItem(LAST_TRACK_KEY);
    titleBox.classList.remove('has-song');
    el.title.innerText = "kaaninho's mp3";
    setPlayIcon(false);
    el.progressBar.value = 0; paintFill(el.progressBar);
    el.currTime.textContent = el.durTime.textContent = shownCurrTime = shownDurTime = "0:00";
    el.pipProgressBar.value = 0;
    el.pipProgressBar.style.setProperty('--pip-prog-pct', '0%');
    el.pipCurrTime.textContent = el.pipDurTime.textContent = "0:00";
    el.pipSongTitle.innerText = "kaaninho's mp3";
    el.pipSongArtist.innerText = '';
    el.pipCoverImg.src = 'assets/icon.png';
    resetScreenCover(); // the record shows the letter K again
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
        const at = trackIndex(p.tracks, track) + 1; // 0 when the song is not in this list
        for (const local of [...p.tracks.slice(at), ...p.tracks.slice(0, at)]) {
            if (local.type !== 'local') continue;
            const exists = await ipcRenderer.invoke('file-exists', local.url);
            if (requestId !== playRequestId) return true;
            if (!exists) continue;
            playTrack(local, id, false);
            if (!offlineNoticeShown) showCustomAlert('A song from your computer\nis playing now.', 'No internet!');
            offlineNoticeShown = true;
            return true;
        }
    }
    return false;
}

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

// ---- Themes ----
// A dot sets data-theme on <html> and saves it, a first start gets SILVER.
// 'custom' = your own color: the other colors of the theme are mixed from it here.
const themeColorInput = document.getElementById('theme-color-input');
const CUSTOM_VARS = ['--bg-color', '--border-color', '--light-bg', '--accent-color', '--text-color'];
const toRgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// part = how much of the first color stays (0 to 1).
function blendColor(color, other, part) {
    const second = toRgb(other);
    return '#' + toRgb(color).map((v, i) => Math.round(v * part + second[i] * (1 - part)).toString(16).padStart(2, '0')).join('');
}

function applyTheme(theme) {
    const root = document.documentElement;
    if (theme === 'custom') {
        const color = themeColorInput.value;
        const [r, g, b] = toRgb(color);
        const dark = r * 299 + g * 587 + b * 114 < 128000; // a dark color needs light text
        const mixed = dark
            ? [color, blendColor(color, '#ffffff', 0.65), blendColor(color, '#000000', 0.7), blendColor(color, '#ffffff', 0.3), blendColor(color, '#ffffff', 0.15)]
            : [color, blendColor(color, '#000000', 0.7), blendColor(color, '#ffffff', 0.45), blendColor(color, '#000000', 0.45), blendColor(color, '#000000', 0.4)];
        CUSTOM_VARS.forEach((name, i) => root.style.setProperty(name, mixed[i]));
    } else {
        CUSTOM_VARS.forEach(name => root.style.removeProperty(name));
    }
    root.setAttribute('data-theme', theme);
}

el.themeDots.forEach(dot => {
    dot.onclick = () => {
        const theme = dot.getAttribute('data-theme');
        applyTheme(theme);
        localStorage.setItem('pixel_theme', theme);
    };
});
// The color window is open: every change is shown at once, also on the widget.
themeColorInput.oninput = () => {
    localStorage.setItem('pixel_theme_color', themeColorInput.value);
    applyTheme('custom');
    themeAccent = readAccent();
    sendPlayerState();
};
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

// a zoom change also fires "resize"
window.addEventListener('resize', updateBorderWidths);

let savedTheme = localStorage.getItem('pixel_theme');
// Some themes were renamed or removed. Move old saved choices to one that is still there.
const renamedThemes = {
    white: 'silver', default: 'silver', lavender: 'silver', sunset: 'peach', pink: 'peach', strawberry: 'peach',
    yellow: 'cassette', banana: 'cassette', blue: 'blueberry', vinyl: 'black', midnight: 'black'
};
if (renamedThemes[savedTheme]) {
    savedTheme = renamedThemes[savedTheme];
    localStorage.setItem('pixel_theme', savedTheme);
}
themeColorInput.value = localStorage.getItem('pixel_theme_color') || themeColorInput.value;
applyTheme(savedTheme || 'silver');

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
        if (e.target === el.alertModal) closeAlert();
    }
});

// ---- YouTube search ----
// The X empties the search. When there is nothing to empty, it closes the panel.
el.ytClearBtn.onclick = () => {
    if (!el.ytInput.value && !el.ytResults.querySelector('.yt-item')) {
        if (isMp3()) goMp3Back();
        else el.ytClose.click();
        return;
    }
    el.ytInput.value = '';
    el.ytResults.innerHTML = '<p class="yt-hint">FIND A SONG</p>';
};

el.ytInput.onkeydown = (e) => {
    if (e.key === 'Enter') el.ytSearchBtn.click();
};

// Search button: ask main.js ('yt-search-list'), then draw the results.
// Each result: click = play, ➕ = queue, ❤ = add to a playlist.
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
                el.ytPanel.classList.add('hidden'); // the chosen song starts, the search is done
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

// The icon of the play button: pause while a song plays, else the triangle (controls.css).
function setPlayIcon(playing) {
    el.playBtn.classList.toggle('playing', playing);
}

el.playBtn.onclick = () => {
    // Radio: pause = disconnect (a paused live stream would only grow old and keep downloading). Play = connect again.
    if (isRadio() && player.isPlaying) {
        player.unload();
        setPlayIcon(false);
        updatePipPlayIcon(false);
        return;
    }
    if (!player.src) {
        // The song of the last time is only shown, it is loaded now.
        if (currentTrackData && !songIsLoading) playTrack(currentTrackData, lastPlaylistId);
        return;
    }
    const isPlaying = player.togglePlay();
    setPlayIcon(isPlaying);
    updatePipPlayIcon(isPlaying);
};

// The round frame around the play button also looks like a button (hand cursor, goes down when pressed), so a click on it counts too.
document.querySelector('.play-shell').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) el.playBtn.click();
});

// ---- Next / Previous / Shuffle ----
// preloadedNextTrackData = the guessed next song, its stream link is asked early so it starts fast.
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
        const idx = trackIndex(p.tracks, refTrack);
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
        // Pick a random song that is not the current one. A "pick again" loop would never end if every song
        // in the list had the same url.
        const others = list.filter(t => t.url !== refTrack.url);
        nextTrack = others.length ? others[Math.floor(Math.random() * others.length)] : list[0];
    } else {
        const idx = trackIndex(list, refTrack);
        if (idx !== -1 && idx < list.length - 1) nextTrack = list[idx + 1];
        else if (idx === list.length - 1) nextTrack = list[0];
    }
    preloadedNextTrackData = nextTrack;
    preloadThenPrevious(nextTrack);
}

// Next song. Order: queue, then the playlist (the preloaded song if it is still right, random with
// shuffle, after the last one the first one).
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

    if (preloadedNextTrackData && list.includes(preloadedNextTrackData)) {
        playTrack(preloadedNextTrackData, pId, false);
    } else {
        if (isShuffleEnabled) {
            let rIdx = Math.floor(Math.random() * list.length);
            playTrack(list[rIdx], pId, false);
        } else {
            let refTrack = lastPlaylistTrack || currentTrackData;
            if (!refTrack) return;
            const idx = trackIndex(list, refTrack);
            if (idx !== -1 && idx < list.length - 1) playTrack(list[idx + 1], pId, false);
            else playTrack(list[0], pId, false);
        }
    }
}

// From the first song it goes to the last one.
function playPrev() {
    if (isRadio()) { radioStep(-1); return; } // previous station (radio.js)
    const pId = getPlayingPlaylistId();
    const p = playlistMgr.getPlaylist(pId);
    if (!p || p.tracks.length === 0) return;
    const list = p.tracks;
    let refTrack = lastPlaylistTrack || currentTrackData;
    if (!refTrack) return;
    const idx = trackIndex(list, refTrack);
    if (idx > 0) playTrack(list[idx - 1], pId, false);
    else playTrack(list[list.length - 1], pId, false);
}

// 'add-btn' is NEXT and restartBtn is PREVIOUS. Previous (also Alt+Left and the Mini Player) restarts a
// song that played more than 3 seconds, else it goes back one.
function restartOrPlayPrev() {
    if (isRadio()) { radioStep(-1); return; } // a live stream cannot restart, so it is always the previous station
    if (player.currentTime > 3) player.currentTime = 0;
    else playPrev();
}
el.addBtn.onclick = playNext;
el.restartBtn.onclick = restartOrPlayPrev;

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

el.btn8d.onclick = () => player.set8D(el.btn8d.classList.toggle('active'));
el.bass.onclick = () => player.setBass(el.bass.classList.toggle('active'));
el.reverb.onclick = () => { el.reverb.classList.toggle('active'); player.setReverb(el.reverb.classList.contains('active')); };
el.muffle.onclick = () => { el.muffle.classList.toggle('active'); player.setMuffled(el.muffle.classList.contains('active')); };

// ---- Volume (0-100) ----
// Every volume control comes here: both sliders, both mute buttons, the keys and the mouse wheel.
function setVolumePercent(value) {
    const volume = Math.min(100, Math.max(0, value));
    el.vol.value = volume;
    paintFill(el.vol);
    player.setVolume(volume / 100);
    syncPipVolume(volume);   // Mini Player slider and speaker (miniPlayer.js)
    syncRadioMuteIcon();     // speaker of the main player (radio.js)
}
function changeVolume(delta) {
    setVolumePercent(Number(el.vol.value) + delta);
}
// Mute, and the old volume back with a second click.
let volumeBeforeMute = 50;
function toggleMute() {
    const volume = Number(el.vol.value);
    if (volume > 0) volumeBeforeMute = volume;
    setVolumePercent(volume > 0 ? 0 : volumeBeforeMute);
}
el.vol.oninput = () => setVolumePercent(Number(el.vol.value));
// Mouse wheel = volume, only after a click on the volume slider (it has the focus until you click something else).
// Without the click the wheel does nothing, so the volume cannot change by accident.
document.querySelector('.controls-area').addEventListener('wheel', (e) => {
    if (document.activeElement !== el.vol || !e.deltaY) return;
    e.preventDefault();
    changeVolume(e.deltaY < 0 ? 5 : -5);
}, { passive: false });

// LOOP modes: 'off', 'once' (one more time, then off) or 'all'. Shuffle changes the next song, so it is
// preloaded again.
function setLoopMode(mode) {
    [el.loop, el.pipLoopBtn].forEach(button => {
        button.classList.toggle('active', mode !== 'off');
        button.dataset.repeat = mode;
        button.title = { off: 'Loop: off', once: 'Loop: one more time', all: 'Loop: again and again' }[mode];
    });
    player.setLoop(mode === 'all'); // 'once' is done when the song ends (below)
}
el.loop.onclick = () => setLoopMode({ off: 'once', once: 'all', all: 'off' }[el.loop.dataset.repeat || 'off']);
el.shuffle.onclick = () => {
    isShuffleEnabled = !isShuffleEnabled;
    el.shuffle.classList.toggle('active', isShuffleEnabled);
    if (currentTrackData) preloadNextTrack();
};

// When a song ends: go to the next one, but only if loop is OFF (with loop ON audio.loop repeats by itself).
// handleSongEnd (playbackTools.js) also handles the crossfade.
player.onEnded(() => {
    if (isRadio()) { reconnectRadio(); return; } // a live stream never ends, so the connection was lost (radio.js)
    if (el.loop.dataset.repeat === 'once') {
        setLoopMode('off');
        player.currentTime = 0;
        player.play().catch(() => {});
        return;
    }
    if (!el.loop.classList.contains('active')) handleSongEnd();
});

// ---- Broken YouTube link ----
// YouTube stream links stop working after some hours. If the song was paused for a long time
// (or the link was bad from the start), the audio element gives an 'error'. Then we get a NEW link
// and go on from the same second. Only one try, until the song plays again, so it never loops forever.
let streamRecoverTries = 0; // new links asked for the song that plays now
// Wait before the 1st, 2nd and 3rd new link (ms). YouTube sometimes refuses links for some seconds (403, "not a bot").
const RECOVER_WAITS = [0, 2500, 6000];
let badFilesInRow = 0; // local songs that could not be played, one after another
player.on('playing', () => {
    streamRecoverTries = 0;
    badFilesInRow = 0;
    if (currentTrackData && currentTrackData.type === 'youtube') offlineNoticeShown = false;
});

// The cover on the record goes back to the letter K (an error, or the song was cleared).
function resetScreenCover() {
    document.getElementById('screen-cover').classList.remove('has-cover');
}

// A YouTube song cannot be played: the cover goes away, and the message says what to do, by the reason.
// fixedMessage = a reason we already know (for example a live video). Without it we check the internet first.
async function showPlayError(fixedMessage) {
    resetScreenCover();
    if (fixedMessage) { showCustomAlert(fixedMessage, "Error"); return; }
    const online = await ipcRenderer.invoke('is-online');
    if (online) showCustomAlert('This song cannot play.\nUpdate yt-dlp and try again.', 'Error');
    else showCustomAlert('Check your connection\nand try again.', 'No internet!');
}

// A local file is missing or broken: go to the next song. After 3 in a row, stop (else it could go on forever).
function skipBadFile(track) {
    el.title.innerText = "ERROR";
    setPlayIcon(false);
    updatePipPlayIcon(false);
    resetScreenCover();
    showCustomAlert('This file cannot be played:\n' + track.title, 'Error');
    if (++badFilesInRow < 3) playNext();
}

async function recoverStream() {
    const track = currentTrackData;
    if (!track) return;
    if (track.type === 'local') { skipBadFile(track); return; }
    if (track.type === 'radio') { reconnectRadio(); return; }
    if (streamRecoverTries >= RECOVER_WAITS.length) {
        // The new links do not work either: say it, do not stay silent.
        el.title.innerText = "ERROR";
        setPlayIcon(false);
        updatePipPlayIcon(false);
        showPlayError(null);
        return;
    }
    const wait = RECOVER_WAITS[streamRecoverTries++];
    const requestId = playRequestId;
    const resumeAt = player.currentTime || 0;
    el.title.innerText = "LOADING...";
    if (wait) {
        await new Promise(r => setTimeout(r, wait));
        if (requestId !== playRequestId) return;
    }
    const result = await ipcRenderer.invoke('yt-get-stream', track.url, true);
    // The user started another song in the meantime -> do nothing.
    if (requestId !== playRequestId) return;
    showSongName(track);
    if (!result.success) {
        if (await playLocalInstead(track, requestId)) return;
        recoverStream(); // no link this time: the next try, or the message (never stop without a word)
        return;
    }
    player.play(result.url).then(() => {
        if (resumeAt > 0) player.currentTime = resumeAt;
    }).catch(() => {});
    setPlayIcon(true);
    updatePipPlayIcon(true);
}
player.onError(recoverStream);

// ---- Progress bar ----
// isDragging = the bar is being moved, so the audio time must not move it.
// The time texts are written only when they change, so there is no work for nothing.
// paintFill colors the part of a slider before the knob (CSS: --fill).
function paintFill(input) {
    const range = (input.max - input.min) || 100;
    const pct = (input.value - input.min) / range * 100;
    input.style.setProperty('--fill', pct + '%');
    if (input === el.progressBar) waveUpdate(pct);
}

// PROGRESS WAVE: the bar as thin bars. The heights come from the song name (not from the real sound).
// It is a CSS mask, made again only for a new song or a new width.
function waveOn() {
    return document.documentElement.getAttribute('data-wave') === 'on';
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
    if (isRadio()) return; // a live stream has no time (setRadioMode cleared it)
    onPlaybackTime(curr, total); // crossfade + end silence (playbackTools.js)
    if (!isDragging) {
        const pct = total ? (curr / total) * 100 : 0;
        const cTime = formatTime(curr);
        const dTime = formatTime(total);
        el.progressBar.value = pct;
        paintFill(el.progressBar);
        el.pipProgressBar.value = pct;
        el.pipProgressBar.style.setProperty('--pip-prog-pct', pct + '%');
        if (cTime !== shownCurrTime) {
            shownCurrTime = cTime;
            el.currTime.textContent = el.pipCurrTime.textContent = cTime;
        }
        if (dTime !== shownDurTime) {
            shownDurTime = dTime;
            el.durTime.textContent = el.pipDurTime.textContent = dTime;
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

// Closing the window quits the app (main.js).
el.closeBtn.onclick = () => window.close();
el.minBtn.onclick = () => ipcRenderer.send('minimize-app');

// Seconds -> 'm:ss'.
function formatTime(s) {
    if (!s || isNaN(s)) return "0:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
}

player.setVolume(el.vol.value / 100);
paintFill(el.vol);

// ---- Global shortcuts (sent by main.js) ----
ipcRenderer.on('global-shortcut-play-pause', () => {
    el.playBtn.click();
});
ipcRenderer.on('global-shortcut-next', () => {
    playNext();
});
ipcRenderer.on('global-shortcut-prev', restartOrPlayPrev);

// The shortcuts change the volume by 2.
ipcRenderer.on('global-shortcut-vol-up', () => {
    changeVolume(2);
});

ipcRenderer.on('global-shortcut-vol-down', () => {
    changeVolume(-2);
});

// Keys in the window: Alt + / - = volume. With the side panel open, the arrows and PageUp / PageDown
// scroll the list you see (not while typing).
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
        const delta = { ArrowUp: -60, PageUp: -200, ArrowDown: 60, PageDown: 200 }[e.key];
        if (!delta) return;
        e.preventDefault();
        const list = el.playlistDetailView.style.display !== 'none' ? el.favList
            : el.queueContainer.style.display === 'flex' ? el.queueList : el.playlistsGridView;
        list.scrollBy({ top: delta, behavior: 'smooth' });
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
        radio: live, // the widget shows the radio picture instead of the cover
        song: live ? radioSong : '',
        art: /^https:\/\//.test(cover) ? cover : '', // cover address for Discord (a local cover has none)
        position: live ? 0 : player.currentTime / rate, // seconds, for the Discord time bar
        length: live ? 0 : duration / rate
    };
    // The time changes about 4 times a second, so send only when something is different.
    const key = state.title + state.time + state.playing + state.accent + state.coverColor + live + state.song;
    if (key === sentState) return;
    sentState = key;
    ipcRenderer.send('player-state', state);
}
['playing', 'pause', 'ended', 'timeupdate'].forEach(name => player.on(name, sendPlayerState));
el.themeDots.forEach(dot => dot.addEventListener('click', () => {
    themeAccent = readAccent();
    sendPlayerState();
}));
