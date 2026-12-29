// miniPlayer.js = the Mini Player. Loaded after renderer.js and uses its names.
// renderer.js calls syncPipTrackInfo, updatePipPlayIcon and syncPipVolume.

// ---- MINI PLAYER (PiP) ----
// The same window, made small and always on top. A click on the corner grip goes through the sizes
// (pipSizePreset: 0 = 290x340, 1 = 360x422, 2 = 220x258).
let isPipMode = false;
let pipSizePreset = 0;
// The width the Mini Player had when it was closed (base size, without scale). The next time it opens with this size, not the default one.
const PIP_WIDTH_KEY = 'pixel_pip_width';
function savedPipWidth() {
    const w = parseInt(localStorage.getItem(PIP_WIDTH_KEY), 10);
    return w >= 210 && w <= 380 ? w : 290;
}

// Icons of the mute button.
const PIP_ICON_MUTED = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>';
const PIP_ICON_VOLUME = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';

// Copy a volume (0-100) to the Mini Player: slider, fill color and speaker icon (setVolumePercent in renderer.js).
function syncPipVolume(vol) {
    el.pipVolSlider.value = vol;
    el.pipVolSlider.style.setProperty('--pip-vol-pct', vol + '%');
    el.pipMuteBtn.innerHTML = vol === 0 ? PIP_ICON_MUTED : PIP_ICON_VOLUME;
}

// Play/pause icon (SVG) of the Mini Player.
function updatePipPlayIcon(isPlaying) {
    el.pipPlayIcon.innerHTML = isPlaying ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
}

// Update the Mini Player with the song info: cover, title, source text, icons.
// Cover rules: local song without cover -> try to read it from the file. Spotify covers and data: images stay as they are.
// For YouTube it tries a bigger image (hq720). If the big image does not exist (YouTube sends a small 120x90 placeholder
// or an error), fallbackYtThumb goes down: hq720 -> hqdefault -> mqdefault.
// The glow image behind the cover uses the same image.
async function syncPipTrackInfo(track) {
    if (!track) return;
    if (track.type === 'local' && (!track.thumbnail || track.thumbnail === 'assets/icon.png')) {
        try {
            const cover = await ipcRenderer.invoke('get-local-cover', track.url);
            if (cover) {
                track.thumbnail = cover;
                playlistMgr.save();
            }
        } catch (e) { }
    }
    const isSpotifyCover = (url) => url && (
        url.includes('spotifycdn.com') ||
        url.includes('scdn.co') ||
        url.startsWith('data:')
    );

    let coverUrl = track.thumbnail;
    if (!isSpotifyCover(coverUrl)) {
        if (track.url && (track.url.includes('youtube.com') || track.url.includes('youtu.be'))) {
            const regExp = /^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
            const match = track.url.match(regExp);
            if (match && match[2].length === 11) {
                coverUrl = `https://i.ytimg.com/vi/${match[2]}/hq720.jpg`;
            }
        }
        if (coverUrl && (coverUrl.includes('hqdefault.jpg') || coverUrl.includes('mqdefault.jpg'))) {
            coverUrl = coverUrl.replace(/hqdefault\.jpg|mqdefault\.jpg/, 'hq720.jpg');
        }
    }
    if (!coverUrl) coverUrl = track.thumbnail || 'assets/icon.png';

    const fallbackYtThumb = (imgEl) => {
        if (!imgEl || !imgEl.src) return;
        if (imgEl.src.includes('hq720.jpg')) {
            imgEl.src = imgEl.src.replace('hq720.jpg', 'hqdefault.jpg');
        } else if (imgEl.src.includes('hqdefault.jpg')) {
            imgEl.src = imgEl.src.replace('hqdefault.jpg', 'mqdefault.jpg');
        } else if (imgEl.src.includes('maxresdefault.jpg')) {
            imgEl.src = imgEl.src.replace('maxresdefault.jpg', 'hqdefault.jpg');
        }
    };

    el.pipCoverImg.onload = () => {
        if (el.pipCoverImg.naturalWidth === 120 && el.pipCoverImg.naturalHeight === 90) fallbackYtThumb(el.pipCoverImg);
    };
    el.pipCoverImg.onerror = () => fallbackYtThumb(el.pipCoverImg);
    el.pipCoverImg.src = coverUrl;
    // The same cover in the middle of the record.
    const screenCover = document.getElementById('screen-cover');
    const screenImg = document.getElementById('screen-cover-img');
    // Same fallback as the Mini Player cover: YouTube sends a small grey 120x90 picture when the big one does not exist.
    screenImg.onload = () => {
        if (screenImg.naturalWidth === 120 && screenImg.naturalHeight === 90) fallbackYtThumb(screenImg);
    };
    screenImg.onerror = () => fallbackYtThumb(screenImg);
    screenImg.src = coverUrl;
    screenCover.classList.toggle('has-cover', coverUrl !== 'assets/icon.png'); // the app icon = no cover: the letter K

    el.pipAmbientGlow.onload = () => {
        if (el.pipAmbientGlow.naturalWidth === 120 && el.pipAmbientGlow.naturalHeight === 90) fallbackYtThumb(el.pipAmbientGlow);
    };
    el.pipAmbientGlow.onerror = () => fallbackYtThumb(el.pipAmbientGlow);
    el.pipAmbientGlow.src = coverUrl;
    el.pipSongTitle.innerText = track.title || "kaaninho's mp3";
    el.pipSongArtist.innerText = (track.type === 'youtube' ? 'YouTube Music' : track.type === 'radio' ? radioSong || 'Live Radio' : 'Local Audio');
    updatePipPlayIcon(player.isPlaying);
    checkFavStatus();
    syncPipFxStatus();
}

