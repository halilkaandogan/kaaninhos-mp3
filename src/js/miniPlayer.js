// ===================================================================
// miniPlayer.js = the Mini Player (PiP) mode. Moved out of renderer.js.
// This is a normal script (not a module), loaded after renderer.js, so it can use
// the names from renderer.js: el, player, playlistMgr, ipcRenderer, currentTrackData,
// isShuffleEnabled, isPlaylistOpen, playlistResizeTimeout, isDragging, formatTime, playNext, restartOrPlayPrev, checkFavStatus.
// renderer.js calls syncPipTrackInfo, updatePipPlayIcon and syncPipVolume from this file (only when the app runs, not at load).
// ===================================================================
 
// ---- MINI PLAYER (PiP) ----
// A small always-on-top square window with cover, ambient glow, and few buttons.
// It is the same app window, just smaller (resize-window) with a different HTML block shown.
// isPipMode = Mini Player is open. isPipMuted/pipPrevVol = mute button memory (to restore the volume).
// pipSizePreset = 0 normal (290x340), 1 big (360x422), 2 small (220x258). Click on the resize grip changes it.
let isPipMode = false;
let isPipMuted = false;
let pipPrevVol = 50;
let pipSizePreset = 0;
// The width the Mini Player had when it was closed (base size, without scale). The next time it opens with this size, not the default one.
const PIP_WIDTH_KEY = 'pixel_pip_width';
function savedPipWidth() {
    const w = parseInt(localStorage.getItem(PIP_WIDTH_KEY), 10);
    return w >= 210 && w <= 380 ? w : 290;
}

// Volume icons of the mute button (the same SVG was copied in 3 places before).
const PIP_ICON_MUTED = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>';
const PIP_ICON_VOLUME = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';

// Copy a volume (0-100) to the Mini Player: slider, fill color and mute icon. Used by the Alt +/- shortcuts (changeVolume in renderer.js).
function syncPipVolume(vol) {
    if (el.pipVolSlider) {
        el.pipVolSlider.value = vol;
        el.pipVolSlider.style.setProperty('--pip-vol-pct', vol + '%');
    }
    isPipMuted = (vol === 0);
    if (el.pipMuteBtn) {
        el.pipMuteBtn.innerHTML = isPipMuted ? PIP_ICON_MUTED : PIP_ICON_VOLUME;
    }
}

// Play/pause icon (SVG) of the Mini Player.
function updatePipPlayIcon(isPlaying) {
    if (!el.pipPlayIcon) return;
    if (isPlaying) {
        el.pipPlayIcon.innerHTML = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>';
    } else {
        el.pipPlayIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
    }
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

    if (el.pipCoverImg) {
        el.pipCoverImg.onload = () => {
            if (el.pipCoverImg.naturalWidth === 120 && el.pipCoverImg.naturalHeight === 90) {
                fallbackYtThumb(el.pipCoverImg);
            }
        };
        el.pipCoverImg.onerror = () => fallbackYtThumb(el.pipCoverImg);
        el.pipCoverImg.src = coverUrl;
    }
    // The same cover on the game screen (when the game is OFF it is shown with the record).
    const screenCover = document.getElementById('screen-cover');
    if (screenCover && coverUrl) {
        const screenImg = document.getElementById('screen-cover-img');
        // Same fallback as the Mini Player cover: YouTube sends a small grey 120x90 picture when the big one does not exist.
        screenImg.onload = () => {
            if (screenImg.naturalWidth === 120 && screenImg.naturalHeight === 90) fallbackYtThumb(screenImg);
        };
        screenImg.onerror = () => fallbackYtThumb(screenImg);
        screenImg.src = coverUrl;
        screenCover.classList.add('has-cover');
    }
    if (el.pipAmbientGlow) {
        el.pipAmbientGlow.onload = () => {
            if (el.pipAmbientGlow.naturalWidth === 120 && el.pipAmbientGlow.naturalHeight === 90) {
                fallbackYtThumb(el.pipAmbientGlow);
            }
        };
        el.pipAmbientGlow.onerror = () => fallbackYtThumb(el.pipAmbientGlow);
        el.pipAmbientGlow.src = coverUrl;
    }
    if (el.pipSongTitle) {
        el.pipSongTitle.innerText = track.title || "kaaninho's mp3";
    }
    if (el.pipSongArtist) el.pipSongArtist.innerText = (track.type === 'youtube' ? 'YouTube Music' : track.type === 'radio' ? 'Live Radio' : 'Local Audio');
    updatePipPlayIcon(player.isPlaying);
    checkFavStatus();
    syncPipFxStatus();
}

