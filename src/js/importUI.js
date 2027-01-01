// importUI.js = the IMPORT popup (Spotify / YouTube Music), opened from the playlist grid.
// main.js and playlistImporter.js do the real work. Loaded after renderer.js and uses its names.
// Every pasted link is a 'job' with its own tab: one runs, the next ones wait. A job can be paused,
// then the next one runs. RESUME on a job pauses the one that runs.
// An import goes on while the popup is hidden (−, or a click outside). × stops everything.
// importPercent (playlistsUI.js) is not null while a job runs.

// The links of this round: { url, platform, state: 'waiting' | 'running' | 'paused' | 'done', started,
// stopped, listId, name, label, percent, stats, added, failed, onlyFailed, log }
// The loops of a stopped job (FINISH, REMOVE, ×) leave without a word.
// failed = songs that were not found.
let importJobs = [];
let importShown = null; // the job whose tab is open
let importNumber = 0; // every job gets its own number

const runningImport = () => importJobs.find(job => job.state === 'running');
const importsOpen = () => importJobs.some(job => job.state !== 'done'); // something is not over

// ---- The popup ----
// What happens with a link of each service.
const IMPORT_INFO = {
    spotify: 'Spotify gives no music.\nThe closest match on YouTube is added.\nSome songs can be another version.\nThe playlist must be public.',
    youtube: 'Paste a public or unlisted playlist link.'
};
const importBadges = [...document.querySelectorAll('.import-platform-badge')];

// platform = null closes the box.
function showImportInfo(platform) {
    el.importInfo.innerText = IMPORT_INFO[platform] || '';
    el.importInfo.style.display = platform ? '' : 'none';
    importBadges.forEach(badge => badge.classList.toggle('selected', badge.dataset.platform === platform));
}
// A second click on the same one closes it.
importBadges.forEach(badge => {
    badge.onclick = () => showImportInfo(badge.classList.contains('selected') ? null : badge.dataset.platform);
});

// Step 1 (paste a link). While a job runs, the link goes to the waiting line.
function showImportLink() {
    const running = importsOpen();
    el.importStep1.style.display = 'flex';
    el.importStep2.style.display = 'none';
    el.importMinBtn.style.display = running ? '' : 'none';
    el.importStartBtn.innerText = running ? 'ADD TO QUEUE' : 'IMPORT';
    if (el.importErrorMsg) {
        el.importErrorMsg.style.display = 'none';
        el.importErrorMsg.innerText = '';
    }
    el.importUrlInput.value = '';
    showImportInfo(null);
    el.importUrlInput.focus();
}

// Step 2 (progress and results).
function showImportProgress() {
    el.importStep1.style.display = 'none';
    el.importStep2.style.display = 'flex';
    drawImport();
    el.importLog.scrollTop = el.importLog.scrollHeight; // a hidden box does not scroll
}

// Only real changes are written: a text that is replaced under the mouse can eat the click.
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

function drawImportTabs() {
    const tabs = el.importTabs;
    while (tabs.children.length < importJobs.length) {
        const tab = document.createElement('button');
        tab.className = 'import-tab';
        tab.append(document.createElement('b'), document.createElement('small'));
        tabs.appendChild(tab);
    }
    while (tabs.children.length > importJobs.length) tabs.lastChild.remove();
    importJobs.forEach((job, i) => {
        const tab = tabs.children[i];
        const state = { waiting: 'waiting', running: job.percent + '%', paused: 'paused', done: job.listId ? '✓' : '✗' }[job.state];
        setText(tab.children[0], job.name || '#' + (i + 1));
        setText(tab.children[1], state);
        tab.classList.toggle('selected', job === importShown);
        tab.onclick = () => { importShown = job; drawImport(); };
    });
}

