// ===================================================================
// playbackTools.js = extra playback tools (new in v1.6.0):
//   1) A/B loop: the A-B button between the two time texts. Click 1 = point A, click 2 = point B (the part
//      A..B now plays again and again), click 3 = loop off. The loop is saved for every song (by url).
//      settings > AUDIO: A-B LOOP BUTTON (show / hide the button) and A-B REPEAT (how many times the part plays,
//      then the next song starts; ALWAYS = it never stops, ONCE = it plays one time).
//   2) Crossfade: the next song starts some seconds before the end, and the two songs are mixed
//      (settings > AUDIO, OFF / 3S / 5S). The two players for this are in audioManager.js (crossfadeNext).
//   3) Skip end silence: if a song is silent for 2 seconds in its last 30 seconds, the next song starts at once.
// This is a normal script (not a module), loaded after renderer.js, so it can use the names from renderer.js:
// el, player, currentTrackData, formatTime, playNext.
// The sleep timer choices END SONG / END QUEUE (settings.js) are checked here too: sleepStopsNow and stopForSleep.
// renderer.js calls onTrackStarted (a new song plays), onPlaybackTime (every time update) and handleSongEnd (song ended).
// ===================================================================

const abBtn = document.getElementById('ab-btn');
const AB_STORAGE_KEY = 'pixel_ab_loops';
const AB_MAX_SAVED = 300; // the oldest saved loops are removed after this many songs

let abStart = null; // seconds, null = not set
let abEnd = null;
let abTick = null; // the running check of point B (null = no A/B loop)
// The A-B button is shown (settings > AUDIO, on by default). Off = no button and no A/B loops (saved loops are kept for later).
let abButtonOn = localStorage.getItem('pixel_ab_button') !== 'off';
// How many times the A..B part plays before the next song starts (0 = always, it never stops). Nothing saved yet = once.
const savedAbRepeat = localStorage.getItem('pixel_ab_repeat');
let abRepeatTarget = savedAbRepeat === null ? 1 : (Number(savedAbRepeat) || 0);
let abPasses = 0;        // how many times B was reached in this song
let abSeekPending = false; // a song with a saved loop just started: jump to A when its data is loaded
let abFinished = false;  // the repeats are over, the next song is starting

function setAbRepeat(times) {
    abRepeatTarget = times;
    localStorage.setItem('pixel_ab_repeat', String(times));
    abPasses = 0;
}

// Crossfade length in seconds (0 = off) and the end silence switch. settings.js changes them.
let crossfadeSeconds = Number(localStorage.getItem('pixel_crossfade')) || 0;
let skipEndSilence = localStorage.getItem('pixel_skip_silence') !== 'off';
// A "silent" sound is quieter than this (about -48 dB). The song must be silent this long to be skipped.
const SILENCE_LEVEL = 0.004;
const SILENCE_SECONDS = 2;
let silentFor = 0;
let lastCheckTime = 0;
// The next song is already starting for a crossfade (so the end of this song does not start it again).
let crossfadeStarted = false;

function setCrossfade(seconds) {
    crossfadeSeconds = seconds;
    localStorage.setItem('pixel_crossfade', String(seconds));
}

function setSkipEndSilence(on) {
    skipEndSilence = on;
    localStorage.setItem('pixel_skip_silence', on ? 'on' : 'off');
}

// ---- 1) A/B LOOP ----

// Show or hide the A-B button. Hiding it also stops the loop of the song now (its saved loop stays).
function setAbButtonOn(on) {
    abButtonOn = on;
    localStorage.setItem('pixel_ab_button', on ? 'on' : 'off');
    abBtn.hidden = !on;
    if (on && currentTrackData) {
        loadAbLoopOf(currentTrackData);
    } else {
        abStart = null;
        abEnd = null;
    }
    showAbState();
}

// Load the saved loop of a song (nothing when the button is off).
function loadAbLoopOf(track) {
    const saved = abButtonOn ? loadAbLoops()[track.url] : null;
    if (Array.isArray(saved) && saved.length === 2 && Number.isFinite(saved[0]) && Number.isFinite(saved[1])) {
        abStart = saved[0];
        abEnd = saved[1];
    } else {
        abStart = null;
        abEnd = null;
    }
}

function loadAbLoops() {
    try {
        const saved = JSON.parse(localStorage.getItem(AB_STORAGE_KEY));
        return saved && typeof saved === 'object' ? saved : {};
    } catch (e) {
        return {};
    }
}

// Save (or remove with a = null) the loop of one song. The newest loop goes to the end of the list.
function saveAbLoop(url, a, b) {
    const all = loadAbLoops();
    delete all[url];
    if (a !== null) all[url] = [a, b];
    const keys = Object.keys(all);
    while (keys.length > AB_MAX_SAVED) delete all[keys.shift()];
    localStorage.setItem(AB_STORAGE_KEY, JSON.stringify(all));
}

function isAbActive() {
    return abStart !== null && abEnd !== null;
}

// Update the button and the colored part on the progress bar, and start/stop the loop timer.
function showAbState() {
    abBtn.classList.toggle('active', isAbActive());
    abBtn.classList.toggle('half', abStart !== null && abEnd === null);
    abBtn.textContent = abStart !== null && abEnd === null ? 'A-?' : 'A-B';
    if (isAbActive()) abBtn.title = 'Loop ' + formatTime(abStart) + ' - ' + formatTime(abEnd) + ' (click to stop)';
    else if (abStart !== null) abBtn.title = 'A = ' + formatTime(abStart) + '. Click again to set B';
    else abBtn.title = 'A-B loop: click to set A';

    const duration = player.duration;
    const showRegion = isAbActive() && Number.isFinite(duration) && duration > 0;
    el.progressBar.classList.toggle('ab-on', showRegion);
    if (showRegion) {
        el.progressBar.style.setProperty('--ab-a', (abStart / duration * 100) + '%');
        el.progressBar.style.setProperty('--ab-b', (abEnd / duration * 100) + '%');
    }

    if (isAbActive() && !abTick) watchAbEnd();
    else if (!isAbActive() && abTick) {
        abTick.onended = null;
        abTick = null;
    }
}

