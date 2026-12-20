// ===================================================================
// radio.js = the RADIO panel (the green RADIO button at the top left).
// This is a normal script (not a module), loaded after renderer.js, so it can use
// the names from renderer.js: el, player, playTrack, currentTrackData, isRadio, showCustomAlert, updatePipPlayIcon, path.
// Stations = src/radio-stations.json (copied one time) + the stations the user adds or changes (saved in localStorage 'radioStationsV19').
// A station is played as a track with type 'radio' (see playTrack and setRadioMode in renderer.js).
// MP3 / AAC streams play directly. HLS (.m3u8) streams are played with hls.js (see _setSource in audioManager.js).
// ===================================================================

const radioFs = require('fs');
const RADIO_KEY = 'radioStationsV19';
const radioPanel = document.getElementById('radio-panel');
const radioList = document.getElementById('radio-list');
const radioNameInput = document.getElementById('radio-name-input');
const radioUrlInput = document.getElementById('radio-url-input');

let presetStations = [];
try {
    presetStations = JSON.parse(radioFs.readFileSync(path.join(__dirname, 'src', 'radio-stations.json'), 'utf8'));
} catch (e) { }

// The list is saved as one list, so the user can rename or delete every station (also the first ones).
// The stations of radio-stations.json are copied into it, each one only one time: RADIO_SEEDED = the addresses that were copied already.
// So a station the user deletes stays deleted, and a new station of the file shows up at the next start.
const RADIO_SEEDED = 'radioStationsV19Seeded';
function loadStations() {
    let list = [];
    let seeded = [];
    try {
        const saved = JSON.parse(localStorage.getItem(RADIO_KEY));
        if (Array.isArray(saved)) list = saved.filter(s => s && typeof s.name === 'string' && typeof s.url === 'string');
        seeded = JSON.parse(localStorage.getItem(RADIO_SEEDED)) || [];
    } catch (e) { }
    const fresh = presetStations.filter(p => !seeded.includes(p.url));
    if (fresh.length) {
        const added = fresh.filter(p => !list.some(s => s.url === p.url));
        list = seeded.length ? list.concat(added) : added.concat(list);
        saveStations(list);
        localStorage.setItem(RADIO_SEEDED, JSON.stringify(seeded.concat(fresh.map(p => p.url))));
    }
    return list;
}

function saveStations(list) {
    localStorage.setItem(RADIO_KEY, JSON.stringify(list));
}

// editingUrl = the station that is being changed in the form below (null = the form adds a new one).
// The form is hidden until + ADD STATION or a pencil opens it.
let editingUrl = null;
const radioAddBtn = document.getElementById('radio-add-btn');
const radioForm = document.getElementById('radio-form');
const radioNewBtn = document.getElementById('radio-new-btn');

function setEditing(station, open = !!station) {
    editingUrl = station ? station.url : null;
    radioNameInput.value = station ? station.name : '';
    radioUrlInput.value = station ? station.url : '';
    radioAddBtn.textContent = station ? 'SAVE STATION' : 'ADD STATION';
    radioForm.classList.toggle('hidden', !open);
    radioNewBtn.classList.toggle('hidden', open);
    if (open) radioNameInput.focus();
}

// One row for every station, the same look as a song in a playlist: click = play, the pencil and the x show under the mouse.
// The station that plays has 3 moving bars, the others a small dot.
function renderRadioList() {
    radioList.innerHTML = '';
    const playingUrl = isRadio() ? currentTrackData.url : '';
    const stations = loadStations();
    document.getElementById('radio-count').textContent = stations.length + (stations.length === 1 ? ' STATION' : ' STATIONS');
    if (!stations.length) radioList.innerHTML = '<p class="radio-empty">NO STATIONS<br><br>ADD ONE BELOW</p>';
    stations.forEach((station, index) => {
        const playing = station.url === playingUrl;
        const row = document.createElement('div');
        row.className = 'fav-item radio-item';
        row.draggable = true;
        row.innerHTML = (playing ? '<span class="radio-bars"><i></i><i></i><i></i></span>' : '<span class="radio-dot"></span>') +
            '<div class="row-title' + (playing ? ' current' : '') + '">' + escapeHtml(station.name) + '</div>' +
            '<div class="row-buttons">' +
            '<button class="row-btn edit-track-btn" title="Edit">✏️</button>' +
            '<button class="row-btn delete-btn" title="Remove">❌</button></div>';
        row.onclick = (e) => {
            if (e.target.closest('.row-btn')) return;
            playStation(station);
        };

        // Drag a row onto another one = change the order (the same way as the songs of a playlist).
        row.ondragstart = (e) => {
            e.dataTransfer.setData('text/plain', 'radio_' + index);
            row.style.opacity = '0.5';
        };
        row.ondragend = () => { row.style.opacity = '1'; };
        row.ondragover = (e) => { e.preventDefault(); row.classList.add('drag-over'); };
        row.ondragleave = () => row.classList.remove('drag-over');
        row.ondrop = (e) => {
            e.preventDefault();
            row.classList.remove('drag-over');
            const data = e.dataTransfer.getData('text/plain');
            if (!data.startsWith('radio_')) return;
            const from = parseInt(data.replace('radio_', ''));
            if (from === index) return;
            const list = loadStations();
            list.splice(index, 0, list.splice(from, 1)[0]);
            saveStations(list);
            renderRadioList();
        };
        row.querySelector('.edit-track-btn').onclick = () => setEditing(station);
        // There is no undo, so ask first (the same popup as for a playlist).
        row.querySelector('.delete-btn').onclick = () => showConfirm("Delete '" + station.name + "'?", (confirmed) => {
            if (!confirmed) return;
            saveStations(loadStations().filter(s => s.url !== station.url));
            if (editingUrl === station.url) setEditing(null);
            renderRadioList();
        });
        radioList.appendChild(row);
    });
}