// Step 2 shows the job of the open tab.
function drawImport() {
    const job = importShown;
    if (!job) return;
    drawImportTabs();
    const open = importsOpen();
    const paused = job.state === 'paused';
    setText(el.importProgressLabel, paused ? 'Paused.' : job.label);
    el.importProgressFill.style.width = job.percent + '%';
    // 'N added' and 'N failed' are buttons: the whole log, or only the songs that did not get in.
    const onlyFailed = job.onlyFailed && job.failed > 0;
    const stats = paused ? job.stats.split(' \u00B7 ')[0] : job.stats; // no time left while it stands
    el.importStats.innerText = [stats, onlyFailed ? 'click a song to search it' : ''].filter(Boolean).join('\n');
    el.importAllBtn.style.display = el.importFailedBtn.style.display = job.listId ? '' : 'none';
    setText(el.importAllBtn, job.added + ' added');
    setText(el.importFailedBtn, job.failed + ' failed');
    el.importFailedBtn.disabled = !job.failed;
    el.importAllBtn.classList.toggle('selected', !onlyFailed);
    el.importFailedBtn.classList.toggle('selected', onlyFailed);
    if (el.importLog.firstChild !== job.log) {
        el.importLog.replaceChildren(job.log);
        el.importLog.scrollTop = el.importLog.scrollHeight;
    }
    el.importLog.classList.toggle('only-failed', onlyFailed);
    // A finished tab can be closed when there are others (one alone has DONE).
    const finished = job.state === 'done';
    el.importPauseBtn.style.display = finished ? 'none' : '';
    el.importStopBtn.style.display = finished && importJobs.length < 2 ? 'none' : '';
    setText(el.importPauseBtn, paused ? 'RESUME' : 'PAUSE');
    setText(el.importStopBtn, finished ? 'CLOSE TAB' : job.listId ? 'FINISH' : 'REMOVE');
    el.importStopBtn.classList.toggle('import-stop-btn', !finished); // red only when it stops something
    // Tabs with + (one more link). Nothing of this is needed for one finished link.
    el.importTabs.parentElement.style.display = open || importJobs.length > 1 ? '' : 'none';
    el.importMoreBtn.style.display = open ? '' : 'none';
    el.importDoneBtn.style.display = open ? 'none' : '';
    el.importMinBtn.style.display = open ? '' : 'none';
}

// Something of this job changed.
function updateImport(job) {
    if (job === importShown) drawImport();
    else drawImportTabs();
}

function openImportModal() {
    el.importModal.classList.remove('hidden');
    // A round that is not over, or one with missing songs, is shown again (until DONE or ×).
    if (importsOpen() || importJobs.some(job => job.failed)) return showImportProgress();
    importJobs = [];
    importShown = null;
    showImportLink();
}

// × and DONE: stops everything and forgets the round. The songs that are already in a list stay.
// From the 'add link' step × only goes back to the progress.
function closeImportModal() {
    const open = importsOpen();
    if (open && el.importStep1.style.display !== 'none') return showImportProgress();
    el.importModal.classList.add('hidden');
    importJobs.forEach(job => { job.stopped = true; });
    importJobs = [];
    importShown = null;
    if (!open) return;
    importPercent = null;
    ipcRenderer.send('import-cancel');
    playlistMgr.save();
    renderPlaylistsGrid();
}

el.importMoreBtn.onclick = showImportLink;
el.importCloseBtn.onclick = closeImportModal;
el.importMinBtn.onclick = () => el.importModal.classList.add('hidden');

el.importUrlInput.oninput = () => {
    if (el.importErrorMsg) el.importErrorMsg.style.display = 'none';
    // A Spotify link is pasted: say at once that the songs come from YouTube.
    if (/open\.spotify\.com/i.test(el.importUrlInput.value)) showImportInfo('spotify');
};

el.importUrlInput.onkeydown = (e) => {
    if (e.key === 'Enter') el.importStartBtn.click();
    if (e.key === 'Escape') closeImportModal();
};

el.importDoneBtn.onclick = () => {
    closeImportModal();
    renderPlaylistsGrid();
};

// FINISH: this job ends with the songs it has. REMOVE: a link without a list is taken out.
// CLOSE TAB: a finished one leaves the popup.
el.importStopBtn.onclick = () => {
    const job = importShown;
    if (!job) return;
    job.stopped = true;
    if (job.listId && job.state !== 'done') {
        endImport(job, 'Finished early.', ''); // the tab stays open, so the numbers can be read
        return;
    }
    if (!job.listId) ipcRenderer.send('import-cancel', job.id); // yt-dlp may still read its list
    const at = importJobs.indexOf(job);
    importJobs.splice(at, 1);
    importShown = runningImport() || importJobs[Math.max(0, at - 1)] || null;
    startWaitingImport();
    if (importShown) drawImport();
    else closeImportModal();
    renderPlaylistsGrid();
};

el.importPauseBtn.onclick = () => {
    const job = importShown;
    if (!job || job.state === 'done') return;
    if (job.state === 'paused') {
        resumeImport(job);
    } else {
        job.state = 'paused';
        playlistMgr.save();
        startWaitingImport();
    }
    drawImport();
    renderPlaylistsGrid();
};

