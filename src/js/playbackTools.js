// playbackTools.js = two playback tools (settings > AUDIO), loaded after renderer.js:
//   1) Crossfade: the next song starts some seconds before the end and the two are mixed (audioManager.js).
//   2) Skip end silence: 2 seconds of silence in the last 30 seconds = the next song starts.
// The sleep timer choices END SONG / END QUEUE (settings.js) are checked here too.
// renderer.js calls onTrackStarted, onPlaybackTime and handleSongEnd.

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

// ---- Called by renderer.js ----

function onTrackStarted() {
    silentFor = 0;
    lastCheckTime = 0;
    crossfadeStarted = false;
}

// Every time update (about 4 times per second while the song plays): crossfade and end silence.
// Both are off while the song repeats (LOOP button), because the song does not end then.
function onPlaybackTime(curr, total) {
    if (!Number.isFinite(total) || total <= 0 || player.paused) return;
    const repeating = el.loop.classList.contains('active');
    const left = total - curr;

    // 1) Crossfade: when the song has "crossfadeSeconds" left (real seconds, SLOW/SPEED change them), start the next
    // song now. The two songs are mixed until this one ends. Very short songs (less than 3 crossfades long) do not mix.
    if (crossfadeSeconds > 0 && !repeating && !crossfadeStarted && !sleepStopsNow() && total > crossfadeSeconds * 3) {
        const realLeft = left / (player.audio.playbackRate || 1);
        if (realLeft <= crossfadeSeconds && realLeft > 0.3) startNextSongMixed(realLeft);
    }

    // 2) End silence: count how long the song is silent in its last 30 seconds (song time, so a seek does not count).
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

// The song ended (or its end is silent): the next song plays (mixed with this one if crossfade is on).
function handleSongEnd() {
    // The next song was started for a crossfade, but this one ended before it could play (slow stream): it comes soon.
    if (crossfadeStarted) return;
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
