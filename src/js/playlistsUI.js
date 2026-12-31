// playlistsUI.js = the playlists panel: grid of cards, songs of one playlist, search, heart button, add-to-playlist popup.
// This is a normal script (not a module), loaded after renderer.js, so it uses its names.

// ---- Covers on the playlist cards ----
// A card shows the covers of its first songs: 4 or more different covers = a 2x2 collage, fewer = the first cover alone,
// none = the 🎵 emoji. A picture is loaded only while its card is near the screen, and dropped again when the card
// goes far away (the scrolling box is the grid view), so many playlists never keep many pictures in memory.
const cardCoverObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
        const img = entry.target;
        if (entry.isIntersecting) {
            if (!img.getAttribute('src')) img.src = img.dataset.src;
        } else if (img.getAttribute('src')) {
            img.removeAttribute('src');
        }
    }
}, { root: el.playlistsGridView, rootMargin: '120px 0px' });

// A YouTube picture: the 16:9 one (320x180) has no black bars and is small, so it loads fast and needs little memory.
// (The normal one is 4:3 with black bars on the top and the bottom.) The long part after "?" is only for the big picture.
function smallCoverUrl(url) {
    const match = /^(https?:\/\/[^/]*ytimg\.com\/vi\/[^/]+\/)/.exec(String(url));
    return match ? match[1] + 'mqdefault.jpg' : String(url);
}

// Up to 4 different covers from the first songs (looks at 60 songs at most, so a big list stays fast).
function playlistCovers(p) {
    const found = [];
    for (let i = 0; i < p.tracks.length && i < 60 && found.length < 4; i++) {
        const cover = p.tracks[i].thumbnail;
        if (cover && !found.includes(cover)) found.push(cover);
    }
    return found;
}

// The cover of a playlist as { cls, inner }: cls = 'blank' (no cover yet), 'cover' (one picture) or 'cover collage' (4 pictures),
// inner = the html inside. The addresses are in data-src (the card loads them lazily, the edit popup at once).
// auto = true ignores the picture chosen by the user (what AUTO would give).
function playlistCoverView(p, auto = false) {
    const covers = p.cover && !auto ? [p.cover] : playlistCovers(p);
    if (covers.length === 0) return { cls: 'blank', inner: '🎵' };
    const shown = covers.length >= 4 ? covers : covers.slice(0, 1);
    // A collage uses the small YouTube pictures (4 small ones); one cover is shown large, so it uses the normal picture.
    const images = shown.map(c => '<img alt="" draggable="false" data-src="' + escapeHtml(smallCoverUrl(c)) + '">').join('');
    return { cls: 'cover' + (shown.length === 4 ? ' collage' : ''), inner: images };
}

function playlistCardIcon(p) {
    const view = playlistCoverView(p);
    return '<div class="playlist-card-icon ' + view.cls + '">' + view.inner + '</div>';
}

// The longest playlist name. A name that does not fit slides (titleScroll.js) or ends with "...".
const PLAYLIST_NAME_MAX = 30;

// The edit popup of a playlist: name, cover (picture on the left, PICK / AUTO) and DELETE (asks first).
// afterSave runs when the popup is saved, afterDelete when the playlist is deleted.
function openPlaylistEditor(p, afterSave, afterDelete) {
    showPrompt("Edit details", p.name, (newName, coverChange) => {
        if (newName && newName.trim()) {
            p.name = newName.trim().substring(0, PLAYLIST_NAME_MAX);
            playlistMgr.save();
        }
        // A picture chosen in the popup, or AUTO (back to the covers of the songs).
        if (coverChange && !playlistMgr.setCover(p.id, coverChange === 'auto' ? null : coverChange)) {
            showCustomAlert("This picture cannot be used.", "Error");
        }
        afterSave();
    }, PLAYLIST_NAME_MAX, {
        view: playlistCoverView(p),
        autoView: playlistCoverView(p, true),
        onDelete: () => showConfirm(`Delete '${p.name}'?`, (confirmed) => {
            if (!confirmed) return;
            if (!playlistMgr.deletePlaylist(p.id)) showCustomAlert('You cannot delete\nyour last playlist.', "Error");
            else afterDelete();
        })
    });
}

// Set by importUI.js: how far the running import is (null = none, 'paused'). The IMPORT card shows it.
let importPercent = null;
const IMPORT_TITLE = 'IMPORT <svg class="import-icon" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"><path d="M6 1v6.5M3 5l3 3 3-3M1.5 10.5h9"/></svg>';
const importCardTitle = () => importPercent === null ? IMPORT_TITLE : importPercent === 'paused' ? 'IMPORT PAUSED' : 'IMPORT ' + importPercent + '%';

