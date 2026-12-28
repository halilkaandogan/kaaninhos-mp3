// ===================================================================
// importUI.js = the IMPORT PLAYLIST popup (Spotify / YouTube Music). Moved out of renderer.js.
// This is a normal script (not a module), loaded after renderer.js, so it can use
// the names from renderer.js: el, ipcRenderer, playlistMgr, escapeHtml, renderPlaylistsGrid.
// The real work (reading the playlist, finding the YouTube videos) is done in main.js + playlistImporter.js.
// renderer.js calls openImportModal() from the IMPORT card in the playlist grid.
// ===================================================================

// importCancelled = user pressed cancel/close. The loops below check it and stop.
let importCancelled = false;

// Open the popup at step 1 (paste a link) and clean old errors.
function openImportModal() {
    el.importModal.classList.remove('hidden');
    el.importStep1.style.display = 'flex';
    el.importStep2.style.display = 'none';
    if (el.importErrorMsg) {
        el.importErrorMsg.style.display = 'none';
        el.importErrorMsg.innerText = '';
    }
    el.importUrlInput.value = '';
    el.importUrlInput.focus();
}

// Close the popup and cancel any running YouTube import in main.js.
function closeImportModal() {
    el.importModal.classList.add('hidden');
    importCancelled = true;
    ipcRenderer.send('import-cancel');
}

el.importCloseBtn.onclick = closeImportModal;

el.importUrlInput.oninput = () => {
    if (el.importErrorMsg) el.importErrorMsg.style.display = 'none';
};

el.importUrlInput.onkeydown = (e) => {
    if (e.key === 'Enter') el.importStartBtn.click();
    if (e.key === 'Escape') closeImportModal();
};

el.importDoneBtn.onclick = () => {
    closeImportModal();
    renderPlaylistsGrid();
};

el.importCancelBtn.onclick = () => {
    importCancelled = true;
    el.importCancelBtn.style.display = 'none';
    ipcRenderer.send('import-cancel');
};

// Add one line to the import log. status: 'ok' = ✓, 'fail' = ✗, anything else ('skip') = ⊘ (already in the playlist).
function importLogAdd(text, status) {
    const item = document.createElement('div');
    item.className = 'import-log-item';
    const label = status === 'ok' ? '✓' : (status === 'fail' ? '✗' : '⊘');
    const cls = status === 'ok' ? 'import-log-ok' : (status === 'fail' ? 'import-log-fail' : 'import-log-skip');
    item.innerHTML = '<span class="import-log-name">' + escapeHtml(text) + '</span><span class="' + cls + '">' + label + '</span>';
    el.importLog.appendChild(item);
    el.importLog.scrollTop = el.importLog.scrollHeight;
}