// Copy the state of the effect/loop/shuffle buttons (main player) to the Mini Player buttons.
function syncPipFxStatus() {
    const pairs = [[el.pipFxSlow, el.slow], [el.pipFxSpeed, el.speed], [el.pipFxReverb, el.reverb], [el.pipFxBass, el.bass],
        [el.pipFx8d, el.btn8d], [el.pipFxMuffle, el.muffle], [el.pipLoopBtn, el.loop]];
    pairs.forEach(([copy, main]) => copy.classList.toggle('active', main.classList.contains('active')));
    el.pipShuffleBtn.classList.toggle('active', isShuffleEnabled);
}

// The window changes its size a bit later than the page, so the window is resized first and the page is
// hidden (body.pip-switching) until 'window-resized' comes from main.js (the timeout is only a safety).
// Else the old layout is seen in the new size for a moment.
function resizeThenSwitch(width, height, anchor, shift, then) {
    document.body.classList.add('pip-switching');
    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        ipcRenderer.removeListener('window-resized', finish);
        // Wait about 2 frames so the browser can make the layout for the new size, then show the page.
        // (setTimeout, not requestAnimationFrame: frames can stop when the window is hidden or minimized.)
        setTimeout(() => {
            then();
            setTimeout(() => document.body.classList.remove('pip-switching'), 10);
        }, 24);
    };
    ipcRenderer.once('window-resized', finish);
    setTimeout(finish, 150);
    ipcRenderer.send('resize-window', width, height, false, false, anchor, shift);
}

// How far the Mini Player window must be from the main window, so that its expand button is on the same place of
// the screen as the Mini Player button. The Mini Player is shown for a moment to measure it, nothing is painted.
function pipButtonShift(width) {
    const from = el.pipToggleBtn.getBoundingClientRect();
    el.pipPlayerContainer.style.display = 'flex';
    const box = el.pipPlayerContainer.getBoundingClientRect();
    const to = el.pipExpandBtn.getBoundingClientRect();
    el.pipPlayerContainer.style.display = 'none';
    return {
        x: from.x + from.width / 2 - (width - (box.right - to.x - to.width / 2)),
        y: from.y + from.height / 2 - (to.y + to.height / 2 - box.y)
    };
}
let pipShift = null; // used again when the Mini Player closes
let pipShiftWidth = 0;