// Copy the state of the effect/loop/shuffle buttons (main player) to the Mini Player buttons.
function syncPipFxStatus() {
    if (!el.pipFxSlow) return;
    el.pipFxSlow.classList.toggle('active', el.slow.classList.contains('active'));
    el.pipFxSpeed.classList.toggle('active', el.speed.classList.contains('active'));
    el.pipFxReverb.classList.toggle('active', el.reverb.classList.contains('active'));
    el.pipFxBass.classList.toggle('active', el.bass.classList.contains('active'));
    el.pipFx8d.classList.toggle('active', el.btn8d.classList.contains('active'));
    el.pipFxMuffle.classList.toggle('active', el.muffle.classList.contains('active'));
    if (el.pipLoopBtn) el.pipLoopBtn.classList.toggle('active', el.loop.classList.contains('active'));
    if (el.pipShuffleBtn) el.pipShuffleBtn.classList.toggle('active', isShuffleEnabled);
}

// Open the Mini Player: close the side panels, hide the main player, show the mini one,
// resize the window to 290x340 (from the center), keep it always on top, and pause the game loop (save CPU).
// window.isPipActive is read by game.js.
// Resize the window first, and call "then" when the new size is ready.
// Why: the window size changes a little later than the page. If we change the page first, the old layout
// is shown in the new size for a moment (broken look). So the page is hidden (body.pip-switching) until the size is ready.
// 'window-resized' is sent by main.js after setBounds. The timeout is only a safety, in case the message is lost.
function resizeThenSwitch(width, height, anchor, then) {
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
    ipcRenderer.send('resize-window', width, height, false, false, anchor);
}

function enterPipMode() {
    if (isPipMode) return;
    isPipMode = true;
    window.isPipActive = true;
    if (window.pauseGameLoop) window.pauseGameLoop();
    pipSizePreset = 0;
    clearTimeout(playlistResizeTimeout);
    if (isPlaylistOpen) {
        isPlaylistOpen = false;
        el.playlistSidebar.classList.remove('active');
    }
    if (typeof closeSettingsPanel === 'function') closeSettingsPanel(true);
    if (el.ytPanel && !el.ytPanel.classList.contains('hidden')) {
        el.ytPanel.classList.add('hidden');
    }
    if (currentTrackData) syncPipTrackInfo(currentTrackData);
    if (el.pipVolSlider && el.vol) {
        el.pipVolSlider.value = el.vol.value;
        el.pipVolSlider.style.setProperty('--pip-vol-pct', el.vol.value + '%');
    }
    ipcRenderer.send('set-always-on-top', true);
    // First make the window small, then show the Mini Player.
    const pipW = savedPipWidth();
    resizeThenSwitch(pipW, Math.round(pipW * 340 / 290), 'pip-enter', () => {
        document.body.classList.add('pip-mode');
        if (el.playerContainer) el.playerContainer.style.display = 'none';
        if (el.pipPlayerContainer) el.pipPlayerContainer.style.display = 'flex';
    });
}

// Close the Mini Player: show the main player again, resize to 340x545, not always-on-top, game loop resumes.
function exitPipMode() {
    if (!isPipMode) return;
    isPipMode = false;
    window.isPipActive = false;
    clearTimeout(playlistResizeTimeout);
    // Remember the size of the Mini Player (it can be changed with the corner or the click on it).
    const pipScale = ipcRenderer.sendSync('get-ui-scale') || 1;
    localStorage.setItem(PIP_WIDTH_KEY, String(Math.round(window.outerWidth / pipScale)));
    ipcRenderer.send('set-always-on-top', false);
    // First make the window big, then show the main player.
    resizeThenSwitch(340, 545, 'pip-exit', () => {
        document.body.classList.remove('pip-mode');
        if (el.pipPlayerContainer) el.pipPlayerContainer.style.display = 'none';
        if (el.playerContainer) el.playerContainer.style.display = 'flex';
        paintFill(el.vol); // the volume may have been changed in the Mini Player
        if (window.resumeGameLoop) window.resumeGameLoop();
    });
}

// Mini Player buttons: toggle button opens it, expand button goes back, close button closes the app window.
if (el.pipToggleBtn) el.pipToggleBtn.onclick = enterPipMode;
if (el.pipExpandBtn) el.pipExpandBtn.onclick = exitPipMode;
if (el.pipCloseBtn) el.pipCloseBtn.onclick = () => window.close();

// Resize grip (bottom corner of the Mini Player).
//   Drag = resize the window keeping the ratio 290:340 (right/down = bigger, left/up = smaller), between 210 and 380 px (times uiScale).
//   Click without moving (less than 2 px) = go to the next size preset (normal -> big -> small -> normal).
// Uses screenX/screenY, because the window itself is changing size while dragging.
if (el.pipResizeGrip) {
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
            // Use both directions together (not only the bigger one), so the size changes smoothly and never jumps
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
}

// Mini Player buttons: they click the main player buttons, so the logic is only in one place.
if (el.pipPlayBtn) el.pipPlayBtn.onclick = () => {
    el.playBtn.click();
};

if (el.pipNextBtn) el.pipNextBtn.onclick = () => playNext();
if (el.pipPrevBtn) el.pipPrevBtn.onclick = restartOrPlayPrev;

// Loop and shuffle buttons: click the main button, then sync the look.
if (el.pipLoopBtn) el.pipLoopBtn.onclick = () => {
    el.loop.click();
    syncPipFxStatus();
};