function playStation(station) {
    radioRetries = 0;
    playTrack({ title: station.name, url: station.url, thumbnail: 'assets/icon.png', type: 'radio' });
    radioPanel.classList.add('hidden');
}

// PREVIOUS / NEXT in radio mode (also the Mini Player, Alt + Left / Right and the taskbar buttons): the next station of the list, round and round.
// If the station that plays was deleted from the list, NEXT gives the first one and PREVIOUS the last one.
function radioStep(direction) {
    const stations = loadStations();
    if (!stations.length || !isRadio()) return;
    const index = stations.findIndex(s => s.url === currentTrackData.url);
    const target = index === -1 ? (direction > 0 ? 0 : stations.length - 1) : (index + direction + stations.length) % stations.length;
    radioRetries = 0;
    const station = stations[target];
    playTrack({ title: station.name, url: station.url, thumbnail: 'assets/icon.png', type: 'radio' });
    if (!radioPanel.classList.contains('hidden')) renderRadioList(); // the open list marks the new station
}

// ---- Add a station by hand, or save the changes of one ----
function addStation() {
    const url = radioUrlInput.value.trim();
    let name = radioNameInput.value.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
        showCustomAlert('The address must start with http:// or https://', 'Radio');
        return;
    }
    if (/\.(m3u|pls)(\?|$)/i.test(url)) {
        showCustomAlert('Use the stream address (MP3, AAC or .m3u8). Playlist files like .m3u and .pls do not work.', 'Radio');
        return;
    }
    if (!name) {
        try { name = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { name = 'Radio'; }
    }
    name = name.substring(0, 20);
    const list = loadStations();
    if (list.some(s => s.url === url && s.url !== editingUrl)) {
        showCustomAlert('This station is already in the list.', 'Radio');
        return;
    }
    const old = list.find(s => s.url === editingUrl);
    if (old) {
        old.name = name;
        old.url = url;
        // The station plays now: the new name is shown at once.
        if (isRadio() && currentTrackData.url === editingUrl) {
            currentTrackData.title = name;
            el.title.innerText = name.toUpperCase();
            syncPipTrackInfo(currentTrackData);
            sendPlayerState();
        }
    } else {
        list.push({ name, url });
    }
    saveStations(list);
    setEditing(null);
    renderRadioList();
}

radioAddBtn.onclick = addStation;
radioNewBtn.onclick = () => setEditing(null, true);
document.getElementById('radio-cancel-btn').onclick = () => setEditing(null);
radioUrlInput.onkeydown = radioNameInput.onkeydown = (e) => { if (e.key === 'Enter') addStation(); };

// ---- Open / close (it shares the place with the YouTube panel, so only one is open) ----
document.getElementById('radio-toggle-btn').onclick = (e) => {
    e.stopPropagation();
    el.ytPanel.classList.add('hidden');
    setEditing(null); // the form is closed when the panel opens or closes
    if (radioPanel.classList.toggle('hidden') === false) renderRadioList();
};
document.getElementById('radio-close-btn').onclick = (e) => {
    e.stopPropagation();
    radioPanel.classList.add('hidden');
    setEditing(null);
};
el.ytToggle.addEventListener('click', () => radioPanel.classList.add('hidden'));

// ---- Connection lost ----
// A live stream never ends, so 'ended' or 'error' means the connection is gone. Try again 3 times, then say it.
// playRequestId: if the user started another song in the meantime, we stop trying.
let radioRetries = 0;
function reconnectRadio() {
    const track = currentTrackData;
    if (!isRadio()) return;
    if (++radioRetries > 3) {
        radioRetries = 0;
        player.unload();
        el.title.innerText = 'ERROR';
        el.playBtn.innerText = '▶';
        updatePipPlayIcon(false);
        // No internet is a different problem from a wrong address, so the message says which one.
        ipcRenderer.invoke('is-online').then(online => showCustomAlert(
            online ? 'The station does not play. Check the address.' : 'No internet connection. The station cannot play.', 'Radio'
        )).catch(() => showCustomAlert('The station does not play. Check the address and your internet.', 'Radio'));
        return;
    }
    const requestId = playRequestId;
    el.title.innerText = 'LOADING...';
    setTimeout(() => {
        if (requestId !== playRequestId || currentTrackData !== track) return;
        player.play(track.url).catch(() => {});
    }, 1500 * radioRetries);
}