function enterPipMode() {
    if (isPipMode) return;
    isPipMode = true;
    pipSizePreset = 0;
    clearTimeout(playlistResizeTimeout);
    if (isPlaylistOpen) {
        isPlaylistOpen = false;
        el.playlistSidebar.classList.remove('active');
    }
    if (typeof closeSettingsPanel === 'function') closeSettingsPanel(true);
    el.ytPanel.classList.add('hidden');
    if (currentTrackData) syncPipTrackInfo(currentTrackData);
    syncPipVolume(Number(el.vol.value));
    ipcRenderer.send('set-always-on-top', true);
    // First make the window small, then show the Mini Player.
    const pipW = savedPipWidth();
    pipShift = pipButtonShift(pipW);
    pipShiftWidth = pipW;
    resizeThenSwitch(pipW, Math.round(pipW * 340 / 290), 'pip-enter', pipShift, () => {
        document.body.classList.add('pip-mode');
        el.playerContainer.style.display = 'none';
        el.pipPlayerContainer.style.display = 'flex';
    });
}

// Close the Mini Player: the main player again, in its own size.
function exitPipMode() {
    if (!isPipMode) return;
    isPipMode = false;
    clearTimeout(playlistResizeTimeout);
    // Remember the size of the Mini Player (it can be changed with the corner or the click on it).
    const pipScale = ipcRenderer.sendSync('get-ui-scale') || 1;
    const width = Math.round(window.outerWidth / pipScale);
    localStorage.setItem(PIP_WIDTH_KEY, String(width));
    ipcRenderer.send('set-always-on-top', false);
    // First make the window big, then show the main player.
    // The expand button moves with the right edge, so a new width changes the way back.
    const back = { x: pipShift.x + pipShiftWidth - width, y: pipShift.y };
    resizeThenSwitch(...mainSize(340), 'pip-exit', back, () => {
        document.body.classList.remove('pip-mode');
        el.pipPlayerContainer.style.display = 'none';
        el.playerContainer.style.display = 'flex';
    });
}

// Mini Player buttons: toggle button opens it, expand button goes back, close button closes the app window.
el.pipToggleBtn.onclick = enterPipMode;
el.pipExpandBtn.onclick = exitPipMode;
el.pipCloseBtn.onclick = () => window.close();

// Resize grip. Drag = resize in the ratio 290:340, 210 to 380 px (times the UI size). Click = next size.
// screenX / screenY are used because the window itself changes while dragging.
let isResizing = false;
let startX = 0, startY = 0;
let startW = 0;
let hasMoved = false;

el.pipResizeGrip.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isPipMode) return;
    isResizing = true;
    hasMoved = false;
    startX = e.screenX;
    startY = e.screenY;
    startW = window.outerWidth;
    // Ask for the scale only one time here (it is a sync call, too slow to do on every mouse move).
    const dragScale = ipcRenderer.sendSync('get-ui-scale') || 1;
    let pendingSize = null;
    let frameRequested = false;
    document.body.classList.add('pip-resizing');
    ipcRenderer.send('pip-resize-start');

    // Send the newest size only one time per frame, not for every mouse move.
    const sendPendingSize = () => {
        frameRequested = false;
        if (pendingSize) {
            ipcRenderer.send('pip-resize-drag', pendingSize.w, pendingSize.h);
            pendingSize = null;
        }
    };

    const onMouseMove = (ev) => {
        if (!isResizing) return;
        const deltaX = ev.screenX - startX;
        const deltaY = ev.screenY - startY;
        if (Math.abs(deltaX) > 2 || Math.abs(deltaY) > 2) {
            hasMoved = true;
        }
        // Use both directions together, so the size changes smoothly and never jumps
        // when the mouse goes up, down, left or right. Moving the mouse along the diagonal follows the corner exactly.
        const delta = (deltaX + deltaY * (290 / 340)) / 2;
        const minPipW = Math.round(210 * dragScale);
        const maxPipW = Math.round(380 * dragScale);
        const newW = Math.round(Math.min(maxPipW, Math.max(minPipW, startW + delta)));
        const newH = Math.round(newW * (340 / 290));
        pendingSize = { w: newW, h: newH };
        if (!frameRequested) {
            frameRequested = true;
            requestAnimationFrame(sendPendingSize);
        }
    };

    const onMouseUp = () => {
        if (!isResizing) return;
        isResizing = false;
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        sendPendingSize(); // do not lose the last size
        ipcRenderer.send('pip-resize-end');
        document.body.classList.remove('pip-resizing');

        if (!hasMoved) {
            pipSizePreset = (pipSizePreset + 1) % 3;
            if (pipSizePreset === 1) {
                ipcRenderer.send('resize-window', 360, 422, true);
            } else if (pipSizePreset === 2) {
                ipcRenderer.send('resize-window', 220, 258, true);
            } else {
                ipcRenderer.send('resize-window', 290, 340, true);
            }
        }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
});

