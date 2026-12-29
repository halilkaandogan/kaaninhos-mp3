// radio.js = the RADIO panel and the mute button next to the volume slider. Loaded after renderer.js.
// Stations = src/radio-stations.json + the ones the user adds. A station is a track of type 'radio'.
// MP3 / AAC streams play directly, HLS (.m3u8) with hls.js (audioManager.js, _setSource).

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
        row.innerHTML = '<span class="radio-dot' + (playing ? ' on' : '') + '"></span>' +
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

// .pls and .m3u are not sound: they are small text files with the address of the stream inside.
// done(address) gets the first address of the file, or null.
function readStationFile(url, done, redirects = 0) {
    const lib = require(url.startsWith('https:') ? 'https' : 'http');
    let finished = false;
    const finish = (address) => {
        if (finished) return;
        finished = true;
        clearTimeout(limit);
        request.destroy();
        done(address);
    };
    const request = lib.get(url, (res) => {
        const next = res.headers.location;
        if (res.statusCode >= 300 && res.statusCode < 400 && next && redirects < 5) {
            finished = true;
            clearTimeout(limit);
            request.destroy();
            readStationFile(new URL(next, url).href, done, redirects + 1);
            return;
        }
        let body = '';
        res.on('data', (chunk) => {
            body += chunk;
            if (body.length > 20000) finish(null); // too big for such a list
        });
        res.on('end', () => {
            // .pls: "File1=http://...", .m3u: the address alone. A list with #EXT-X is HLS, its lines are only pieces.
            const address = body.split(/\r?\n/).map(line => line.trim().replace(/^File\d+=/i, ''))
                .find(line => /^https?:\/\/\S+$/i.test(line));
            finish(res.statusCode === 200 && !body.includes('#EXT-X-') && address ? address : null);
        });
    });
    const limit = setTimeout(() => finish(null), 8000);
    request.on('error', () => finish(null));
}