function showImportSongs(onlyFailed) {
    if (!importShown) return;
    importShown.onlyFailed = onlyFailed;
    drawImport();
    el.importLog.scrollTop = 0;
}
el.importAllBtn.onclick = () => showImportSongs(false);
el.importFailedBtn.onclick = () => showImportSongs(true);

// A missing song is searched by hand: the popup hides (a running import goes on) and the YouTube box
// opens with its name. The IMPORT card brings the popup back.
function searchMissingSong(name) {
    el.importModal.classList.add('hidden');
    if (isMp3()) openMp3Panel('yt-toggle-btn');
    else el.ytPanel.classList.remove('hidden');
    // The short name finds more: no "(feat. ...)", no "- Remastered", the first artist only.
    const at = name.lastIndexOf(' - ');
    const title = (at > 0 ? name.slice(0, at) : name).replace(/\s*[([][^)\]]*[)\]]/g, '').split(' - ')[0];
    const artist = at > 0 ? name.slice(at + 3).split(',')[0] : '';
    el.ytInput.value = `${title} ${artist}`.trim().slice(0, 200) || name.slice(0, 200);
    el.ytSearchBtn.click();
}

let importChecking = false; // a second Enter while the link is checked does nothing

el.importStartBtn.onclick = async () => {
    if (importChecking) return;
    const url = el.importUrlInput.value.trim();
    if (!url) {
        if (el.importErrorMsg) {
            el.importErrorMsg.innerText = 'Please enter a playlist URL.';
            el.importErrorMsg.style.display = 'block';
        }
        return;
    }

    importChecking = true;
    const platform = await ipcRenderer.invoke('import-detect-platform', url);
    importChecking = false;
    if (!platform) {
        if (el.importErrorMsg) {
            el.importErrorMsg.innerText = 'Invalid link. Paste a Spotify or YouTube Music playlist URL.';
            el.importErrorMsg.style.display = 'block';
        }
        return;
    }

    const job = {
        id: ++importNumber, url, platform, state: 'waiting', started: false, stopped: false, listId: null, name: '', label: 'Waiting for the one before it.',
        percent: 0, stats: '', added: 0, failed: 0, onlyFailed: false, log: document.createElement('div')
    };
    if (!importsOpen()) importJobs = []; // a new round
    importJobs.push(job);
    const running = runningImport(); // paused jobs do not hold the new one back
    importShown = running || job;
    if (!running) startImport(job);
    showImportProgress();
    renderPlaylistsGrid();
};

// ---- The jobs ----
// Does not touch which step is on the screen: the user can be typing the next link.
function startImport(job) {
    job.state = 'running';
    job.started = true;
    job.label = 'Starting...';
    importPercent = 0;
    if (job.platform === 'youtube') importYouTubePlaylist(job);
    else importSpotifyPlaylist(job);
}

// Nothing runs: the next waiting link starts. Paused jobs stay paused.
function startWaitingImport() {
    if (runningImport()) return null;
    const next = importJobs.find(job => job.state === 'waiting');
    if (next) startImport(next);
    else importPercent = importsOpen() ? 'paused' : null;
    return next;
}

// Only one job runs: the one that ran is paused.
function resumeImport(job) {
    const running = runningImport();
    if (running) running.state = 'paused';
    if (!job.started) return startImport(job);
    job.state = 'running';
    importPercent = job.percent;
}

// The loops of a job stop here while it is paused. false = the job was stopped, leave at once.
async function importTurn(job) {
    while (job.state === 'paused' && !job.stopped) await new Promise(r => setTimeout(r, 200));
    return !job.stopped;
}

// A job is over (finished, failed or stopped). follow = its open tab moves on to the next job.
function endImport(job, label, stats, follow) {
    job.state = 'done';
    job.label = label;
    job.stats = stats;
    playlistMgr.save();
    const next = startWaitingImport();
    if (next && follow && importShown === job) importShown = next;
    drawImport();
    // All done with songs missing: a hidden popup comes back to show them, but not over a YouTube search.
    const withMissing = !importsOpen() && importJobs.find(other => other.failed);
    if (withMissing && el.importModal.classList.contains('hidden') && el.ytPanel.classList.contains('hidden')) {
        importShown = withMissing;
        el.importModal.classList.remove('hidden');
        showImportProgress();
    }
    renderPlaylistsGrid();
    if (job.listId) showImportedSongs(job.listId);
}

function setImportProgress(job, percent) {
    job.percent = Math.round(percent);
    if (job.state === 'running') importPercent = job.percent; // a paused one does not take the card
}