// Mini Player buttons: they click the main player buttons, so the logic is only in one place.
el.pipPlayBtn.onclick = () => el.playBtn.click();
el.pipNextBtn.onclick = () => playNext();
el.pipPrevBtn.onclick = restartOrPlayPrev;

el.pipLoopBtn.onclick = () => { el.loop.click(); syncPipFxStatus(); };
el.pipShuffleBtn.onclick = () => { el.shuffle.click(); syncPipFxStatus(); };

// Volume slider and mute button (renderer.js does the work). 'holding' class is for the CSS (popup while holding).
const pipVolGroup = el.pipVolSlider.closest('.pip-vol-group');
el.pipVolSlider.addEventListener('mousedown', () => pipVolGroup.classList.add('holding'));
window.addEventListener('mouseup', () => pipVolGroup.classList.remove('holding'));
el.pipVolSlider.oninput = () => setVolumePercent(Number(el.pipVolSlider.value));
el.pipMuteBtn.onclick = toggleMute;

// Mini Player progress bar: same logic as the main progress bar.
el.pipProgressBar.oninput = () => {
    isDragging = true;
    shownCurrTime = '';
    const val = el.pipProgressBar.value;
    el.pipProgressBar.style.setProperty('--pip-prog-pct', val + '%');
    const duration = player.duration;
    if (duration) el.pipCurrTime.innerText = formatTime((val / 100) * duration);
};
el.pipProgressBar.onchange = () => {
    player.setTime(el.pipProgressBar.value);
    isDragging = false;
    el.pipProgressBar.blur();
};

// FX popup. Its buttons click the main effect buttons, a click anywhere else closes it.
// It is put just above the FX button (the button moves with the Mini Player size).
function placePipFxPopover() {
    const overlayRect = el.pipFxPopover.parentElement.getBoundingClientRect();
    const btnRect = el.pipFxBtn.getBoundingClientRect();
    el.pipFxPopover.style.bottom = (overlayRect.bottom - btnRect.top - 1) + 'px';
}
const pipFxOpen = () => !el.pipFxPopover.classList.contains('hidden');

el.pipFxBtn.onclick = (e) => {
    e.stopPropagation();
    el.pipFxPopover.classList.toggle('hidden');
    if (pipFxOpen()) placePipFxPopover();
    syncPipFxStatus();
};
window.addEventListener('resize', () => { if (pipFxOpen()) placePipFxPopover(); });
document.addEventListener('click', (e) => {
    if (!el.pipFxPopover.contains(e.target) && e.target !== el.pipFxBtn) el.pipFxPopover.classList.add('hidden');
});

[[el.pipFxSlow, el.slow], [el.pipFxSpeed, el.speed], [el.pipFxReverb, el.reverb], [el.pipFxBass, el.bass],
    [el.pipFx8d, el.btn8d], [el.pipFxMuffle, el.muffle]].forEach(([copy, main]) => {
    copy.onclick = () => { main.click(); syncPipFxStatus(); };
});
['radio', 'vinyl'].forEach(mode => {
    document.getElementById('pip-fx-' + mode).onclick = () => document.getElementById(mode + '-fx-btn').click(); // settings.js updates both buttons
});

// Keep the glow image (behind the Mini Player cover) always the same as the cover image, even if src is changed from other code.
new MutationObserver(() => {
    if (el.pipAmbientGlow.src !== el.pipCoverImg.src) el.pipAmbientGlow.src = el.pipCoverImg.src;
}).observe(el.pipCoverImg, { attributes: true, attributeFilter: ['src'] });