// ---- Add a station by hand, or save the changes of one ----
async function addStation() {
    if (radioAddBtn.disabled) return; // a .pls / .m3u file is being read
    const typed = radioUrlInput.value.trim();
    let url = typed;
    let name = radioNameInput.value.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
        showCustomAlert('The address must start with\nhttp:// or https://', 'Radio');
        return;
    }
    if (!name) {
        try { name = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { name = 'Radio'; }
    }
    if (/\.(m3u|pls)(\?|$)/i.test(url)) {
        const label = radioAddBtn.textContent;
        radioAddBtn.disabled = true;
        radioAddBtn.textContent = 'READING...';
        url = await new Promise((resolve) => {
            try { readStationFile(typed, resolve); } catch (e) { resolve(null); }
        });
        radioAddBtn.disabled = false;
        radioAddBtn.textContent = label;
        if (radioUrlInput.value.trim() !== typed) return; // the form was closed or changed meanwhile
        if (!url) {
            showCustomAlert('This file has no\nstream address.', 'Radio');
            return;
        }
    }
    name = name.substring(0, 20);
    const list = loadStations();
    if (list.some(s => s.url === url && s.url !== editingUrl)) {
        showCustomAlert('This station is already\nin your list.', 'Radio');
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
        setPlayIcon(false);
        updatePipPlayIcon(false);
        // No internet is a different problem from a wrong address, so the message says which one.
        ipcRenderer.invoke('is-online').then(online => showCustomAlert(
            online ? 'This station does not play.\nCheck the address.' : 'The station cannot play.',
            online ? 'Radio' : 'No internet!'
        )).catch(() => showCustomAlert('This station does not play.\nCheck your internet.', 'Radio'));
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

// ---- Name of the song on the station ----
// Many stations put it inside the stream (ICY metadata), but the <audio> element does not give it to us.
// So a second short request reads the stream up to the first name and closes (about 20 KB every time).
const SONG_CHECK_MS = 15000;
let songUrl = '';      // the station that is being asked ('' = none)
let songTimer = null;
let songRequest = null;

// done(name): '' = no song name at the moment, null = this station never sends names, undefined = it did not answer.
function readStreamSong(url, done, redirects = 0) {
    const lib = require(url.startsWith('https:') ? 'https' : 'http');
    const finish = (name) => {
        if (songRequest !== request) return; // already finished or stopped
        clearTimeout(limit);
        songRequest = null;
        request.destroy();
        done(name);
    };
    const request = songRequest = lib.get(url, { headers: { 'Icy-MetaData': '1' } }, (res) => {
        if (songRequest !== request) return;
        const next = res.headers.location;
        if (res.statusCode >= 300 && res.statusCode < 400 && next && redirects < 5) {
            clearTimeout(limit);
            request.destroy();
            readStreamSong(new URL(next, url).href, done, redirects + 1);
            return;
        }
        const gap = Number(res.headers['icy-metaint']); // bytes of sound between two names
        if (res.statusCode !== 200) return finish(undefined);
        if (!gap || gap > 262144) return finish(null);
        let data = Buffer.alloc(0);
        let empty = 0;
        res.on('data', (chunk) => {
            data = Buffer.concat([data, chunk]);
            while (data.length > gap) {
                const end = gap + 1 + data[gap] * 16; // one byte says how long the name part is
                if (data.length < end) return;
                if (data[gap]) return finish(parseStreamSong(data.slice(gap + 1, end)));
                if (++empty === 3) return finish('');
                data = data.slice(end);
            }
        });
        res.on('end', () => finish(undefined));
    });
    const limit = setTimeout(() => finish(undefined), 10000);
    request.on('error', () => finish(undefined));
}

function parseStreamSong(bytes) {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) { text = new TextDecoder('windows-1254').decode(bytes); } // older servers, also Turkish letters
    const match = text.match(/StreamTitle='([\s\S]*?)';/);
    const name = match ? match[1].trim() : '';
    return /[\p{L}\p{N}]/u.test(name) ? name.slice(0, 120) : ''; // only "-" or similar = no name
}

function showRadioSong(name) {
    radioSong = name;
    songArtist.textContent = name;
    el.pipSongArtist.innerText = name || 'Live Radio';
    sendPlayerState(); // Discord
}

function checkStreamSong() {
    const url = songUrl;
    // HLS (.m3u8) has no such names.
    if (/\.m3u8/i.test(url)) return;
    readStreamSong(url, (name) => {
        if (url !== songUrl || !isRadio() || currentTrackData.url !== url || name === null) return;
        if (name !== undefined) showRadioSong(name);
        songTimer = setTimeout(checkStreamSong, SONG_CHECK_MS);
    });
}

function stopSongCheck() {
    songUrl = '';
    clearTimeout(songTimer);
    if (songRequest) songRequest.destroy();
    songRequest = null;
}

// Only while a station plays: no requests when it is paused.
player.on('playing', () => {
    // only web addresses: another one would throw here, and the listeners after this one would not run
    if (!isRadio() || !/^https?:/i.test(currentTrackData.url)) return stopSongCheck();
    if (currentTrackData.url === songUrl) return showRadioSong(radioSong); // after buffering: show it again
    stopSongCheck();
    songUrl = currentTrackData.url;
    showRadioSong('');
    checkStreamSong();
});
['pause', 'emptied', 'error'].forEach(name => player.on(name, stopSongCheck));

// The radio animations move only while the sound plays (controls.css).
['playing', 'pause', 'emptied', 'error'].forEach(name => player.on(name, () => document.body.classList.toggle('radio-playing', name === 'playing')));

// ---- Live spectrum ----
// While a station plays, moving bars follow the real sound (the analyser of the player).
// It draws about 10 times a second (more costs CPU and looks nervous), only when the window can be seen.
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
    if (document.hidden || document.body.classList.contains('pip-mode')) {
        setTimeout(spectrumLoop, 500); // nothing to see now: only look again later
        return;
    }
    drawSpectrum();
    setTimeout(spectrumLoop, 100);
}

player.on('playing', () => {
    if (!radioModeOn || spectrumRunning) return;
    spectrumRunning = true;
    spectrumLoop();
});

// ---- Mute button left of the volume slider, a second click gives the old volume back ----
const SPEAKER_LOW = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.5 12A4.5 4.5 0 0016 7.97v8.05A4.5 4.5 0 0018.5 12zM5 9v6h4l5 5V4L9 9H5z"/></svg>';
const SPEAKER_MUTED = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12A4.5 4.5 0 0014 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zM19 12c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>';

const radioMuteBtn = document.createElement('button');
radioMuteBtn.id = 'radio-mute-btn';
radioMuteBtn.title = 'Mute';
const volumeWrapper = el.vol.parentElement;
volumeWrapper.parentElement.insertBefore(radioMuteBtn, volumeWrapper);

// Called by setVolumePercent (renderer.js), so the icon follows every volume control.
function syncRadioMuteIcon() {
    const muted = parseFloat(el.vol.value) === 0;
    radioMuteBtn.innerHTML = muted ? SPEAKER_MUTED : SPEAKER_LOW;
    radioMuteBtn.classList.toggle('muted', muted);
    radioMuteBtn.title = muted ? 'Unmute' : 'Mute';
}
radioMuteBtn.onclick = toggleMute;
syncRadioMuteIcon();