// Start button: check the link ('import-detect-platform' in main.js -> 'youtube' or 'spotify'), show step 2 (progress),
// and run the right import function.
el.importStartBtn.onclick = async () => {
    const url = el.importUrlInput.value.trim();
    if (!url) {
        if (el.importErrorMsg) {
            el.importErrorMsg.innerText = 'Please enter a playlist URL.';
            el.importErrorMsg.style.display = 'block';
        }
        return;
    }

    // Songs copied in Spotify (Ctrl+A, Ctrl+C) are pasted as a row of song links. This way has no 100 song limit.
    const songIds = Array.from(url.matchAll(/(?:open\.spotify\.com\/(?:intl-[\w-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/g), m => m[1]);
    const platform = songIds.length ? 'spotify' : await ipcRenderer.invoke('import-detect-platform', url);
    if (!platform) {
        if (el.importErrorMsg) {
            el.importErrorMsg.innerText = 'Invalid link. Paste a Spotify or YouTube Music playlist URL.';
            el.importErrorMsg.style.display = 'block';
        }
        return;
    }

    importCancelled = false;
    el.importStep1.style.display = 'none';
    el.importStep2.style.display = 'flex';
    el.importLog.innerHTML = '';
    el.importProgressFill.style.width = '0%';
    el.importStats.innerText = '';
    el.importDoneBtn.style.display = 'none';
    el.importCancelBtn.style.display = 'block';

    if (platform === 'youtube') {
        await importYouTubePlaylist(url);
    } else {
        await importSpotifyPlaylist(url, songIds);
    }
};

// YouTube import: ask main.js for ALL tracks ('import-youtube-tracks', waits until yt-dlp finishes),
// make a new playlist, and add the songs one by one.
// Duplicates are skipped (playlist.add returns false).
// NOTE: main.js does not send 'title' for this call, so the playlist name is always 'YT Music' (max 12 chars).
async function importYouTubePlaylist(url) {
    el.importProgressLabel.innerText = 'Fetching YouTube playlist...';
    el.importProgressFill.style.width = '10%';
    el.importStats.innerText = '';

    const result = await ipcRenderer.invoke('import-youtube-tracks', url);
    const tracks = (result && result.tracks && Array.isArray(result.tracks)) ? result.tracks : [];

    if (importCancelled) {
        el.importProgressLabel.innerText = 'Import cancelled.';
        el.importStats.innerText = '';
        el.importCancelBtn.style.display = 'none';
        el.importDoneBtn.style.display = 'block';
        return;
    }
    if (!result.success || tracks.length === 0) {
        el.importProgressLabel.innerText = 'Failed to load playlist.';
        el.importStats.innerText = result.error || 'No tracks found.';
        el.importCancelBtn.style.display = 'none';
        el.importDoneBtn.style.display = 'block';
        return;
    }

    const rawName = result.title || 'YT Music';
    const playlistName = rawName.trim().substring(0, 12);
    const newId = playlistMgr.createPlaylist(playlistName);
    playlistMgr.setActive(newId);

    let added = 0;
    let failed = 0;
    // Small wait after every song, so you can see the list filling. Short lists use 45 ms per song (the old feel),
    // long lists wait less, so the whole animation takes only about 4 seconds (min 8 ms per song).
    const stepDelay = Math.max(8, Math.min(45, Math.round(4000 / tracks.length)));

    for (let i = 0; i < tracks.length; i++) {
        if (importCancelled) break;

        const track = tracks[i];
        const pct = Math.round(((i + 1) / tracks.length) * 100);
        el.importProgressFill.style.width = pct + '%';
        el.importProgressLabel.innerText = 'Imported tracks: ' + (i + 1) + '/' + tracks.length;

        const wasAdded = playlistMgr.add({
            title: track.title,
            url: track.url,
            thumbnail: track.thumbnail || 'assets/icon.png',
            type: 'youtube'
        }, false);
        // Save every 25 songs (not after every song), so a crash in a long import loses only a few songs.
        if (i % 25 === 24) playlistMgr.save();

        if (wasAdded) {
            added++;
            importLogAdd(track.title, 'ok');
        } else {
            failed++;
            importLogAdd(track.title, 'skip');
        }

        el.importStats.innerText = added + ' added \u00B7 ' + failed + ' failed \u00B7 ' + (tracks.length - i - 1) + ' remaining';
        await new Promise(r => setTimeout(r, stepDelay));
    }
    playlistMgr.save();

    el.importProgressLabel.innerText = importCancelled ? 'Import cancelled.' : 'Import completed!';
    el.importProgressFill.style.width = '100%';
    el.importStats.innerText = added + ' added \u00B7 ' + failed + ' failed';
    el.importCancelBtn.style.display = 'none';
    el.importDoneBtn.style.display = 'block';
    renderPlaylistsGrid();
}

// Spotify import: get the song list (names only), make a new playlist, then for EACH song ask main.js to find
// the best YouTube video ('import-match-spotify'). It is slow because it is one search per song.
// Songs that were not found are logged as fail, duplicates as skip. Playlist name = Spotify name (max 12 chars).
async function importSpotifyPlaylist(url, songIds = []) {
    el.importProgressLabel.innerText = songIds.length ? 'Reading songs...' : 'Fetching Spotify playlist...';
    el.importProgressFill.style.width = '5%';
    el.importStats.innerText = '';

    // Pasted songs: there is only the id of each one, main.js reads the name when it searches the song.
    const result = songIds.length
        ? { success: true, title: 'Spotify', tracks: songIds.map(spotifyId => ({ spotifyId })) }
        : await ipcRenderer.invoke('import-spotify-tracks', url);
    const spotifyTracks = (result && result.tracks && Array.isArray(result.tracks)) ? result.tracks : (Array.isArray(result) ? result : []);

    // Cancelled while the list was loading: do not make an empty playlist.
    if (importCancelled) {
        el.importProgressLabel.innerText = 'Import cancelled.';
        el.importStats.innerText = '';
        el.importCancelBtn.style.display = 'none';
        el.importDoneBtn.style.display = 'block';
        return;
    }

    if (!result.success || spotifyTracks.length === 0) {
        el.importProgressLabel.innerText = 'Failed to load playlist.';
        el.importStats.innerText = result.error || 'No tracks found. Make sure the playlist is public.';
        el.importCancelBtn.style.display = 'none';
        el.importDoneBtn.style.display = 'block';
        return;
    }

    const rawName = result.title || 'Spotify';
    const playlistName = rawName.trim().substring(0, 12);
    const newId = playlistMgr.createPlaylist(playlistName);
    playlistMgr.setActive(newId);
    // The picture of the Spotify playlist becomes the card cover (if the page has one).
    if (result.cover) playlistMgr.setCoverFromUrl(newId, result.cover);

    let matched = 0;
    let failed = 0;

    // Matching one song = one or two YouTube searches (about 1-2 seconds). SPOTIFY_PARALLEL searches run at the
    // same time, and as soon as ONE is ready the next song starts, so a slow song does not hold the others.
    // The songs are still added in the Spotify order: we wait for song i while later songs search.
    // (Do not make this number much bigger: YouTube can block too many searches at once.)
    const SPOTIFY_PARALLEL = 6;
    const pending = [];
    let next = 0; // the first song that is not started yet
    const startNext = () => {
        if (importCancelled || next >= spotifyTracks.length) return;
        const j = next++;
        pending[j] = ipcRenderer.invoke('import-match-spotify', spotifyTracks[j])
            .catch(() => ({ success: false }))
            .finally(startNext);
    };
    for (let k = 0; k < SPOTIFY_PARALLEL; k++) startNext();

    for (let i = 0; i < spotifyTracks.length; i++) {
        if (importCancelled) break;

        const pct = Math.round(10 + ((i + 1) / spotifyTracks.length) * 90);
        el.importProgressFill.style.width = pct + '%';
        el.importProgressLabel.innerText = 'Matched tracks: ' + (i + 1) + '/' + spotifyTracks.length;

        const matchResult = await pending[i];
        pending[i] = null; // the answer is used, do not keep it in memory
        if (importCancelled) break;
        const st = spotifyTracks[i];
        const displayName = matchResult.name || (st.title ? st.title + (st.artist ? ' - ' + st.artist : '') : 'Song ' + (i + 1));

        if (matchResult.success && matchResult.track) {
            const wasAdded = playlistMgr.add({
                title: matchResult.track.title,
                url: matchResult.track.url,
                thumbnail: matchResult.track.thumbnail || 'assets/icon.png',
                type: 'youtube'
            }, false);
            if (i % 25 === 24) playlistMgr.save();
            if (wasAdded) {
                matched++;
                importLogAdd(displayName, 'ok');
            } else {
                failed++;
                importLogAdd(displayName, 'skip');
            }
        } else {
            failed++;
            importLogAdd(displayName, 'fail');
        }

        el.importStats.innerText = matched + ' added \u00B7 ' + failed + ' failed \u00B7 ' + (spotifyTracks.length - i - 1) + ' remaining';
    }
    playlistMgr.save();

    el.importProgressLabel.innerText = importCancelled ? 'Import cancelled.' : 'Import completed!';
    el.importProgressFill.style.width = '100%';
    el.importStats.innerText = matched + ' added \u00B7 ' + failed + ' failed';
    el.importCancelBtn.style.display = 'none';
    el.importDoneBtn.style.display = 'block';
    renderPlaylistsGrid();
}