// Checks about 20 times per second if B is passed (time updates come only 4 times per second, too late).
// A silent sound of 50 ms tells when to check: a normal timer runs only once a second in a minimized window.
function watchAbEnd() {
    abTick = player.ctx.createConstantSource();
    const tick = abTick;
    tick.onended = () => {
        if (isAbActive() && !abFinished && !player.paused && player.currentTime >= abEnd) abReachedEnd();
        if (abTick === tick) watchAbEnd();
    };
    abTick.start();
    abTick.stop(player.ctx.currentTime + 0.05);
}

// B is reached: play the part again, or (after the last repeat) start the next song.
// With crossfade the song goes on after B while the next song gets loud.
// Returns true if the part plays again now.
function abReachedEnd() {
    abPasses++;
    if (abRepeatTarget > 0 && abPasses >= abRepeatTarget) {
        abFinished = true;
        startFollowingSong();
        return false;
    }
    player.currentTime = abStart;
    // The sleep timer also stops a loop that would never stop (ALWAYS). The loop stays on for the next play.
    if (abRepeatTarget === 0 && sleepStopsNow()) {
        stopForSleep();
        return false;
    }
    return true;
}

abBtn.onclick = () => {
    if (!currentTrackData || !player.duration) return;
    const t = Math.round(player.currentTime * 100) / 100;
    if (abStart === null) {
        abStart = t;
    } else if (abEnd === null) {
        // B before A: change them. A part shorter than 1 second is not allowed.
        const a = Math.min(abStart, t);
        const b = Math.max(abStart, t);
        if (b - a < 1) return;
        abStart = a;
        abEnd = b;
        abPasses = 0;
        saveAbLoop(currentTrackData.url, abStart, abEnd);
        player.currentTime = abStart;
    } else {
        abStart = null;
        abEnd = null;
        saveAbLoop(currentTrackData.url, null);
    }
    showAbState();
};

// The length of a new song is known only after its data loads: draw the loop part on the bar then.
// A saved loop that does not fit the song any more (for example a new YouTube link) is removed.
player.on('loadedmetadata', () => {
    const duration = player.duration;
    if (isAbActive() && Number.isFinite(duration) && abEnd > duration + 0.5) {
        abStart = null;
        abEnd = null;
        if (currentTrackData) saveAbLoop(currentTrackData.url, null);
    }
    // A song with an A/B loop starts at A (not at 0:00).
    if (abSeekPending && isAbActive() && player.currentTime < abStart) player.currentTime = abStart;
    abSeekPending = false;
    showAbState();
});

// ---- Called by renderer.js ----

// A new song plays: load its saved A/B loop and start the end checks from zero.
function onTrackStarted(track) {
    loadAbLoopOf(track);
    abSeekPending = isAbActive();
    abPasses = 0;
    abFinished = false;
    silentFor = 0;
    lastCheckTime = 0;
    crossfadeStarted = false;
    showAbState();
}

// Every time update (about 4 times per second while the song plays): crossfade and end silence.
// Both are off while the song repeats (LOOP button or A/B loop), because the song does not end then.
function onPlaybackTime(curr, total) {
    if (!Number.isFinite(total) || total <= 0 || player.paused) return;
    const repeating = el.loop.classList.contains('active') || (isAbActive() && !abFinished);
    const left = total - curr;

    // 2) Crossfade: when the song has "crossfadeSeconds" left (real seconds, SLOW/SPEED change them), start the next
    // song now. The two songs are mixed until this one ends. Very short songs (less than 3 crossfades long) do not mix.
    if (crossfadeSeconds > 0 && !repeating && !crossfadeStarted && !sleepStopsNow() && total > crossfadeSeconds * 3) {
        const realLeft = left / (player.audio.playbackRate || 1);
        if (realLeft <= crossfadeSeconds && realLeft > 0.3) startNextSongMixed(realLeft);
    }

    // 3) End silence: count how long the song is silent in its last 30 seconds (song time, so a seek does not count).
    if (skipEndSilence && !repeating && left <= 30 && left > 1) {
        const step = curr - lastCheckTime;
        if (player.getLevel() < SILENCE_LEVEL) silentFor += step > 0 && step < 1 ? step : 0;
        else silentFor = 0;
        if (silentFor >= SILENCE_SECONDS) {
            silentFor = 0;
            handleSongEnd();
        }
    } else {
        silentFor = 0;
    }
    lastCheckTime = curr;
}

// The song ended (or its end is silent). With an A/B loop, go back to A. Else the next song plays
// (mixed with this one if crossfade is on).
function handleSongEnd() {
    // The next song was started for a crossfade, but this one ended before it could play (slow stream): it comes soon.
    if (crossfadeStarted) return;
    if (isAbActive() && !abFinished) {
        // B is at the very end of the song: the song ended before the timer saw B.
        if (abReachedEnd()) player.play().catch(() => {});
        return;
    }
    startFollowingSong();
}

// This song is over: stop here (sleep timer) or start the next song.
function startFollowingSong() {
    if (sleepStopsNow()) stopForSleep();
    else if (crossfadeSeconds > 0) startNextSongMixed(crossfadeSeconds);
    else playNext();
}

// Start the next song on the second player, mixed with this one for "seconds".
function startNextSongMixed(seconds) {
    crossfadeStarted = true;
    player.crossfadeNext(seconds);
    playNext();
}

abBtn.hidden = !abButtonOn;
