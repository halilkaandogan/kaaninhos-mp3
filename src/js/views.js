// views.js = the two looks of the main player (settings > VISUAL > PLAYER STYLE).
//   BASIC: a record that turns while the music plays.
//   MP3: a small music player with a menu in its display and a round wheel (src/css/mp3.css).
// Both use the same buttons and the MP3 menu mostly clicks them, so a feature is written only once.
// Only the lists of the MP3 view are drawn here. This is the last script file.

const viewRoot = document.documentElement;
const currentView = () => viewRoot.getAttribute('data-view') || 'record';
const isMp3 = () => currentView() === 'mp3';

// ---- Playing or not (the record turns and the arm moves only while the sound plays) ----
['playing', 'pause', 'emptied', 'error'].forEach(name => player.on(name, () => document.body.classList.toggle('is-playing', name === 'playing')));

// ---- The record: hold and turn = scratch ----
// Like a real record: one turn is 1.8 seconds of the song, and after you let go the song goes on from there.
// A live station cannot be moved, it only makes the sound.
const SECONDS_PER_TURN = 1.8;
const record = document.getElementById('record');
const recordLabel = document.getElementById('screen-cover');
const platter = document.getElementById('platter'); // the turning part of the record
const recordTip = record.title;
let hand = null; // set while the mouse button is down on the record

// Where the hand is from the middle of the record.
const handFrom = (e) => ({ x: e.clientX - hand.middleX, y: e.clientY - hand.middleY });
const handAngle = (e) => { const p = handFrom(e); return Math.atan2(p.y, p.x) * 180 / Math.PI; };

function startScratch() {
    hand.moved = true;
    const matrix = new DOMMatrix(getComputedStyle(platter).transform);
    hand.picture = Math.atan2(matrix.b, matrix.a) * 180 / Math.PI; // where the turning picture is now
    platter.style.animation = 'none';
    hand.time = player.currentTime || 0;
    isDragging = true; // the time bar shows the hand, not the song (renderer.js)
    player.scratchGrab();
    document.body.classList.add('scratching');
}

function moveScratch() {
    const seconds = hand.turned / 360 * SECONDS_PER_TURN;
    player.scratchMove(seconds);
    platter.style.transform = 'rotate(' + (hand.picture + hand.turned) + 'deg)';
    const length = player.duration;
    if (isRadio() || !length) return;
    const time = Math.min(length, Math.max(0, hand.time + seconds));
    el.progressBar.value = time / length * 100;
    paintFill(el.progressBar);
    el.currTime.textContent = formatTime(time);
    shownCurrTime = '';
}

function endScratch() {
    const length = player.duration;
    if (!isRadio() && length) {
        const time = hand.time + hand.turned / 360 * SECONDS_PER_TURN;
        player.currentTime = Math.min(length - 0.5, Math.max(0, time));
    }
    player.scratchRelease();
    isDragging = false;
    document.body.classList.remove('scratching');
    // The picture goes on turning from the place where it was left.
    const angle = ((hand.picture + hand.turned) % 360 + 360) % 360;
    const spins = !viewRoot.hasAttribute('data-spin') && !isRadio();
    platter.style.animation = '';
    platter.style.transform = spins ? '' : 'rotate(' + angle + 'deg)';
    platter.style.animationDelay = spins ? (-angle / 360 * 6) + 's' : '';
}

function takeRecord(e) {
    if (e.button !== 0) return;
    const box = record.getBoundingClientRect();
    hand = { middleX: box.x + box.width / 2, middleY: box.y + box.height / 2, x: e.clientX, y: e.clientY, turned: 0, moved: false };
    hand.last = handAngle(e);
    record.setPointerCapture(e.pointerId);
}
// A square cover is not a record: the MP3 view, and RECORD SPIN = OFF.
const canScratch = () => !isMp3() && !viewRoot.hasAttribute('data-spin');
function fitRecord() {
    player.setScratch(canScratch());
}

// No tooltip where nothing can be turned (also while a station plays).
record.addEventListener('pointerenter', () => { record.title = canScratch() && !isRadio() && !atHome() ? recordTip : ''; });

function turnRecord(e) {
    if (!hand || !canScratch() || isRadio() || atHome()) return;
    const angle = handAngle(e);
    const step = ((angle - hand.last + 540) % 360) - 180;
    hand.last = angle;
    const from = handFrom(e);
    if (Math.hypot(from.x, from.y) < 12) return; // too near the middle to tell the direction
    hand.turned += step;
    if (!hand.moved) {
        if (Math.hypot(e.clientX - hand.x, e.clientY - hand.y) < 5) return; // still a click
        startScratch();
    }
    moveScratch();
}
function letGo(e) {
    if (!hand) return;
    if (hand.moved) endScratch();
    hand = null;
}
record.addEventListener('pointerdown', takeRecord);
record.addEventListener('pointermove', turnRecord);
record.addEventListener('pointerup', letGo);
record.addEventListener('pointercancel', letGo);