if (el.pipShuffleBtn) el.pipShuffleBtn.onclick = () => {
    el.shuffle.click();
    syncPipFxStatus();
};

// Mini Player volume slider: copy the value to the main slider, change the volume, update the fill color
// (--pip-vol-pct CSS variable) and the mute icon (value 0 = muted icon). 'holding' class is for the CSS (popup while holding).
if (el.pipVolSlider) {
    const volGroup = el.pipVolSlider.closest('.pip-vol-group');
    el.pipVolSlider.addEventListener('mousedown', () => {
        if (volGroup) volGroup.classList.add('holding');
    });
    window.addEventListener('mouseup', () => {
        if (volGroup) volGroup.classList.remove('holding');
    });
    el.pipVolSlider.oninput = (e) => {
        el.vol.value = e.target.value;
        player.setVolume(e.target.value / 100);
        el.pipVolSlider.style.setProperty('--pip-vol-pct', e.target.value + '%');
        isPipMuted = (e.target.value == 0);
        if (el.pipMuteBtn) {
            el.pipMuteBtn.innerHTML = isPipMuted
                ? PIP_ICON_MUTED
                : PIP_ICON_VOLUME;
        }
    };
}

// Mute button: first click saves the volume and sets 0, second click restores the saved volume (50 if nothing saved).
if (el.pipMuteBtn) {
    el.pipMuteBtn.onclick = () => {
        if (!isPipMuted) {
            pipPrevVol = el.vol.value;
            el.vol.value = 0;
            player.setVolume(0);
            if (el.pipVolSlider) {
                el.pipVolSlider.value = 0;
                el.pipVolSlider.style.setProperty('--pip-vol-pct', '0%');
            }
            isPipMuted = true;
            el.pipMuteBtn.innerHTML = PIP_ICON_MUTED;
        } else {
            const restore = pipPrevVol || 50;
            el.vol.value = restore;
            player.setVolume(restore / 100);
            if (el.pipVolSlider) {
                el.pipVolSlider.value = restore;
                el.pipVolSlider.style.setProperty('--pip-vol-pct', restore + '%');
            }
            isPipMuted = false;
            el.pipMuteBtn.innerHTML = PIP_ICON_VOLUME;
        }
    };
}

// Mini Player progress bar: same logic as the main progress bar.
if (el.pipProgressBar) {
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
}

// FX button: open/close the effects popup. Click anywhere else closes it.
// Buttons inside the popup click the main effect buttons.
// Put the popup just above the FX button (5px lower than a 4px gap, so it nearly touches the button). The controls row is centered, so its height changes with the Mini Player size.
function placePipFxPopover() {
    const overlay = el.pipFxPopover.parentElement;
    const overlayRect = overlay.getBoundingClientRect();
    const btnRect = el.pipFxBtn.getBoundingClientRect();
    el.pipFxPopover.style.bottom = (overlayRect.bottom - btnRect.top - 1) + 'px';
}

if (el.pipFxBtn) {
    el.pipFxBtn.onclick = (e) => {
        e.stopPropagation();
        if (el.pipFxPopover) {
            el.pipFxPopover.classList.toggle('hidden');
            if (!el.pipFxPopover.classList.contains('hidden')) placePipFxPopover();
        }
        syncPipFxStatus();
    };
}
window.addEventListener('resize', () => {
    if (el.pipFxPopover && !el.pipFxPopover.classList.contains('hidden')) placePipFxPopover();
});
document.addEventListener('click', (e) => {
    if (el.pipFxPopover && !el.pipFxPopover.contains(e.target) && e.target !== el.pipFxBtn) {
        el.pipFxPopover.classList.add('hidden');
    }
});

if (el.pipFxSlow) el.pipFxSlow.onclick = () => { el.slow.click(); syncPipFxStatus(); };
if (el.pipFxSpeed) el.pipFxSpeed.onclick = () => { el.speed.click(); syncPipFxStatus(); };
if (el.pipFxReverb) el.pipFxReverb.onclick = () => { el.reverb.click(); syncPipFxStatus(); };
if (el.pipFxBass) el.pipFxBass.onclick = () => { el.bass.click(); syncPipFxStatus(); };
if (el.pipFx8d) el.pipFx8d.onclick = () => { el.btn8d.click(); syncPipFxStatus(); };
['radio', 'vinyl'].forEach(mode => {
    const b = document.getElementById('pip-fx-' + mode);
    if (b) b.onclick = () => document.getElementById(mode + '-fx-btn').click(); // settings.js updates both buttons
});
if (el.pipFxMuffle) el.pipFxMuffle.onclick = () => { el.muffle.click(); syncPipFxStatus(); };

// Keep the glow image (behind the Mini Player cover) always the same as the cover image, even if src is changed from other code.
if (el.pipCoverImg && el.pipAmbientGlow) {
    new MutationObserver(() => {
        if (el.pipAmbientGlow.src !== el.pipCoverImg.src) {
            el.pipAmbientGlow.src = el.pipCoverImg.src;
        }
    }).observe(el.pipCoverImg, { attributes: true, attributeFilter: ['src'] });
}
