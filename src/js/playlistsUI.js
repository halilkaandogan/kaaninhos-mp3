// playlistsUI.js = the playlists panel: grid of cards, songs of one playlist, search, heart button, add-to-playlist popup.
// Moved out of renderer.js. This is a normal script (not a module), loaded after renderer.js, so it uses its names.

// ---- Playlists UI ----
// Draw the grid of playlist cards. First two cards are special: '+' (new) and IMPORT.
// Playlist names are cut to 12 characters (UI is small).
// Drag and drop: drag a playlist card to change the order, or drop files / a YouTube song on a card to add them.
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
                if (currentTrackData) preloadNextTrack(); // the next song can be another one now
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
                        sendPlayerState();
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

// Draw the playlist grid at start.
renderPlaylistsGrid();