// ---- Playlists grid ----
// NEW LIST and IMPORT first, then one card for every playlist.
// Files or a YouTube song can be dropped on a card. Names go through escapeHtml before innerHTML.
function renderPlaylistsGrid() {
    cardCoverObserver.disconnect();
    el.playlistsGrid.innerHTML = '';

    const addCard = document.createElement('div');
    addCard.className = 'playlist-card action';
    addCard.innerHTML = '<div class="playlist-card-title">+ NEW LIST</div>';
    addCard.ondragover = (e) => { e.preventDefault(); addCard.classList.add('drag-over'); };
    addCard.ondragleave = () => addCard.classList.remove('drag-over');
    addCard.ondrop = (e) => {
        e.preventDefault();
        addCard.classList.remove('drag-over');
        // Files or a YouTube song dropped here -> make a new playlist for them.
        // Name = the dropped folder (or file) name, cut like the other names.
        if (dragHasFiles(e) || dragHasYtTrack(e)) {
            const firstFile = dragHasFiles(e) && e.dataTransfer.files[0] ? e.dataTransfer.files[0].path : '';
            const name = (firstFile ? path.basename(firstFile, path.extname(firstFile)) : 'New List').trim().substring(0, PLAYLIST_NAME_MAX) || 'New List';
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
                playlistMgr.createPlaylist(name.trim().substring(0, PLAYLIST_NAME_MAX));
                renderPlaylistsGrid();
            }
        }, PLAYLIST_NAME_MAX);
    };
    el.playlistsGrid.appendChild(addCard);

    const importCard = document.createElement('div');
    importCard.className = 'playlist-card action import-card';
    importCard.innerHTML = '<div class="playlist-card-title">' + importCardTitle() + '</div>';
    importCard.onclick = () => {
        if (isPlaylistDragging) return;
        openImportModal();
    };
    el.playlistsGrid.appendChild(importCard);

    // One card for every playlist: click = open, drag = change the order.
    playlistMgr.getAllPlaylists().forEach((p, index) => {
        const card = document.createElement('div');
        card.className = 'playlist-card tile';
        card.draggable = true;
        card.dataset.id = p.id;

        card.innerHTML = `
            ${playlistCardIcon(p)}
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

        // Name, cover and delete are behind the pencil inside the playlist.
        card.onclick = () => {
            if (isPlaylistDragging) return;
            playlistMgr.setActive(p.id);
            openPlaylistDetail();
        };

        el.playlistsGrid.appendChild(card);
        card.querySelectorAll('.cover img').forEach(img => {
            img.onerror = () => { img.style.visibility = 'hidden'; }; // no internet, or the file is gone: the plain box stays
            cardCoverObserver.observe(img);
        });
    });
}

// Grid view <-> songs of one playlist. A playlist always opens with an empty search box.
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

// The pencil in the open playlist: the same edit popup as on the card.
el.playlistEditBtn.onclick = () => {
    const p = playlistMgr.getPlaylist(playlistMgr.activeId);
    if (!p) return;
    openPlaylistEditor(p, () => { el.currentPlaylistTitle.innerText = p.name; }, openPlaylistsGrid);
};

// Draw the songs of the ACTIVE playlist. Current song has the 'current' class (color + a play sign from CSS).
// Each row: click = play, ➕ = add to queue, ✏️ = rename, ❌ = remove. Rows can be dragged to reorder.
// Search box: only the songs whose name has the typed text are shown (the numbers stay the real place in the list).
// While a search is active, the rows cannot be dragged, because the order you see is not the full list.
// from > 0 = the first rows are there already, only the songs after them are added.
function renderPlaylistDetail(from = 0) {
    const activeP = playlistMgr.getPlaylist(playlistMgr.activeId);
    if (!activeP) return;

    el.currentPlaylistTitle.innerText = activeP.name;
    if (!from) el.favList.innerHTML = '';
    // Width of the number column: as wide as the biggest number (3 songs = 1 digit, 120 songs = 3 digits).
    el.playlistDetailView.style.setProperty('--num-width', (String(activeP.tracks.length).length * 8) + 'px');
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
        if (index < from || (filter && !String(track.title || '').toLowerCase().includes(filter))) return;
        shown++;
        const div = document.createElement('div');
        div.className = 'fav-item';
        div.draggable = !filter;
        div.track = track; // used by markCurrentRow

        const isCurrent = isPlayingTrack(track, activeP.tracks);

        div.innerHTML = `
            <div class="row-num">${index + 1}</div>
            <div class="row-title${isCurrent ? ' current' : ''}">${escapeHtml(track.title)}</div>
            <div class="row-buttons">
                <button class="row-btn add-queue-btn" title="Add to Queue">➕</button>
                <button class="row-btn edit-track-btn" title="Rename">✏️</button>
                <button class="row-btn delete-btn" title="Remove">❌</button>
            </div>
        `;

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

        // Rename, also on the players if this song plays now.
        const editBtn = div.querySelector('.edit-track-btn');
        editBtn.onclick = () => {
            showPrompt("Rename Track:", track.title, (newName) => {
                if (newName && newName.trim()) {
                    track.title = newName.trim();
                    playlistMgr.save();
                    renderPlaylistDetail();

                    if (currentTrackData && currentTrackData.url === track.url) {
                        currentTrackData.title = track.title;
                        showSongName(track);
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
                    playlistMgr.remove(track);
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

    if (shown === 0 && !from) el.favList.innerHTML = '<p class="list-empty">NO MATCH</p>';
    else el.favList.appendChild(rows);
}

// Songs came into a list during an import: show them where that list is on the screen.
function showImportedSongs(id) {
    const card = el.playlistsGrid.querySelector('.import-card .playlist-card-title');
    if (card) card.innerHTML = importCardTitle();
    const p = playlistMgr.getPlaylist(id);
    if (!p) return;
    const count = el.playlistsGrid.querySelector('[data-id="' + id + '"] .playlist-card-count');
    if (count) count.textContent = p.tracks.length + ' tracks';
    if (el.playlistDetailView.style.display !== 'none' && playlistMgr.activeId === id) {
        // Only the new rows are added, so the list does not jump. A search needs the whole list again.
        const rows = el.playlistSearchInput.value.trim() ? 0 : el.favList.querySelectorAll('.fav-item').length;
        renderPlaylistDetail(rows);
    }
    // The lists inside the MP3 display (views.js).
    if (isMp3() && (mp3Screen === 'lists' || (mp3Screen === 'songs' && mp3ListId === id))) {
        const top = mp3Menu.scrollTop;
        drawMp3Menu();
        mp3Menu.scrollTop = top;
    }
}

// Song changed: move the 'current' class to the new song's row. Much faster than drawing the list again.
function markCurrentRow() {
    const p = playlistMgr.getPlaylist(playlistMgr.activeId);
    for (const row of el.favList.children) {
        if (!row.track) continue;
        const title = row.querySelector('.row-title');
        const isCurrent = isPlayingTrack(row.track, p ? p.tracks : []);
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

el.favBtn.onclick = () => {
    if (!currentTrackData) {
        showCustomAlert('I cannot save silence!\nPlay a song first.', "Oops!");
        return;
    }
    openAddTrackModal(currentTrackData);
};

// Adding asks first: a click on the wrong list must not put the song there.
const askToAdd = (question, add, yes = 'YES', no = 'NO') => showConfirm(question, ok => { if (ok) add(); }, true, yes, no);
const askAgain = (question, add) => askToAdd(question, add, 'ADD ANYWAY', 'CANCEL'); // the song is there already
// The question of one list: a song that is in it gets its own words and button.
const askForList = (name, there, add) => there
    ? askAgain("Already in the playlist\n'" + name + "'.", add)
    : askToAdd("Add to '" + name + "'?", add);

// Popup: choose a playlist for the song (trackData). A song that is already in it is added again only with
// ADD ANYWAY. After adding, refresh the playlist views if the side panel is open.
function openAddTrackModal(trackData) {
    // The MP3 view shows the playlists inside its display (views.js).
    if (isMp3() && !document.body.classList.contains('pip-mode')) return openMp3Add(trackData);
    el.modalGrid.innerHTML = '';

    playlistMgr.getAllPlaylists().forEach(p => {
        const card = document.createElement('div');
        card.className = 'playlist-card';
        card.innerHTML = `<div class="playlist-card-icon">🎵</div><div class="playlist-card-title">${escapeHtml(p.name)}</div>`;
        const add = (again) => {
            // A copy: a rename in one list does not rename it in the others.
            if (playlistMgr.addTo(p.id, { ...trackData }, true, again)) checkFavStatus();
            el.addModal.classList.add('hidden');

            if (isPlaylistOpen) {
                renderPlaylistsGrid();
                if (el.playlistDetailView.style.display !== 'none' && playlistMgr.activeId === p.id) {
                    renderPlaylistDetail();
                }
            }
        };
        card.onclick = () => {
            const there = p.tracks.some(t => t.url === trackData.url);
            askForList(p.name, there, () => add(there));
        };
        el.modalGrid.appendChild(card);
    });

    el.addModal.classList.remove('hidden');
}

el.closeAddModalBtn.onclick = () => el.addModal.classList.add('hidden');

renderPlaylistsGrid();