// A click on the arm stops the music, like lifting the needle. A second click goes on.
document.querySelector('.tonearm i').addEventListener('click', () => el.playBtn.click());

// ---- A new song: its cover comes up like it is pulled out of a crate ----
// translate / scale and not transform: the square covers keep their transform fixed (CSS).
// It starts when the new picture is ready, not when the sound starts: else the cover is seen, goes and comes again.
let shownSong = '';
const coverImg = document.getElementById('screen-cover-img');

function arrive() {
    shownSong = currentTrackData.url;
    (canScratch() ? record : recordLabel).animate([{ translate: '0 70px', scale: 0.85, opacity: 0 }, { translate: '0 0', scale: 1, opacity: 1 }],
        { duration: 450, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
    // Album cover (RECORD SPIN = OFF): after the cover, the record slides out from behind it.
    if (!canScratch() && !isMp3()) {
        record.animate([{ translate: '-72px 0', opacity: 0 }, { translate: '-72px 0', opacity: 1, offset: 0.5 }, { translate: '0 0', opacity: 1 }],
            { duration: 850, easing: 'ease-in-out', pseudoElement: '::before' });
    }
}

// At home = just opened, or the song was cleared with ×: our K and no cover yet (CSS: body.at-home, a record or the
// square logo, as RECORD SPIN says). It ends when the first sound comes, then the cover comes up.
const atHome = () => document.body.classList.contains('at-home');
document.body.classList.add('at-home');
new MutationObserver(() => {
    if (el.title.parentElement.classList.contains('has-song')) return;
    document.body.classList.add('at-home');
    shownSong = '';
}).observe(el.title.parentElement, { attributes: true, attributeFilter: ['class'] });
player.on('playing', () => {
    if (!atHome()) return;
    document.body.classList.remove('at-home');
    if (currentTrackData && !isRadio()) arrive();
});

coverImg.addEventListener('load', () => {
    // YouTube sends a small grey picture when the big one does not exist, the right one comes after it (miniPlayer.js).
    const grey = coverImg.naturalWidth === 120 && coverImg.naturalHeight === 90;
    coverImg.style.opacity = grey ? '0' : '';
    if (grey || atHome() || !currentTrackData || isRadio() || currentTrackData.url === shownSong) return;
    arrive();
});

// ---- MP3: what the display shows ----
const mp3Menu = document.getElementById('mp3-menu');
const mp3VolumeBox = document.getElementById('mp3-volume');
const mp3Title = document.getElementById('mp3-status-title');
const mp3Wheel = document.querySelector('.controls-area');

// [name, id of the button it clicks]. 'effects', 'lists' and 'stations' open a list in the display instead.
// 'Now Playing' only closes the menu.
const MP3_MENU = [
    ['Now Playing'], ['Playlists', 'lists'], ['YouTube', 'yt-toggle-btn'], ['Radio', 'stations'],
    ['Effects', 'effects'], ['Add to Playlist', 'fav-btn'], ['Open File', 'local-file-btn'],
    ['Settings', 'settings-toggle-btn']
];
const MP3_EFFECTS = [
    ['Slowed', 'slow-btn'], ['Speed Up', 'speed-btn'], ['Reverb', 'reverb-btn'], ['Bass', 'bass-btn'], ['8D', '8d-btn'], ['Muffled', 'muffle-btn'],
    ['Vinyl', 'vinyl-fx-btn'], ['Radio', 'radio-fx-btn'], ['Club', 'club-fx-btn'],
    ['Shuffle', 'shuffle-btn'], ['Loop', 'loop-btn']
];
// The same rules as the buttons of the BASIC view in radio mode (controls.css).
const NOT_FOR_RADIO = ['fav-btn', 'local-file-btn', 'shuffle-btn', 'loop-btn']; // SLOWED and SPEED UP are shown locked

let mp3Screen = null; // null = the song, or a list: 'menu', 'effects', 'lists', 'songs', 'queue', 'stations', 'add'
let mp3ListId = null; // the playlist shown on 'songs'
let mp3Cursor = 0;
let mp3VolumeTimer = null;
let mp3Stack = []; // where M goes back to, the last one first: { screen, cursor, listId, box }
let mp3AddTrack = null; // the song of the 'add' list
const mp3Back = document.getElementById('mp3-back');
const BOX_BUTTONS = { 'yt-panel': 'yt-toggle-btn', 'radio-panel': 'radio-toggle-btn', 'playlist-sidebar': 'list-toggle-btn' };

const isMp3List = () => mp3Screen !== null;
const mp3VolumeOpen = () => !mp3VolumeBox.classList.contains('hidden');
const songCount = list => list.length + (list.length === 1 ? ' song' : ' songs');

// A song name is usually "Name - Artist": two lines, like on a small player.
function songEntry(track, list, play) {
    const at = track.title.indexOf(' - ');
    const playing = isPlayingTrack(track, list);
    return {
        name: at === -1 ? track.title : track.title.slice(0, at),
        sub: at === -1 ? '' : track.title.slice(at + 3),
        mark: playing ? '♪' : '',
        pick: () => { openMp3Screen(null); play(); } // M comes back to this list
    };
}

// Go one level deeper: the place is remembered, so M comes back to the same row.
function rememberMp3(box = openMp3Box()) {
    mp3Stack.push({ screen: mp3Screen, cursor: mp3Cursor, listId: mp3ListId, box: box ? box.id : null });
    if (mp3Stack.length > 20) mp3Stack.shift();
}

function openMp3Screen(screen) {
    rememberMp3();
    showMp3Screen(screen);
}

// A box of the BASIC view (YouTube, import / edit) inside the display.
function openMp3Panel(buttonId) {
    rememberMp3();
    closeMp3Boxes();
    showMp3Screen(null);
    document.getElementById(buttonId).click();
}

// M and the ‹ button: one step back. On the song with nothing behind it, M opens the menu.
function goMp3Back() {
    hideMp3Volume();
    const box = openMp3Box();
    // From the songs of a playlist back to the cards of the import / edit box.
    if (box && isPlaylistOpen && el.playlistDetailView.offsetParent) {
        document.getElementById('back-to-grid-btn').click();
        return;
    }
    const last = mp3Stack.pop();
    if (!last && !box && !mp3Screen) {
        openMp3Screen('menu');
        return;
    }
    closeMp3Boxes();
    mp3ListId = last ? last.listId : mp3ListId;
    showMp3Screen(last ? last.screen : null);
    if (!last) return;
    if (last.box) document.getElementById(BOX_BUTTONS[last.box]).click();
    else if (isMp3List()) setMp3Cursor(Math.min(last.cursor, mp3Menu.children.length - 1));
}

// 'Add to Playlist' inside the display, in place of the popup (playlistsUI.js calls it).
function openMp3Add(track) {
    mp3AddTrack = track;
    rememberMp3();
    closeMp3Boxes();
    showMp3Screen('add');
}

function addFromMp3(playlistId, again = false) {
    playlistMgr.addTo(playlistId, { ...mp3AddTrack }, true, again); // a copy: a rename in one list does not rename it in the others
    checkFavStatus();
    drawMp3Menu(); // the ✓ shows that it is there
}

// The rows of the list that is open: name, second line, mark on the right and what a click does.
function mp3Entries() {
    if (mp3Screen === 'lists') {
        const rows = playlistMgr.getAllPlaylists().map(p => ({
            name: p.name, sub: songCount(p.tracks), mark: '›', pick: () => { rememberMp3(); mp3ListId = p.id; showMp3Screen('songs'); }
        }));
        if (queue.length) rows.unshift({ name: 'Up Next', sub: songCount(queue), mark: '›', pick: () => openMp3Screen('queue') });
        rows.push({ name: 'Import / Edit', mark: '›', pick: () => openMp3Panel('list-toggle-btn') });
        return rows;
    }
    if (mp3Screen === 'add') {
        const rows = playlistMgr.getAllPlaylists().map(p => {
            const there = p.tracks.some(t => t.url === mp3AddTrack.url);
            return {
                name: p.name, sub: songCount(p.tracks), mark: there ? '✓' : '+',
                pick: () => askForList(p.name, there, () => addFromMp3(p.id, there))
            };
        });
        rows.push({
            name: 'New Playlist', mark: '+',
            pick: () => askToAdd('Add to a new playlist?', () => addFromMp3(playlistMgr.createPlaylist('My List ' + (playlistMgr.getAllPlaylists().length + 1))))
        });
        return rows;
    }
    if (mp3Screen === 'songs') {
        const list = (playlistMgr.getPlaylist(mp3ListId) || { tracks: [] }).tracks;
        return list.map(track => songEntry(track, list, () => playTrack(track, mp3ListId)));
    }
    if (mp3Screen === 'queue') {
        return queue.map((track, i) => songEntry(track, queue, () => { queue.splice(i, 1); renderQueue(); playTrack(track, null, true); }));
    }
    if (mp3Screen === 'stations') {
        const rows = loadStations().map(station => songEntry({ title: station.name, url: station.url }, [], () => playStation(station)));
        rows.push({ name: 'Edit Stations', mark: '›', pick: () => openMp3Panel('radio-toggle-btn') });
        return rows;
    }
    const list = mp3Screen === 'effects' ? MP3_EFFECTS : MP3_MENU;
    return list.filter(([, id]) => !radioModeOn || !NOT_FOR_RADIO.includes(id))
        .map(([name, id]) => ({ name, mark: mp3Mark(id), edited: mp3Screen === 'effects' && document.getElementById(id).classList.contains('edited'),
            pick: () => pickMp3Menu(id) }));
}

// Small mark on the right of a row: > opens something, the check mark = the effect is ON.
function mp3Mark(id) {
    if (mp3Screen !== 'effects') {
        if (!id) return '';
        // A new version of the app: the dot of the settings button (settings.js) is shown here.
        return document.getElementById(id)?.classList.contains('has-update') ? '● ›' : '›';
    }
    const button = document.getElementById(id);
    if (button.disabled) return '🔒';
    if (button.dataset.repeat === 'once') return '1';
    if (button.classList.contains('active')) return '✓';
    return '';
}

function drawMp3Menu() {
    mp3Menu.textContent = '';
    const entries = mp3Entries();
    const grid = mp3Screen === 'effects'; // buttons side by side, not a list
    mp3Menu.classList.toggle('grid', grid);
    if (!entries.length) entries.push({ name: 'No songs', mark: '', pick: () => { } });
    entries.forEach((entry, i) => {
        const row = document.createElement('button');
        row.className = 'mp3-item' + (i === mp3Cursor ? ' cursor' : '') + (entry.sub !== undefined ? ' two' : '');
        const label = document.createElement('span');
        const name = document.createElement('b');
        name.textContent = entry.name;
        label.appendChild(name);
        if (entry.sub !== undefined) {
            const second = document.createElement('small');
            second.textContent = entry.sub;
            label.appendChild(second);
        }
        if (entry.edited) row.classList.add('edited'); // its strength was changed in settings > AUDIO
        const mark = document.createElement('span');
        if (grid && (entry.mark === '✓' || entry.mark === '1')) row.classList.add('on'); // a filled button, no ✓
        mark.textContent = grid && entry.mark === '✓' ? '' : entry.mark;
        row.append(label, mark);
        row.onclick = () => { setMp3Cursor(i); entry.pick(); };
        mp3Menu.appendChild(row);
    });
    const marked = mp3Menu.children[mp3Cursor];
    if (marked) marked.scrollIntoView({ block: 'nearest' });
}
// The song changed (also by itself): the ♪ mark moves.
player.on('playing', () => { if (['songs', 'queue', 'stations'].includes(mp3Screen)) drawMp3Menu(); });

// ---- MP3: YouTube, import / edit and the station editor open inside the display ----
// Their boxes are moved into the display for the MP3 view and back for the BASIC view. They work the same in both.
const mp3Boxes = [el.ytPanel, document.getElementById('radio-panel'), el.playlistSidebar]
    .map(box => ({ box, parent: box.parentNode, next: box.nextSibling }));

function placeMp3Boxes(mp3) {
    const screen = document.querySelector('.screen');
    mp3Boxes.forEach(({ box, parent, next }) => {
        if (mp3) screen.appendChild(box);
        else parent.insertBefore(box, next);
    });
}

// The box that is open now, or null.
function openMp3Box() {
    const [youtube, radio, lists] = mp3Boxes.map(b => b.box);
    if (!youtube.classList.contains('hidden')) return youtube;
    if (!radio.classList.contains('hidden')) return radio;
    return isPlaylistOpen ? lists : null;
}

function closeMp3Boxes() {
    el.ytPanel.classList.add('hidden');
    mp3Boxes[1].box.classList.add('hidden');
    if (isPlaylistOpen) el.listToggle.click();
}

// The rows of the open box. Left / right move the mark, the middle button clicks the marked row.
let mp3Row = null;
function mp3Rows() {
    const box = openMp3Box();
    return box ? [...box.querySelectorAll('.yt-item, .fav-item, .playlist-card')].filter(row => row.offsetParent) : [];
}

function moveMp3Row(step) {
    const rows = mp3Rows();
    if (mp3Row) mp3Row.classList.remove('wheel-row');
    if (!rows.length) return;
    const at = rows.indexOf(mp3Row);
    mp3Row = rows[at === -1 ? 0 : (at + step + rows.length) % rows.length];
    mp3Row.classList.add('wheel-row');
    mp3Row.scrollIntoView({ block: 'nearest' });
}

// The name of what is open is shown on the top line of the display, with ‹ when there is a way back.
function showMp3Title() {
    const box = openMp3Box();
    const boxNames = { 'yt-panel': 'YouTube', 'radio-panel': 'Radio', 'playlist-sidebar': 'Playlists' };
    const screenNames = { menu: 'Menu', effects: 'Effects', lists: 'Playlists', queue: 'Up Next', stations: 'Radio', add: 'Add to Playlist' };
    const list = playlistMgr.getPlaylist(mp3ListId);
    if (mp3VolumeOpen()) mp3Title.textContent = 'Volume';
    else if (box) mp3Title.textContent = boxNames[box.id];
    else if (mp3Screen === 'songs' && list) mp3Title.textContent = list.name;
    else mp3Title.textContent = screenNames[mp3Screen] || 'Now Playing';
    mp3Title.parentElement.classList.toggle('can-go-back', !!(box || mp3Screen || mp3Stack.length));
}
mp3Boxes.forEach(({ box }) => new MutationObserver(showMp3Title).observe(box, { attributes: true, attributeFilter: ['class'] }));
mp3Back.onclick = goMp3Back;

// A song picked in YouTube or in the import / edit box: show it, M comes back to the box.
document.querySelector('.screen').addEventListener('click', (e) => {
    const box = e.target.closest('.yt-panel, .playlist-sidebar');
    if (!isMp3() || !box || e.target.closest('button') || !e.target.closest('.yt-item, .fav-item')) return;
    rememberMp3(box);
    closeMp3Boxes();
    showMp3Screen(null);
});

function showMp3Screen(screen) {
    mp3Screen = screen;
    mp3Cursor = 0;
    hideMp3Volume();
    // A song list opens on the song that plays.
    if (screen === 'songs' || screen === 'stations') mp3Cursor = Math.max(0, mp3Entries().findIndex(entry => entry.mark === '♪'));
    mp3Menu.classList.toggle('hidden', !isMp3List());
    showMp3Title();
    if (isMp3List()) drawMp3Menu();
}

function pickMp3Menu(id) {
    if (mp3Screen === 'effects') {
        document.getElementById(id).click();
        drawMp3Menu(); // the check marks
    } else if (['effects', 'lists', 'stations'].includes(id)) {
        openMp3Screen(id);
    } else if (id === 'yt-toggle-btn') {
        openMp3Panel(id);
    } else if (id === 'fav-btn') {
        document.getElementById(id).click(); // opens the 'add' list (openMp3Add)
    } else {
        mp3Stack = [];
        closeMp3Boxes();
        showMp3Screen(null);
        if (id) document.getElementById(id).click();
    }
}

// Only the mark moves, the rows are not built again (a playlist can have hundreds of songs).
function setMp3Cursor(at) {
    const rows = mp3Menu.children;
    if (rows[mp3Cursor]) rows[mp3Cursor].classList.remove('cursor');
    mp3Cursor = at;
    if (!rows[at]) return;
    rows[at].classList.add('cursor');
    rows[at].scrollIntoView({ block: 'nearest' });
}

function moveMp3Cursor(step) {
    const count = mp3Menu.children.length;
    setMp3Cursor((mp3Cursor + step + count) % count);
}

// The volume bar lies over the display and goes away by itself. It can be dragged, or changed with - / + and the mouse wheel.
function hideMp3Volume() {
    clearTimeout(mp3VolumeTimer);
    mp3VolumeBox.classList.add('hidden');
}

function showMp3Volume(step) {
    mp3VolumeBox.classList.remove('hidden');
    showMp3Title();
    if (step) changeVolume(step);
    const volume = Math.round(el.vol.value);
    mp3VolumeBar.value = volume;
    paintFill(mp3VolumeBar);
    document.getElementById('mp3-volume-value').textContent = volume + '%';
    clearTimeout(mp3VolumeTimer);
    mp3VolumeTimer = setTimeout(() => { hideMp3Volume(); showMp3Title(); }, 2500);
}

const mp3VolumeBar = document.getElementById('mp3-volume-bar');
mp3VolumeBar.oninput = () => showMp3Volume(mp3VolumeBar.value - el.vol.value);
mp3VolumeBox.querySelectorAll('button').forEach(button => { button.onclick = () => showMp3Volume(Number(button.dataset.step)); });
mp3VolumeBox.addEventListener('wheel', (e) => {
    if (!e.deltaY) return;
    e.preventDefault();
    showMp3Volume(e.deltaY < 0 ? 5 : -5);
}, { passive: false });

// ---- A song is loading: renderer.js writes LOADING... in the title box. It ends when the song sounds (or fails). ----
const setLoading = (on) => document.body.classList.toggle('is-loading', on);
new MutationObserver(() => {
    if (el.title.textContent === 'LOADING...') setLoading(true);
    else if (el.title.textContent === 'ERROR' || !currentTrackData) setLoading(false);
}).observe(el.title, { childList: true, characterData: true, subtree: true });
['playing', 'pause', 'error'].forEach(name => player.on(name, () => setLoading(false)));

// M: open the menu, or go one step back.
document.getElementById('wheel-menu-btn').onclick = goMp3Back;
// New list and import fill the display, but their popup still covers the wheel. A click on M there closes them.
[el.promptModal, el.importModal].forEach(modal => modal.addEventListener('click', (e) => {
    if (!isMp3() || e.target !== modal) return;
    if (!document.elementsFromPoint(e.clientX, e.clientY).some(under => under.id === 'wheel-menu-btn')) return;
    if (modal === el.promptModal) hidePrompt();
    else if (el.importStep1.style.display !== 'none') closeImportModal();
    else if (el.importDoneBtn.style.display !== 'none') el.importDoneBtn.click(); // a running import stays
}));
// FX: the effects in the display. Pressed again it goes back to what was there.
document.getElementById('wheel-fx-btn').onclick = () => {
    if (mp3Screen === 'effects' && !openMp3Box()) return goMp3Back();
    rememberMp3();
    closeMp3Boxes();
    showMp3Screen('effects');
};
document.querySelectorAll('.vol-step').forEach(button => { button.onclick = () => showMp3Volume(Number(button.dataset.step)); });

// While the menu is open, left / right / middle work on it and not on the song. It listens before the buttons get the
// click. Keyboard shortcuts click the buttons from the code (not isTrusted), so they stay as they are.
mp3Wheel.addEventListener('click', (e) => {
    const button = e.target.closest('#restart-btn, #add-btn, .play-shell');
    if (!button || !e.isTrusted) return;
    if (mp3VolumeOpen()) { hideMp3Volume(); showMp3Title(); }
    const box = isMp3() && openMp3Box();
    if (!mp3Screen && !box) return;
    e.stopPropagation();
    const step = button.id === 'restart-btn' ? -1 : button.id === 'add-btn' ? 1 : 0;
    if (box) {
        if (step) moveMp3Row(step);
        else if (mp3Row && mp3Row.offsetParent) mp3Row.click();
        else moveMp3Row(1);
    } else if (step) {
        moveMp3Cursor(step);
    } else {
        const row = mp3Menu.children[mp3Cursor];
        if (row) row.click();
    }
}, true);

// The mouse wheel turns the wheel: up and down in the menu, else the volume.
mp3Wheel.addEventListener('wheel', (e) => {
    if (!isMp3() || !e.deltaY) return;
    e.preventDefault();
    if (openMp3Box()) moveMp3Row(e.deltaY > 0 ? 1 : -1);
    else if (isMp3List()) moveMp3Cursor(e.deltaY > 0 ? 1 : -1);
    else showMp3Volume(e.deltaY < 0 ? 5 : -5);
}, { passive: false });

// ---- Settings: VIEW ----
const viewButtons = document.querySelectorAll('#view-choice button');
let mp3ClockTimer = null;

function updateMp3Clock() {
    document.getElementById('mp3-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// The MP3 player is narrower than the BASIC one, so its window is cut to fit it: while it is dragged, Windows can draw a
// frame of the whole window. The numbers go with .app-wrapper and .player-container in mp3.css.
const mainSize = (width) => isMp3() ? [width - 57, 528] : [width, 545];

function applyView(view) {
    const mp3 = view === 'mp3';
    if (view === 'record') viewRoot.removeAttribute('data-view');
    else viewRoot.setAttribute('data-view', view);
    viewButtons.forEach(b => b.classList.toggle('selected', b.dataset.view === view));
    closeMp3Boxes();
    placeMp3Boxes(mp3);
    mp3Stack = [];
    showMp3Screen(null);
    fitRecord();
    clearInterval(mp3ClockTimer);
    if (mp3) {
        updateMp3Clock();
        mp3ClockTimer = setInterval(updateMp3Clock, 10000);
    }
    paintFill(el.progressBar); // the bar has a new width, so the wave picture is made again
    ipcRenderer.send('resize-window', ...mainSize(isSettingsOpen ? SETTINGS_WINDOW_WIDTH : isPlaylistOpen && !mp3 ? 635 : 340));
}

viewButtons.forEach(b => {
    b.onclick = () => {
        localStorage.setItem('pixel_view', b.dataset.view);
        applyView(b.dataset.view);
    };
});

// ---- Settings: the MP3 colors and the radio color, rows of color dots ----
// Five colors in a row, then your own: one line.
const MP3_COLORS = [['Silver', '#c6c9d1'], ['Pink', '#f58fb8'], ['Mint', '#76d3b8'], ['Blue', '#64b5f6'], ['Black', '#33313c']];
const MP3_WHEEL_COLORS = [['White', '#f4f2f6'], ...MP3_COLORS.slice(1)]; // white, not silver
const mp3ColorInput = document.getElementById('mp3-color-input');
let mp3Color = MP3_COLORS[0][1];        // the body
let mp3Wheeled = MP3_WHEEL_COLORS[0][1]; // the round wheel

const validColor = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback);
function isDarkColor(color) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    return r * 299 + g * 587 + b * 114 < 128000;
}

// Dots before the own color of a row: [name, value, how the dot is painted (else the value itself)].
function fillDots(rowId, colors, choose) {
    const row = document.getElementById(rowId);
    const own = row.querySelector('.own-color');
    colors.forEach(([name, value, paint = value]) => {
        const dot = document.createElement('button');
        dot.className = 'color-dot';
        dot.title = name;
        dot.dataset.color = value;
        dot.style.background = paint;
        dot.onclick = () => choose(value);
        row.insertBefore(dot, own);
    });
}

// A ring around the chosen one. A value that is not in the row is your own color.
function markDots(rowId, value) {
    const dots = [...document.getElementById(rowId).querySelectorAll('.color-dot')];
    const known = dots.some(dot => dot.dataset.color === value);
    dots.forEach(dot => {
        const own = dot.tagName === 'INPUT';
        dot.classList.toggle('selected', own ? !known : dot.dataset.color === value);
        if (own && !known) dot.value = value;
    });
}

function applyMp3Color(value) {
    mp3Color = validColor(value, MP3_COLORS[0][1]);
    viewRoot.style.setProperty('--mp3-color', mp3Color);
    // A dark body needs light window buttons.
    viewRoot.style.setProperty('--mp3-ink', isDarkColor(mp3Color) ? 'rgba(255, 255, 255, 0.75)' : 'rgba(0, 0, 0, 0.5)');
    markDots('mp3-body-dots', mp3Color);
}

function applyMp3Wheel(value) {
    mp3Wheeled = validColor(value, MP3_WHEEL_COLORS[0][1]);
    viewRoot.style.setProperty('--wheel-color', mp3Wheeled);
    const white = mp3Wheeled === MP3_WHEEL_COLORS[0][1];
    viewRoot.style.setProperty('--wheel-ink', white ? '#77747f' : isDarkColor(mp3Wheeled) ? 'rgba(255, 255, 255, 0.8)' : 'rgba(0, 0, 0, 0.55)');
    markDots('mp3-wheel-dots', mp3Wheeled);
}

function saveMp3Color(value) {
    applyMp3Color(value);
    localStorage.setItem('pixel_mp3_color', value);
}

function saveMp3Wheel(value) {
    applyMp3Wheel(value);
    localStorage.setItem('pixel_mp3_wheel', value);
}

mp3ColorInput.oninput = () => saveMp3Color(mp3ColorInput.value);
const mp3WheelInput = document.getElementById('mp3-wheel-input');
mp3WheelInput.oninput = () => saveMp3Wheel(mp3WheelInput.value);
const mp3ScreenInput = document.getElementById('mp3-screen-input');
mp3ScreenInput.oninput = () => saveMp3Display(mp3ScreenInput.value);

// The color of the radio: the RADIO button, the station box and the radio picture with its frame (--radio-color).
const RADIO_COLORS = [['Blue', '#2f86d6'], ['Green', '#3aa655'], ['Orange', '#ff9a30'], ['Pink', '#f06292'], ['Grey', '#5d6575']];
const radioColorInput = document.getElementById('radio-color-input');
function applyRadioColor(value) {
    const color = validColor(value, RADIO_COLORS[0][1]);
    viewRoot.style.setProperty('--radio-color', color);
    markDots('radio-dots', color);
}
function saveRadioColor(value) {
    applyRadioColor(value);
    localStorage.setItem('pixel_radio_color', value);
}
radioColorInput.oninput = () => saveRadioColor(radioColorInput.value);

// The display has its own colors, the COLOR THEME of the settings does not change it. Dark at first, or the colors
// of one theme: its light color behind, its main color on the top line and the boxes.
const LCD_DARK = ['#15121f', '#231f35', '#4a4366', '#8b7bff', '#b9b2d4'];
const LCD_VARS = ['--lcd', '--lcd-box', '--lcd-border', '--lcd-accent', '--lcd-text'];
const LCD_THEMES = ['silver', 'cassette', 'cherry', 'peach', 'gameboy', 'mint', 'ocean', 'grape', 'blueberry', 'pink'];
let mp3Display = 'dark'; // or the name of one of these themes, or your own color (#rrggbb)

function themeColors(name) {
    const probe = document.createElement('i'); // gets the variables of the theme from themes.css
    probe.setAttribute('data-theme', name);
    probe.hidden = true;
    document.body.appendChild(probe);
    const style = getComputedStyle(probe);
    const colors = ['--light-bg', '--bg-color', '--border-color', '--accent-color', '--text-color'].map(v => style.getPropertyValue(v).trim());
    probe.remove();
    return colors;
}

// Your own screen color: dark colors get light text and lines, light colors dark ones (blendColor: renderer.js).
function ownScreenColors(color) {
    const other = isDarkColor(color) ? '#ffffff' : '#000000';
    const [box, border, accent, text] = isDarkColor(color) ? [0.88, 0.7, 0.4, 0.2] : [0.9, 0.7, 0.45, 0.35];
    return [color, ...[box, border, accent, text].map(part => blendColor(color, other, part))];
}

function applyMp3Display(name) {
    const own = validColor(name, '');
    mp3Display = own || (LCD_THEMES.includes(name) ? name : 'dark');
    const colors = own ? ownScreenColors(own) : mp3Display === 'dark' ? LCD_DARK : themeColors(mp3Display);
    LCD_VARS.forEach((v, i) => viewRoot.style.setProperty(v, colors[i]));
    viewRoot.setAttribute('data-mp3-screen', mp3Display === 'dark' || (own && isDarkColor(own)) ? 'dark' : 'theme');
    markDots('mp3-screen-dots', mp3Display);
}

function saveMp3Display(name) {
    applyMp3Display(name);
    localStorage.setItem('pixel_mp3_screen', name);
}

// ---- Settings: RECORD SPIN ----
const spinButtons = document.querySelectorAll('#spin-choice button');

function applySpin(mode) {
    if (mode === 'off') viewRoot.setAttribute('data-spin', 'off');
    else viewRoot.removeAttribute('data-spin');
    spinButtons.forEach(b => b.classList.toggle('selected', b.dataset.spin === mode));
    fitRecord();
}

spinButtons.forEach(b => {
    b.onclick = () => {
        localStorage.setItem('pixel_spin', b.dataset.spin);
        applySpin(b.dataset.spin);
    };
});

// ---- FX: the button opens the box with the sound effects ----
const fxToggle = document.getElementById('fx-btn');
const fxBox = document.querySelector('.fx-grid');
// Filled while an effect is on, however it was switched (MP3 menu, Mini Player, settings).
const paintFx = () => fxToggle.classList.toggle('active', !!fxBox.querySelector('.active'));

fxToggle.onclick = () => fxBox.classList.toggle('open');
// A click anywhere else closes the box.
document.addEventListener('pointerdown', (e) => {
    if (!fxBox.contains(e.target) && e.target !== fxToggle) fxBox.classList.remove('open');
});
new MutationObserver(paintFx).observe(fxBox, { subtree: true, attributes: true, attributeFilter: ['class'] });
paintFx();

fillDots('mp3-body-dots', MP3_COLORS, saveMp3Color);
fillDots('mp3-wheel-dots', MP3_WHEEL_COLORS, saveMp3Wheel);
// The screen has the colors of COLOR THEME, but one dark screen is enough: ours (the one at the start) is first,
// there is no Neon, and pink is in the place of Black.
const screenDots = [['Dark', 'dark', LCD_DARK[0]]];
el.themeDots.forEach(dot => {
    const theme = dot.dataset.theme;
    if (theme === 'black') screenDots.push(['Pink', 'pink', themeColors('pink')[1]]);
    else if (!['custom', 'neon'].includes(theme)) screenDots.push([dot.title, theme, getComputedStyle(dot).backgroundColor]);
});
fillDots('mp3-screen-dots', screenDots, saveMp3Display);
// data-theme gives each dot the edge color of its theme, as in COLOR THEME.
document.querySelectorAll('#mp3-screen-dots button').forEach((dot, i) => { if (i) dot.setAttribute('data-theme', screenDots[i][1]); });
fillDots('radio-dots', RADIO_COLORS, saveRadioColor);
applyRadioColor(localStorage.getItem('pixel_radio_color'));
applyMp3Color(localStorage.getItem('pixel_mp3_color'));
applyMp3Wheel(localStorage.getItem('pixel_mp3_wheel'));
applyMp3Display((localStorage.getItem('pixel_mp3_screen') || '').replace('white', 'silver')); // a test build called SILVER "white"
applySpin(localStorage.getItem('pixel_spin') === 'off' ? 'off' : 'on');
const savedView = localStorage.getItem('pixel_view');
applyView(savedView === 'mp3' ? 'mp3' : 'record');
ipcRenderer.send('page-ready'); // the last script file: the page looks right now, the window can open (main.js)