player.on('playing', () => {
    radioRetries = 0;
    if (isRadio()) el.title.innerText = currentTrackData.title.toUpperCase();
});

// The radio animations move only while the sound plays (controls.css).
['playing', 'pause', 'emptied', 'error'].forEach(name => player.on(name, () => document.body.classList.toggle('radio-playing', name === 'playing')));

// ---- Live spectrum ----
// While a station plays and the wave is ON (settings > PROGRESS WAVE, or the SOFT style), the wave picture is replaced by moving bars
// that follow the real sound (the analyser of the player). It draws about 25 times a second, only when the window can be seen.
const spectrumCanvas = document.createElement('canvas');
spectrumCanvas.className = 'radio-spectrum';
document.getElementById('progress-wrap').appendChild(spectrumCanvas);
const spectrumData = new Uint8Array(player.analyser.frequencyBinCount);
let spectrumRunning = false;

function drawSpectrum() {
    const width = spectrumCanvas.clientWidth;
    if (!width) return;
    const scale = window.devicePixelRatio || 1;
    if (spectrumCanvas.width !== Math.round(width * scale)) {
        spectrumCanvas.width = Math.round(width * scale);
        spectrumCanvas.height = Math.round(14 * scale);
    }
    const g = spectrumCanvas.getContext('2d');
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, width, 14);
    g.fillStyle = themeAccent;
    player.analyser.getByteFrequencyData(spectrumData);
    const count = Math.floor(width / 5);
    const usable = spectrumData.length * 0.3; // up to about 6 kHz: above it music has little sound
    for (let i = 0; i < count; i++) {
        const value = spectrumData[Math.floor(Math.pow(i / count, 1.3) * usable)] / 255; // low sounds get more bars
        const height = Math.max(2, Math.round(2 + value * 12));
        g.fillRect(i * 5 + 1, (14 - height) / 2, 3, height);
    }
}

function spectrumLoop() {
    if (!radioModeOn || !player.isPlaying) { spectrumRunning = false; return; }
    if (document.hidden || document.body.classList.contains('pip-mode') || !waveOn()) {
        setTimeout(spectrumLoop, 500); // nothing to see now: only look again later
        return;
    }
    drawSpectrum();
    setTimeout(spectrumLoop, 40);
}

player.on('playing', () => {
    if (!radioModeOn || spectrumRunning) return;
    spectrumRunning = true;
    spectrumLoop();
});

// ---- Volume row: speaker icons and mute ----
// The box on the left mutes (a second click gives the old volume back), the one on the right sets the volume to 100%. The slider is the
// normal volume slider; the boxes are only shown in radio mode (CSS: body.radio-mode), in the place of LOOP and SHUFFLE.
const SPEAKER_LOW = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.5 12A4.5 4.5 0 0016 7.97v8.05A4.5 4.5 0 0018.5 12zM5 9v6h4l5 5V4L9 9H5z"/></svg>';
const SPEAKER_LOUD = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0014 7.97v8.05A4.5 4.5 0 0016.5 12zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
const SPEAKER_MUTED = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12A4.5 4.5 0 0014 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zM19 12c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>';

const radioMuteBtn = document.createElement('button');
radioMuteBtn.id = 'radio-mute-btn';
radioMuteBtn.title = 'Mute';
const radioLoudBtn = document.createElement('button');
radioLoudBtn.id = 'radio-loud-btn';
radioLoudBtn.title = 'Volume up';
radioLoudBtn.innerHTML = SPEAKER_LOUD;
const volumeWrapper = el.vol.parentElement;
volumeWrapper.parentElement.insertBefore(radioMuteBtn, volumeWrapper);
volumeWrapper.parentElement.insertBefore(radioLoudBtn, volumeWrapper.nextSibling);

let radioPrevVolume = 50;
// Also called by changeVolume (renderer.js), so the icon follows the Alt +/- keys too.
function syncRadioMuteIcon() {
    const muted = parseFloat(el.vol.value) === 0;
    radioMuteBtn.innerHTML = muted ? SPEAKER_MUTED : SPEAKER_LOW;
    radioMuteBtn.classList.toggle('muted', muted);
    radioMuteBtn.title = muted ? 'Unmute' : 'Mute';
}
radioMuteBtn.onclick = () => {
    const volume = parseFloat(el.vol.value);
    if (volume > 0) {
        radioPrevVolume = volume;
        changeVolume(-volume);
    } else {
        changeVolume(radioPrevVolume || 50);
    }
    syncRadioMuteIcon();
};
radioLoudBtn.onclick = () => { changeVolume(100); syncRadioMuteIcon(); };
el.vol.addEventListener('input', syncRadioMuteIcon);
syncRadioMuteIcon();