const SEARCH_ICON = '<svg class="import-log-search" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="5" cy="5" r="3.6"/><path d="M7.8 7.8L11 11"/></svg>';

// Add one line to the log of a job. status: 'ok' = ✓, 'fail' = ✗ (not found). A click on a missing song searches it, search = false when its name is not known.
function importLogAdd(job, text, status, search = true) {
    const item = document.createElement('div');
    item.className = 'import-log-item' + (status === 'ok' ? '' : ' is-missing');
    const label = status === 'ok' ? '✓' : '✗';
    const canSearch = status !== 'ok' && search;
    item.innerHTML = '<span class="import-log-name">' + escapeHtml(text) + '</span>' + (canSearch ? SEARCH_ICON : '')
        + '<span class="import-log-' + status + '">' + label + '</span>';
    if (canSearch) {
        item.title = 'Search on YouTube';
        item.onclick = () => searchMissingSong(text);
    }
    job.log.appendChild(item);
    if (job === importShown) el.importLog.scrollTop = el.importLog.scrollHeight;
}

// The cards and the open list follow the import, at most twice a second.
let importRefresh = null;
function showImportSoon(listId) {
    if (importRefresh) return;
    importRefresh = setTimeout(() => {
        importRefresh = null;
        showImportedSongs(listId);
    }, 500);
}

function newImportList(job, name) {
    job.name = name.trim().substring(0, PLAYLIST_NAME_MAX);
    // Not made the active list: the user can be inside another one.
    job.listId = playlistMgr.createPlaylist(job.name);
    renderPlaylistsGrid(); // the new card is there at once
}

// YouTube: main.js reads the whole playlist first, then the songs are added one by one (a song that is two
// times in it is added two times). main.js sends no title here, so the playlist is always called 'YT Music'.
async function importYouTubePlaylist(job) {
    job.label = 'Fetching YouTube playlist...';
    setImportProgress(job, 10);
    updateImport(job);

    const result = await ipcRenderer.invoke('import-youtube-tracks', job.url, job.id);
    const tracks = (result && result.tracks && Array.isArray(result.tracks)) ? result.tracks : [];

    if (!await importTurn(job)) return;
    if (!result.success || tracks.length === 0) {
        endImport(job, 'Failed to load playlist.', result.error || 'No tracks found.', true);
        return;
    }

    newImportList(job, result.title || 'YT Music');

    // Small wait after every song, so you can see the list filling. Short lists use 45 ms per song,
    // long lists wait less, so the whole animation takes only about 4 seconds (min 8 ms per song).
    const stepDelay = Math.max(8, Math.min(45, Math.round(4000 / tracks.length)));

    // The list was deleted during the import = stop.
    for (let i = 0; i < tracks.length && playlistMgr.getPlaylist(job.listId); i++) {
        const track = tracks[i];
        setImportProgress(job, ((i + 1) / tracks.length) * 100);
        job.label = 'Imported tracks: ' + (i + 1) + '/' + tracks.length;

        // addTo, not add: the user can open another list during the import.
        playlistMgr.addTo(job.listId, {
            title: track.title,
            url: track.url,
            thumbnail: track.thumbnail || 'assets/icon.png',
            type: 'youtube'
        }, false, true);
        // Save every 25 songs (not after every song), so a crash in a long import loses only a few songs.
        if (i % 25 === 24) playlistMgr.save();

        job.added++;
        importLogAdd(job, track.title, 'ok');

        job.stats = (tracks.length - i - 1) + ' remaining';
        updateImport(job);
        showImportSoon(job.listId);
        await new Promise(r => setTimeout(r, stepDelay));
        if (!await importTurn(job)) return;
    }

    endImport(job, 'Import completed!', '', true);
}

// How long it still takes, from the measured speed of the searches that are done. The first ones say too little.
function importTimeLeft(spent, done, total) {
    if (done >= total) return '';
    if (done < 10) return 'measuring time...';
    const seconds = Math.round(spent / 1000 / done * (total - done));
    return seconds < 60 ? seconds + ' sec left' : 'about ' + Math.ceil(seconds / 60) + ' min left'; // long waits stay calm
}

