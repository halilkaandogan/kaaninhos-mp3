// ===================================================================
// queue.js = the 'Up Next' queue (QUEUE tab of the side panel). Moved out of renderer.js.
// This is a normal script (not a module), loaded after renderer.js, so it can use
// the names from renderer.js: el, queue, currentTrackData, playlistMgr, escapeHtml, playTrack, playNext,
// preloadNextTrack, checkFavStatus, showPrompt, showCustomAlert, renderPlaylistsGrid.
// The 'queue' array itself stays in renderer.js, because playNext and preloadNextTrack use it too.
// ===================================================================

// Add a song to the end of the queue. If the queue was empty and nothing plays yet, start it now.
function addToQueue(track) {
    queue.push(track);
    renderQueue();
    if (queue.length === 1 && !player.src) playNext(); // no song is loaded
}

// Draw the queue list: current song on top (accent color), then the 'Up Next' songs.
// Click a song = play it now (and remove it from the queue). ❌ = remove. Drag = change the order.
// After a change we call preloadNextTrack() because the next song may be different now.
function renderQueue() {
    if (!el.queueList) return;
    el.queueList.innerHTML = '';
    el.queueContainer.style.setProperty('--num-width', (String(queue.length).length * 8) + 'px');

    if (currentTrackData) {
        const div = document.createElement('div');
        div.className = 'yt-item';
        div.innerHTML = `<div class="row-num"></div><div class="row-title current">${escapeHtml(currentTrackData.title)}</div>`;
        el.queueList.appendChild(div);
    }

    if (queue.length === 0 && !currentTrackData) {
        el.queueList.innerHTML = '<p class="list-empty">QUEUE EMPTY</p>';
        return;
    }

    queue.forEach((track, index) => {
        const div = document.createElement('div');
        div.className = 'yt-item';
        div.draggable = true;
        div.innerHTML = `
            <div class="row-num">${index + 1}</div>
            <div class="row-title">${escapeHtml(track.title)}</div>
            <div class="row-buttons"><button class="row-btn delete-btn" title="Remove">❌</button></div>
        `;

        div.ondragstart = (e) => {
            e.dataTransfer.setData('text/plain', 'queue_' + index);
            div.style.opacity = '0.5';
        };
        div.ondragend = () => div.style.opacity = '1';
        div.ondragover = (e) => e.preventDefault();
        div.ondrop = (e) => {
            e.preventDefault();
            const data = e.dataTransfer.getData('text/plain');
            if (data.startsWith('queue_')) {
                const fromIndex = parseInt(data.replace('queue_', ''));
                if (fromIndex !== index) {
                    const movedItem = queue.splice(fromIndex, 1)[0];
                    queue.splice(index, 0, movedItem);
                    renderQueue();
                    preloadNextTrack();
                }
            }
        };

        div.onclick = (e) => {
            if (e.target.closest('.delete-btn')) {
                e.stopPropagation();
                queue.splice(index, 1);
                renderQueue();
                preloadNextTrack();
                return;
            }
            const t = queue.splice(index, 1)[0];
            renderQueue();
            playTrack(t, null, true);
        };
        el.queueList.appendChild(div);
    });
}

// CLEAR button empties the queue.
el.clearQueueBtn.onclick = () => {
    queue = [];
    renderQueue();
};

// SAVE button: make a new playlist from the queue (the song that plays now + the 'Up Next' songs).
// A song is never added two times. The tracks are copied, so renaming a song in the new playlist
// does not rename it in the other playlists.
function saveQueueAsPlaylist() {
    const tracks = currentTrackData ? [currentTrackData].concat(queue) : queue.slice();
    if (tracks.length === 0) {
        showCustomAlert('The queue is empty.', 'Notice');
        return;
    }
    showPrompt('Save Queue As:', 'Queue', (name) => {
        if (!name || !name.trim()) return;
        const playlistName = name.trim().substring(0, 12);
        const newId = playlistMgr.createPlaylist(playlistName);
        let added = 0;
        tracks.forEach(t => {
            if (playlistMgr.addTo(newId, Object.assign({}, t), false)) added++;
        });
        playlistMgr.save();
        renderPlaylistsGrid();
        checkFavStatus();
        showCustomAlert(added + (added === 1 ? ' song' : ' songs') + " saved to '" + playlistName + "'.", 'Saved');
    }, 12);
}

el.saveQueueBtn.onclick = saveQueueAsPlaylist;