// Spotify: first the song names, then main.js looks for the best YouTube video of EACH song, so it is
// slow. The playlist gets the Spotify name.
async function importSpotifyPlaylist(job) {
    job.label = 'Fetching Spotify playlist...';
    setImportProgress(job, 5);
    updateImport(job);

    const result = await ipcRenderer.invoke('import-spotify-tracks', job.url);
    const spotifyTracks = (result && result.tracks && Array.isArray(result.tracks)) ? result.tracks : (Array.isArray(result) ? result : []);

    // Stopped while the list was loading: do not make an empty playlist.
    if (!await importTurn(job)) return;
    if (!result.success || spotifyTracks.length === 0) {
        endImport(job, 'Failed to load playlist.', result.error || 'No tracks found. Make sure the playlist is public.', true);
        return;
    }

    newImportList(job, result.title || 'Spotify');
    // Spotify changed something: say it, or a long list would end at 100 without a word.
    if (result.onlyFirst) showCustomAlert('Only the first 100 songs\ncould be read.', 'Notice');
    // The picture of the Spotify playlist becomes the card cover (if the page has one).
    if (result.cover) playlistMgr.setCoverFromUrl(job.listId, result.cover);

    let done = 0; // finished searches, also the ones that wait for their turn in the list
    let shown = 0; // songs that are in the log
    let spent = 0; // milliseconds this job ran (pauses do not count)
    let since = Date.now();
    const showStats = () => {
        const now = Date.now();
        if (job.state === 'running') spent += now - since;
        since = now;
        const time = importTimeLeft(spent, done, spotifyTracks.length);
        job.stats = (spotifyTracks.length - shown) + ' remaining' + (time && ' \u00B7 ' + time);
        updateImport(job);
    };
    // The time is counted again every second, also while a slow song holds the list.
    const clock = setInterval(() => {
        if (job.stopped || job.state === 'done') clearInterval(clock);
        else showStats();
    }, 1000);

    // Matching one song = one or two YouTube searches (about 1-2 seconds). SPOTIFY_PARALLEL searches run at the
    // same time, and as soon as ONE is ready the next song starts, so a slow song does not hold the others.
    // The songs are still added in the Spotify order: we wait for song i while later songs search.
    // (Do not make this number much bigger: YouTube can block too many searches at once.)
    const SPOTIFY_PARALLEL = 6;
    const pending = [];
    let next = 0; // the first song that is not started yet

    // Songs after the first 100 come without a name. It is read some songs ahead, so the search does not wait.
    const reads = [];
    const readName = (k) => {
        const song = spotifyTracks[k];
        if (song && !song.title && !reads[k]) {
            reads[k] = ipcRenderer.invoke('import-read-spotify', song.spotifyId)
                .then(found => { if (found) spotifyTracks[k] = found; })
                .catch(() => { });
        }
        return reads[k];
    };
    const startNext = () => {
        // 'done' with songs left = the list was deleted, search no more.
        if (job.stopped || job.state === 'done' || next >= spotifyTracks.length) return;
        const j = next++;
        readName(j + SPOTIFY_PARALLEL);
        pending[j] = Promise.resolve(readName(j))
            .then(() => importTurn(job)) // paused = no new search is started
            .then(go => go && spotifyTracks[j].title ? ipcRenderer.invoke('import-match-spotify', spotifyTracks[j]) : { success: false })
            .catch(() => ({ success: false }))
            .finally(() => { done++; startNext(); });
    };
    for (let k = 0; k < SPOTIFY_PARALLEL; k++) startNext();

    for (let i = 0; i < spotifyTracks.length && playlistMgr.getPlaylist(job.listId); i++) {
        setImportProgress(job, 10 + ((i + 1) / spotifyTracks.length) * 90);
        job.label = 'Matched tracks: ' + (i + 1) + '/' + spotifyTracks.length;
        updateImport(job);

        const matchResult = await pending[i];
        if (!await importTurn(job)) return;
        pending[i] = null; // the answer is used, do not keep it in memory
        const st = spotifyTracks[i];
        const displayName = st.title ? st.title + (st.artist ? ' - ' + st.artist : '') : 'Song ' + (i + 1);

        if (matchResult.success && matchResult.track) {
            playlistMgr.addTo(job.listId, {
                title: matchResult.track.title,
                url: matchResult.track.url,
                thumbnail: matchResult.track.thumbnail || 'assets/icon.png',
                type: 'youtube'
            }, false, true);
            if (i % 25 === 24) playlistMgr.save();
            job.added++;
            importLogAdd(job, displayName, 'ok');
        } else {
            job.failed++;
            importLogAdd(job, displayName, 'fail', !!st.title);
        }

        shown = i + 1;
        showStats();
        showImportSoon(job.listId);
    }

    clearInterval(clock);
    endImport(job, 'Import completed!', '', true);
}
