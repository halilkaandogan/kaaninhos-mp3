// audioManager.js
// Runs in the renderer process (it uses window.AudioContext, so it needs the browser side of Electron).
// This class controls the music: play/pause, volume, loop, seek and all audio effects.
// The effects use the Web Audio API. Signal flow is explained in the constructor.
// Used by: renderer.js (creates one AudioManager and calls the methods below), playbackTools.js, settings.js.
//
// Two players ("decks"): there are two <audio> elements. Only one is the ACTIVE one (this.audio). The other one is used
// only for a crossfade: the next song starts on it, gets loud while the old song gets quiet, and then it is the active one.
// Events (time update, ended, error, and the ones from on()) come only from the active deck, so the old song can never
// start "song ended" logic while it fades out.

class AudioManager {
    constructor() {
        this.ctx = new AudioContext();

        this.gainNode = this.ctx.createGain();            // MAIN VOLUME (setVolume changes this)
        this.muffleFilter = this.ctx.createBiquadFilter(); // lowpass filter -> "muffle" effect
        this.bassNode = this.ctx.createBiquadFilter();     // lowshelf filter -> "bass boost" effect
        this.convolver = this.ctx.createConvolver();       // makes reverb using an impulse buffer
        this.reverbGain = this.ctx.createGain();           // how loud the reverb is (0 = off)
        this.splitter = this.ctx.createChannelSplitter(2); // split stereo to left and right
        this.merger = this.ctx.createChannelMerger(2);     // join left and right again
        this.leftGain = this.ctx.createGain();             // left volume (used for 8D effect)
        this.rightGain = this.ctx.createGain();            // right volume (used for 8D effect)
        this.leftGain.gain.value = 1;
        this.rightGain.gain.value = 1;

        // Equalizer: 3 bands, always in the chain. 0 dB = no change (settings panel > AUDIO > EQUALIZER).
        this.eqLow = this.ctx.createBiquadFilter();   // lowshelf: sounds under 200 Hz
        this.eqMid = this.ctx.createBiquadFilter();   // peaking: sounds around 1000 Hz
        this.eqHigh = this.ctx.createBiquadFilter();  // highshelf: sounds over 4000 Hz
        this.eqLow.type = 'lowshelf';
        this.eqLow.frequency.value = 200;
        this.eqMid.type = 'peaking';
        this.eqMid.frequency.value = 1000;
        this.eqMid.Q.value = 0.9;
        this.eqHigh.type = 'highshelf';
        this.eqHigh.frequency.value = 4000;
        [this.eqLow, this.eqMid, this.eqHigh].forEach(f => { f.gain.value = 0; });

        // Sound modes (RADIO, VINYL, CLUB): two filters that cut, two that boost, a level trim
        // and a "shaper" that makes the wave a bit round (warm sound).
        // VINYL also has a slow pitch wobble (wowDelay), CLUB has a short room echo (roomDelay).
        // In the OFF mode no filter changes anything and the shaper has no curve, so the sound does not change.
        this.retroHighpass = this.ctx.createBiquadFilter();
        this.retroLowpass = this.ctx.createBiquadFilter();
        this.retroShaper = this.ctx.createWaveShaper();
        this.retroHighpass.type = 'highpass';
        this.retroHighpass.frequency.value = 10;
        this.retroLowpass.type = 'lowpass';
        this.retroLowpass.frequency.value = 22000;
        this.modeLow = this.ctx.createBiquadFilter();   // lowshelf: more bass (CLUB)
        this.modeHigh = this.ctx.createBiquadFilter();  // highshelf: more clear highs (CLUB)
        this.modeLow.type = 'lowshelf';
        this.modeLow.frequency.value = 90;
        this.modeHigh.type = 'highshelf';
        this.modeHigh.frequency.value = 7000;
        this.modeLow.gain.value = 0;
        this.modeHigh.gain.value = 0;
        this.modeTrim = this.ctx.createGain();          // a mode that boosts gets a bit quieter here, so it does not clip
        this.modeTrim.gain.value = 1;
        this.retroMode = 'off';
        // Wobble: a very short delay that a slow wave makes longer and shorter = the pitch goes a bit up and down.
        this.wowDelay = this.ctx.createDelay(0.02);
        this.wowDelay.delayTime.value = 0;
        this.wowNodes = null;      // [wave, depth], only in a mode with wobble
        // Room echo: a short delay that repeats itself more and more quietly.
        this.roomDelay = this.ctx.createDelay(0.1);
        this.roomDelay.delayTime.value = 0.07;
        this.roomFeedback = this.ctx.createGain();
        this.roomFeedback.gain.value = 0.35;
        this.roomGain = this.ctx.createGain();
        this.roomGain.gain.value = 0;
        this.roomOn = false;
        // Background noise of a mode (record crackle). It does not go through the effects, only through the volume.
        // The highpass keeps only the sharp part of the crackle (low "thump" sounds are cut).
        this.noiseHighpass = this.ctx.createBiquadFilter();
        this.noiseHighpass.type = 'highpass';
        this.noiseHighpass.frequency.value = 1200;
        this.noiseGain = this.ctx.createGain();
        this.noiseGain.gain.value = 0;
        this.noiseSource = null;   // runs only in a mode with noise (see setRetroMode)
        this.noiseLevel = 0;

        // Analyser: reads the level of the songs (used to find the silence at the end of a song, see playbackTools.js).
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 2048;
        this.levelData = new Float32Array(this.analyser.fftSize);

        // ---- Connect the nodes ----
        // Main path (dry sound):
        // deck A / deck B -> equalizer (low, mid, high) -> sound mode (highpass, lowpass, low boost, high boost, trim, wobble, shaper)
        //        -> bass -> muffle -> splitter -> left/right gain -> merger -> main volume -> speakers
        this.eqLow.connect(this.eqMid);
        this.eqMid.connect(this.eqHigh);
        this.eqHigh.connect(this.retroHighpass);
        this.retroHighpass.connect(this.retroLowpass);
        this.retroLowpass.connect(this.modeLow);
        this.modeLow.connect(this.modeHigh);
        this.modeHigh.connect(this.modeTrim);
        this.modeTrim.connect(this.wowDelay);
        this.wowDelay.connect(this.retroShaper);
        this.retroShaper.connect(this.bassNode);
        this.bassNode.connect(this.muffleFilter);
        this.muffleFilter.connect(this.splitter);
        this.splitter.connect(this.leftGain, 0);
        this.splitter.connect(this.rightGain, 1);
        this.leftGain.connect(this.merger, 0, 0);
        this.rightGain.connect(this.merger, 0, 1);
        this.merger.connect(this.gainNode);
        this.outGain = this.ctx.createGain();  // only muted while the record is scratched
        this.gainNode.connect(this.outGain);
        this.outGain.connect(this.ctx.destination);
        this.tape = null; // for the scratch, see setScratch
        this.tapeWanted = false;
        this.held = false;

        // Reverb path (side path, comes after the equalizer and the retro mode):
        // retro shaper -> convolver -> reverbGain -> main volume
        // The first link is made only while REVERB is on (setReverb): a connected convolver costs much CPU.
        // Note: reverb does NOT go through bass/muffle.
        this.convolver.connect(this.reverbGain);
        this.reverbGain.connect(this.gainNode);

        // Room path (side path, CLUB only): retro shaper -> roomDelay (repeats) -> roomGain -> bass
        // The first link is made only in CLUB (setRetroMode).
        this.roomDelay.connect(this.roomFeedback);
        this.roomFeedback.connect(this.roomDelay);
        this.roomDelay.connect(this.roomGain);
        this.roomGain.connect(this.bassNode);

        // Noise path: noise -> highpass -> noiseGain -> main volume.
        this.noiseHighpass.connect(this.noiseGain);
        this.noiseGain.connect(this.gainNode);

        // ---- Default values (all effects OFF at start) ----
        this.muffleFilter.type = 'lowpass';
        this.muffleFilter.frequency.value = 22000; // 22000 Hz = nothing is cut = effect off
        this.muffleFilter.channelCount = 2;
        this.muffleFilter.channelCountMode = 'explicit';

        this.bassNode.type = 'lowshelf';
        this.bassNode.frequency.value = 60; // boost only the sounds under 60 Hz
        this.bassNode.gain.value = 0;       // 0 dB = off

        this.reverbGain.gain.value = 0; // 0 = no reverb

        this._createImpulse(); // make the fake room sound for the convolver

        // Strength of the effects. The settings panel (settings.js) can change these with setAmount().
        //   reverb = echo volume, bass = boost in dB, slow/fast = speed, panSpeed = how fast 8D moves, muffle = lowpass Hz
        //   eqLow/eqMid/eqHigh = equalizer bands in dB (always used, 0 = no change)
        this.amounts = { reverb: 1.5, bass: 15, slow: 0.90, fast: 1.20, panSpeed: 0.015, muffle: 600, eqLow: 0, eqMid: 0, eqHigh: 0 };
        // Which effects are ON now (needed to apply a new strength at once).
        this.reverbOn = false;
        this.bassOn = false;
        this.muffleOn = false;

        this.panNodes = null;        // the nodes of the 8D effect (null = 8D is off)
        this.suspendTimeout = null;  // timer id for auto-suspend after pause (save CPU)
        this.currentSpeedMode = 'normal'; // 'normal' | 'slow' | 'fast'
        this.loopOn = false;         // LOOP button (repeat the song)
        this.crossfadePending = 0;   // > 0 = the next play(url) crossfades in this many seconds (see crossfadeNext)

        // Callbacks from renderer.js (onTimeUpdate, onEnded, onError) and from on(). Called only for the active deck.
        this.handlers = { timeupdate: [], ended: [], error: [] };

        // ---- The two decks ----
        // deck = { audio, source, gain, fadeIn, stopTimer }. gain = level of this deck (1 normally, changes in a crossfade).
        this.decks = [this._makeDeck(), this._makeDeck()];
        this.active = 0;
        this._suspendSoon(); // nothing plays yet
    }

    // The audio engine uses CPU also when it is silent (and the scratch reads it all the time),
    // so it sleeps a short time after the music stops. play() wakes it up.
    _suspendSoon() {
        clearTimeout(this.suspendTimeout);
        this.suspendTimeout = setTimeout(() => {
            if (this.audio.paused && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
        }, 2500);
    }

    // The <audio> element of the active deck. Other files use player.audio (for example audio.playbackRate).
    get audio() { return this.decks[this.active].audio; }

    _makeDeck() {
        const audio = new Audio();
        // anonymous = needed so Web Audio can read a stream from another domain (YouTube stream etc.)
        audio.crossOrigin = "anonymous";
        const source = this.ctx.createMediaElementSource(audio); // takes sound from the <audio> element
        const gain = this.ctx.createGain();
        gain.gain.value = 1;
        source.connect(gain);
        gain.connect(this.eqLow);
        source.connect(this.analyser);
        const deck = { audio, source, gain, fadeIn: 0, stopTimer: null, hls: null };
        const isActive = () => this.decks[this.active] === deck;

        // Browser sometimes resets playbackRate when a new song loads,
        // so we set the speed again on these events (on both decks: the next song needs the speed too).
        ['loadedmetadata', 'canplay', 'play', 'playing'].forEach(name => audio.addEventListener(name, () => this._applySpeed(audio)));
        // If something changes the rate to a wrong value, put it back.
        audio.addEventListener('ratechange', () => {
            if (this.currentSpeedMode === 'slow' && audio.playbackRate !== this.amounts.slow) this._applySpeed(audio);
            else if (this.currentSpeedMode === 'fast' && audio.playbackRate !== this.amounts.fast) this._applySpeed(audio);
        });

        audio.addEventListener('playing', () => {
            // A crossfade starts when the new song really plays (not while its stream is still loading).
            if (deck.fadeIn > 0) {
                this._startCrossfade(deck, deck.fadeIn);
                deck.fadeIn = 0;
            }
            if (!isActive()) return;
            // The noise of a retro mode runs only while the music plays.
            this._setNoiseOn(true);
            this._tapeSend({ playing: true });
        });
        ['pause', 'ended'].forEach(name => audio.addEventListener(name, () => {
            if (!isActive()) return;
            this._setNoiseOn(false);
            this._tapeSend({ playing: false });
            this._suspendSoon();
        }));

        // Events for the other files: only from the active deck.
        ['timeupdate', 'ended', 'error', 'playing', 'pause', 'emptied', 'loadedmetadata'].forEach(name => audio.addEventListener(name, () => {
            if (!isActive()) return;
            (this.handlers[name] || []).forEach(cb => cb());
        }));
        return deck;
    }

    // Set playback speed from currentSpeedMode.
    // preservesPitch = false means pitch changes with speed (like old tape / nightcore style).
    _applySpeed(audio = this.audio) {
        audio.preservesPitch = false;

        if (this.currentSpeedMode === 'slow') {
            audio.defaultPlaybackRate = this.amounts.slow;
            audio.playbackRate = this.amounts.slow;
        } else if (this.currentSpeedMode === 'fast') {
            audio.defaultPlaybackRate = this.amounts.fast;
            audio.playbackRate = this.amounts.fast;
        } else {
            // normal speed: keep the pitch normal
            audio.preservesPitch = true;
            audio.defaultPlaybackRate = 1.0;
            audio.playbackRate = 1.0;
        }
    }

    // Start playing. If url is given, load this new song first.
    // If url is empty, it just continues the current song (resume).
    // If crossfadeNext() was called and a song plays now, the new song starts on the other deck (crossfade).
    // Returns the Promise from audio.play() (caller can use .catch).
    play(url) {
        clearTimeout(this.suspendTimeout); // we play again, the engine stays awake
        // Always: a suspend() that was just asked for may not show in ctx.state yet.
        this.ctx.resume().catch(() => {});
        if (url) {
            const seconds = this.crossfadePending;
            this.crossfadePending = 0;
            const old = this.decks[this.active];
            if (seconds > 0 && !old.audio.paused && old.audio.src) {
                // Crossfade: the old song keeps playing, the new one starts silent on the other deck.
                this._stopDeck(this.decks[1 - this.active]); // a crossfade before this one may still be running
                this.active = 1 - this.active;
                const next = this.decks[this.active];
                this._setDeckGain(next, 0);
                next.fadeIn = seconds;
                old.audio.loop = false;
                next.audio.loop = this.loopOn;
                this._setSource(next, url);
                this._applySpeed(next.audio);
                return next.audio.play();
            }
            // Normal: stop a crossfade that may be running, the new song is at full level.
            this._stopDeck(this.decks[1 - this.active]);
            this._setDeckGain(old, 1);
            old.fadeIn = 0;
            this.audio.loop = this.loopOn;
            this._setSource(this.decks[this.active], url);
            this._applySpeed();
        }
        return this.audio.play();
    }

    // Pause the music. A running crossfade ends at once (the old song stops).
    pause() {
        this._stopDeck(this.decks[1 - this.active]);
        this._setDeckGain(this.decks[this.active], 1);
        this.audio.pause(); // the 'pause' event lets the engine sleep
    }

    // Stop and forget the song.
    unload() {
        this.pause();
        this.crossfadePending = 0;
        this._clearSource(this.decks[this.active]);
        // Clearing the source drops the 'pause' event, so the engine is put to sleep here too.
        this._setNoiseOn(false);
        this._tapeSend({ playing: false });
        this._suspendSoon();
    }

    // Play if paused, pause if playing. Returns true if music is playing now.
    togglePlay() {
        // .catch: a dead stream link must not give an "Uncaught (in promise)" error.
        // The 'error' event of the audio element handles it (see onError and renderer.js).
        if (this.audio.paused) this.play().catch(() => {});
        else this.pause();
        return !this.audio.paused;
    }

    // ---- Crossfade (see playbackTools.js) ----

    // The next play(url) starts the new song on the other deck and mixes the two songs in "seconds".
    crossfadeNext(seconds) {
        this.crossfadePending = seconds;
    }

    // The new deck gets loud, the other one gets quiet and stops at the end.
    _startCrossfade(newDeck, seconds) {
        const oldDeck = this.decks.find(d => d !== newDeck);
        this._rampDeckGain(newDeck, 0, 1, seconds);
        this._rampDeckGain(oldDeck, oldDeck.gain.gain.value, 0, seconds);
        clearTimeout(oldDeck.stopTimer);
        oldDeck.stopTimer = setTimeout(() => this._stopDeck(oldDeck), seconds * 1000 + 100);
    }

    // Stop a deck that is not active (after or in the middle of a crossfade) and free its stream.
    _stopDeck(deck) {
        if (deck === this.decks[this.active]) return;
        clearTimeout(deck.stopTimer);
        deck.stopTimer = null;
        deck.fadeIn = 0;
        if (deck.audio.src) {
            deck.audio.pause();
            this._clearSource(deck);
        }
    }

    // ---- Source of a deck ----
    // A normal link goes to audio.src. An HLS link (.m3u8, like some radio stations) is not played by Chromium alone,
    // so the hls.js library feeds the <audio> element. The library (about 600 KB) is only loaded the first time an HLS link is played.
    _setSource(deck, url) {
        this._dropHls(deck);
        if (/\.m3u8(\?|#|$)/i.test(url)) {
            if (!AudioManager._Hls) AudioManager._Hls = require('hls.js/dist/hls.min.js');
            const Hls = AudioManager._Hls;
            if (Hls.isSupported()) {
                // Small buffers (less memory), no worker (the page does not allow blob workers), no low latency mode.
                // No subtitles (an audio stream has none, and the page does not allow the fake subtitle file of the library).
                const hls = new Hls({ enableWorker: false, lowLatencyMode: false, maxBufferLength: 20, maxMaxBufferLength: 30, backBufferLength: 5,
                    enableWebVTT: false, enableIMSC1: false, enableCEA708Captions: false });
                deck.hls = hls;
                // A broken stream gives the same 'error' event as a normal link (renderer.js and radio.js try again).
                hls.on(Hls.Events.ERROR, (event, data) => {
                    if (data.fatal && deck.hls === hls) deck.audio.dispatchEvent(new Event('error'));
                });
                // Kral Pop stays on its 64 kbps level: the 128 kbps one crackles.
                // The level is found by its bitrate (the order of the levels is not the same every time). loadLevel = no automatic change.
                if (url.includes('smil:kralpop')) hls.on(Hls.Events.MANIFEST_PARSED, (event, data) => {
                    const low = data.levels.reduce((best, level, i) => level.bitrate < data.levels[best].bitrate ? i : best, 0);
                    hls.startLevel = hls.loadLevel = low;
                });
                hls.attachMedia(deck.audio);
                hls.loadSource(url);
                return;
            }
        }
        deck.audio.src = url;
    }

    _clearSource(deck) {
        this._dropHls(deck);
        deck.audio.removeAttribute('src');
        deck.audio.load();
    }

    _dropHls(deck) {
        if (!deck.hls) return;
        deck.hls.destroy();
        deck.hls = null;
    }

    _setDeckGain(deck, value) {
        this._rampDeckGain(deck, value, value, 0);
    }

    _rampDeckGain(deck, from, to, seconds) {
        const g = deck.gain.gain;
        const now = this.ctx.currentTime;
        g.cancelScheduledValues(now);
        g.setValueAtTime(from, now);
        if (seconds > 0) g.linearRampToValueAtTime(to, now + seconds);
    }

    // ---- Effects (each one has on/off with "active") ----

    // Bass boost: low sounds (under 60 Hz) get louder by amounts.bass dB (15 by default).
    setBass(active) {
        this.bassOn = active;
        this.bassNode.gain.value = active ? this.amounts.bass : 0;
    }

    // mode = 'normal' | 'slow' | 'fast'  (slow = 0.90x, fast = 1.20x)
    setSpeed(mode) {
        this.currentSpeedMode = mode;
        this.decks.forEach(d => this._applySpeed(d.audio));
    }

    // Reverb: amounts.reverb = how loud the echo is (1.5 by default). Bigger number = more reverb.
    setReverb(active) {
        if (active && !this.reverbOn) this.retroShaper.connect(this.convolver);
        else if (!active && this.reverbOn) this.retroShaper.disconnect(this.convolver);
        this.reverbOn = active;
        this.reverbGain.gain.value = active ? this.amounts.reverb : 0;
    }

    // Muffle: lowpass at amounts.muffle Hz (600 by default) = sounds like music from another room.
    // 22000 Hz = off (normal sound).
    setMuffled(active) {
        this.muffleOn = active;
        this.muffleFilter.frequency.value = active ? this.amounts.muffle : 22000;
    }

    // Change the strength of one effect. key = a name in this.amounts. If that effect is ON now, the new value is used at once.
    setAmount(key, value) {
        if (!(key in this.amounts) || !Number.isFinite(value)) return;
        this.amounts[key] = value;
        if (key === 'reverb' && this.reverbOn) this.setReverb(true);
        else if (key === 'bass' && this.bassOn) this.setBass(true);
        else if (key === 'muffle' && this.muffleOn) this.setMuffled(true);
        else if ((key === 'slow' || key === 'fast') && this.currentSpeedMode === key) this.setSpeed(key);
        else if (key === 'panSpeed' && this.panNodes) this.panNodes[0].frequency.value = this._panFrequency();
        else if (key === 'eqLow') this.eqLow.gain.value = value;
        else if (key === 'eqMid') this.eqMid.gain.value = value;
        else if (key === 'eqHigh') this.eqHigh.gain.value = value;
    }

    // ---- Sound modes ----
    // highpass/lowpass = which sounds are cut (Hz). low/high = boost of the bass / highs (dB). trim = level after the boost.
    // drive = how much the wave is made round (warm sound, 0 = none). noiseLevel = how loud the record crackle is (0 = none).
    // wobble = how far the pitch wobble goes (seconds of delay, 0 = none). room = how loud the room echo is (0 = none).
    static get RETRO_MODES() {
        return {
            off:   { highpass: 10,  lowpass: 22000, low: 0,  high: 0, trim: 1,    drive: 0,   noiseLevel: 0,    wobble: 0,      room: 0 },
            radio: { highpass: 450, lowpass: 3800,  low: 0,  high: 0, trim: 1,    drive: 3,   noiseLevel: 0.25, wobble: 0,      room: 0 },
            vinyl: { highpass: 120, lowpass: 5000,  low: 0,  high: 0, trim: 0.6,  drive: 2,   noiseLevel: 1.4,  wobble: 0.0018, room: 0 },
            club:  { highpass: 25,  lowpass: 22000, low: 10, high: 5, trim: 0.55, drive: 1.3, noiseLevel: 0,    wobble: 0,      room: 0.3 }
        };
    }

    // mode = 'off' | 'radio' | 'vinyl' | 'club'. An unknown name = 'off'.
    setRetroMode(mode) {
        const modes = AudioManager.RETRO_MODES;
        if (!modes[mode]) mode = 'off';
        const m = modes[mode];
        this.retroMode = mode;
        const now = this.ctx.currentTime;
        this.retroHighpass.frequency.setTargetAtTime(m.highpass, now, 0.02);
        this.retroLowpass.frequency.setTargetAtTime(m.lowpass, now, 0.02);
        this.modeLow.gain.setTargetAtTime(m.low, now, 0.02);
        this.modeHigh.gain.setTargetAtTime(m.high, now, 0.02);
        this.modeTrim.gain.setTargetAtTime(m.trim, now, 0.02);
        this.retroShaper.curve = this._makeShaperCurve(m.drive);
        this.noiseLevel = m.noiseLevel;
        this._setWobble(m.wobble);
        this.roomGain.gain.setTargetAtTime(m.room, now, 0.02);
        if (m.room && !this.roomOn) this.retroShaper.connect(this.roomDelay);
        else if (!m.room && this.roomOn) this.retroShaper.disconnect(this.roomDelay);
        this.roomOn = !!m.room;
        // The crackle runs only in a mode that has it (so it uses no CPU in the other modes).
        if (!m.noiseLevel && this.noiseSource) {
            this.noiseSource.stop();
            this.noiseSource.disconnect();
            this.noiseSource = null;
        }
        if (m.noiseLevel && !this.noiseSource) {
            if (!this.crackleBuffer) this.crackleBuffer = this._createCrackle(); // made only once
            this.noiseSource = this.ctx.createBufferSource();
            this.noiseSource.buffer = this.crackleBuffer;
            this.noiseSource.loop = true;
            this.noiseSource.connect(this.noiseHighpass);
            this.noiseSource.start();
        }
        this._setNoiseOn(!this.audio.paused);
    }

    // The wave runs only while there is a wobble (no CPU in the other modes).
    _setWobble(depth) {
        this.wowDelay.delayTime.setTargetAtTime(depth * 2, this.ctx.currentTime, 0.02); // the middle of the wobble
        if (!depth && this.wowNodes) {
            this.wowNodes[0].stop();
            this.wowNodes.forEach(node => node.disconnect());
            this.wowNodes = null;
        }
        if (!depth || this.wowNodes) return;
        const wave = this.ctx.createOscillator();
        wave.frequency.value = 0.55; // turns of a 33 rpm record in one second
        const gain = this.ctx.createGain();
        gain.gain.value = depth;
        wave.connect(gain);
        gain.connect(this.wowDelay.delayTime);
        wave.start();
        this.wowNodes = [wave, gain];
    }

    _setNoiseOn(on) {
        this.noiseGain.gain.setTargetAtTime(on ? this.noiseLevel : 0, this.ctx.currentTime, 0.05);
    }

    // The curve of the shaper: x = input level (-1..1), curve value = output level.
    // A soft round top (tanh) with the same peak level as before. drive 0 = no curve = the sound does not change.
    _makeShaperCurve(drive) {
        if (!drive) return null;
        const n = 2048;
        const curve = new Float32Array(n);
        const norm = Math.tanh(drive);
        for (let i = 0; i < n; i++) {
            const x = (i / (n - 1)) * 2 - 1;
            curve[i] = Math.tanh(drive * x) / norm;
        }
        return curve;
    }

    // 6 seconds of record crackle that loops: a very quiet hiss, many tiny "ticks" (dust) and a few louder "pops".
    // Every tick/pop is a very short burst of noise (1-3 ms), not one push in one direction,
    // so it sounds sharp and dry. The highpass on the noise path (noiseHighpass) cuts what is left of the low sound.
    _createCrackle() {
        const rate = this.ctx.sampleRate;
        const length = rate * 6;
        const buffer = this.ctx.createBuffer(2, length, rate);
        for (let ch = 0; ch < 2; ch++) {
            const data = buffer.getChannelData(ch);
            let level = 0;   // level of the tick/pop that sounds now
            let decay = 0;   // how fast it gets quiet
            for (let i = 0; i < length; i++) {
                const r = Math.random();
                if (r < 1.5 / rate) {            // a pop: about 1.5 in a second
                    level = 0.08 + Math.random() * 0.07;
                    decay = 0.93;
                } else if (r < 25 / rate) {      // a tick: about 25 in a second
                    level = 0.015 + Math.random() * 0.03;
                    decay = 0.75;
                }
                data[i] = (Math.random() * 2 - 1) * (0.0015 + level);
                level *= decay;
            }
        }
        return buffer;
    }

    // Level of the songs now (0 = silent, 1 = loudest). Reads only a few ms of sound, so it is cheap.
    getLevel() {
        this.analyser.getFloatTimeDomainData(this.levelData);
        let peak = 0;
        for (let i = 0; i < this.levelData.length; i++) {
            const v = Math.abs(this.levelData[i]);
            if (v > peak) peak = v;
        }
        return peak;
    }

    // 8D audio: sound moves left <-> right slowly (use headphones).
    // A very slow wave (oscillator) moves the left and right volume. It is a part of the audio graph, not a timer:
    // timers run only once a second when the window is minimized or covered, and the sound would jump.
    // It stops by itself when the music is paused (the AudioContext is suspended).
    set8D(active) {
        if (active === !!this.panNodes) return;
        const gains = [this.leftGain.gain, this.rightGain.gain];
        if (!active) {
            this.panNodes[0].stop();
            this.panNodes.forEach(node => node.disconnect());
            this.panNodes = null;
            gains.forEach(gain => { gain.value = 1; }); // normal volume on both sides
            return;
        }
        const wave = this.ctx.createOscillator();
        wave.frequency.value = this._panFrequency();
        this.panNodes = [wave];
        [Math.cos, Math.sin].forEach((side, i) => {
            // The wave (-1..1) is the place of the sound (left..right), the curve gives the volume of one side.
            // 0.15 = minimum volume on a side, so the other ear never gets full silence.
            const shaper = this.ctx.createWaveShaper();
            shaper.curve = Float32Array.from({ length: 257 }, (_, n) => 0.15 + 0.85 * side((n / 256) * (Math.PI / 2)));
            wave.connect(shaper);
            shaper.connect(gains[i]);
            gains[i].value = 0; // the volume comes only from the wave
            this.panNodes.push(shaper);
        });
        wave.start();
    }

    // panSpeed = angle step in 25 ms. Bigger = faster.
    _panFrequency() {
        return this.amounts.panSpeed * 40 / (2 * Math.PI);
    }

    // ---- Basic controls ----

    // val = 0 to 1 (0 = silent, 1 = full). Uses the main gain node, not audio.volume.
    setVolume(val) { this.gainNode.gain.value = val; }

    // ---- Scratch (the record of the BASIC view, views.js) ----
    // The last seconds of the sound are kept. While the record is held, they are played back and forth with the speed
    // of the hand, with some crackle, in place of the song. ON only while the record can be seen.
    // The sound work is done by TapeProcessor (end of this file) on the audio thread.
    // Do not use createScriptProcessor for it: in this Electron it sometimes crashes the page.
    setScratch(on) {
        if (on === this.tapeWanted) return;
        this.tapeWanted = on;
        if (!on) {
            this.scratchRelease();
            if (!this.tape) return;
            this._tapeSend({ stop: true });
            this.gainNode.disconnect(this.tape);
            this.tape.disconnect();
            this.tape = null;
            return;
        }
        // The audio thread loads this same file, only once.
        this.tapeReady = this.tapeReady || this.ctx.audioWorklet.addModule('src/js/audioManager.js');
        this.tapeReady.then(() => {
            if (!this.tapeWanted || this.tape) return;
            this.tape = new AudioWorkletNode(this.ctx, 'tape', { outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
            this.gainNode.connect(this.tape);
            this.tape.connect(this.ctx.destination);
            this._tapeSend({ playing: !this.audio.paused });
        }).catch(error => console.error('Scratch:', error));
    }

    _tapeSend(message) {
        if (this.tape) this.tape.port.postMessage(message);
    }

    scratchGrab() {
        if (!this.tape || this.held) return;
        this.held = true;
        clearTimeout(this.suspendTimeout);
        this.ctx.resume().catch(() => {});
        this._tapeSend({ grab: true, volume: this.gainNode.gain.value });
        this.outGain.gain.value = 0;
    }

    // seconds = how far the record was turned since it was grabbed (minus = back).
    scratchMove(seconds) {
        if (this.held) this._tapeSend({ move: seconds, volume: this.gainNode.gain.value });
    }

    scratchRelease() {
        if (!this.held) return;
        this.held = false;
        this._tapeSend({ release: true });
        this.outGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02);
        if (this.audio.paused) this._suspendSoon();
    }

    // true = repeat the same song
    setLoop(active) {
        this.loopOn = active;
        this.audio.loop = active;
    }

    // Seek by percent (0-100). Used by the progress bar.
    setTime(percent) {
        if (this.audio.duration) {
            this.audio.currentTime = (percent / 100) * this.audio.duration;
        }
    }

    // ---- Event callbacks (only from the active deck) ----
    // onTimeUpdate / onEnded / onError: ONE callback each (a new one replaces the old one), used by renderer.js.
    // on(name, callback): more callbacks, for 'playing' and 'loadedmetadata' too.

    // callback(currentTime, duration) is called many times while the song plays
    onTimeUpdate(callback) {
        this.handlers.timeupdate = [() => {
            if (this.audio.duration) callback(this.audio.currentTime, this.audio.duration);
        }];
    }

    // callback is called when the song finishes (usually play next song here)
    onEnded(callback) {
        this.handlers.ended = [callback];
    }

    // callback is called when the song cannot load or stops with an error
    // (for example an old YouTube link that does not work any more).
    onError(callback) {
        this.handlers.error = [callback];
    }

    on(name, callback) {
        if (!this.handlers[name]) this.handlers[name] = [];
        this.handlers[name].push(callback);
    }


    // ---- Read-only getters (short way to read audio element values) ----
    get duration() { return this.audio.duration; }
    get currentTime() { return this.audio.currentTime; }
    get paused() { return this.audio.paused; }
    get isPlaying() { return !this.audio.paused; }
    get src() { return this.audio.src; }

    set currentTime(val) { this.audio.currentTime = val; }

    // Make the impulse for reverb: 2 seconds of random noise that gets quiet slowly.
    // This is a simple fake room sound. Change "length" for longer/shorter reverb,
    // change the 2.0 in Math.pow for faster/slower fade out.
    _createImpulse() {
        const rate = this.ctx.sampleRate;
        const length = rate * 2.0; // 2 seconds
        const impulse = this.ctx.createBuffer(2, length, rate);
        const left = impulse.getChannelData(0);
        const right = impulse.getChannelData(1);
        for (let i = 0; i < length; i++) {
            const decay = Math.pow(1 - i / length, 2.0); // 1 at start -> 0 at end
            left[i] = (Math.random() * 2 - 1) * decay;
            right[i] = (Math.random() * 2 - 1) * decay;
        }
        this.convolver.buffer = impulse;
    }
}

// The audio thread also loads this file (see setScratch), there registerProcessor exists.
if (typeof registerProcessor === 'function') {
    // Keeps the last 6 seconds of the sound and plays them with the speed of the hand.
    class TapeProcessor extends AudioWorkletProcessor {
        constructor() {
            super();
            this.left = new Float32Array(sampleRate * 6);
            this.right = new Float32Array(sampleRate * 6);
            this.write = 0;
            this.alive = true;
            this.playing = false;
            this.held = false;
            this.port.onmessage = ({ data }) => {
                if ('playing' in data) this.playing = data.playing;
                if ('volume' in data) this.volume = data.volume;
                if (data.stop) this.alive = false;
                if (data.release) this.held = false;
                if (data.grab) {
                    // Start one second back, so the hand can also go forward.
                    this.start = this.pos = this.target = Math.max(0, this.write - sampleRate);
                    this.held = true;
                }
                if ('move' in data && this.held) {
                    const oldest = Math.max(0, this.write - this.left.length + 1);
                    const newest = Math.max(oldest, this.write - 2);
                    this.target = Math.min(newest, Math.max(oldest, this.start + data.move * sampleRate));
                }
            };
        }

        // Called for every 128 samples. The output is silent until the record is held.
        process([input], [output]) {
            const size = this.left.length;
            if (!this.held) {
                // Silence of a paused song must not push the song out of the memory.
                if (this.playing && input.length) {
                    const right = input[1] || input[0];
                    for (let i = 0; i < right.length; i++) {
                        this.left[this.write % size] = input[0][i];
                        this.right[this.write % size] = right[i];
                        this.write++;
                    }
                }
                return this.alive;
            }
            const [outLeft, outRight] = output;
            for (let i = 0; i < outLeft.length; i++) {
                const step = (this.target - this.pos) * 0.0009; // follows the hand, without jumps
                this.pos += step;
                const speed = Math.abs(step); // 1 = the normal speed of the song
                const whole = Math.floor(this.pos);
                const part = this.pos - whole;
                const a = whole % size;
                const b = (whole + 1) % size;
                const level = Math.min(1, speed * 2); // a record that does not move is silent
                const tick = Math.random() < 0.002 ? 0.3 : 0.02; // crackle: a soft hiss and some sharp ticks
                const crackle = (Math.random() * 2 - 1) * tick * Math.min(1, speed) * this.volume;
                outLeft[i] = (this.left[a] + (this.left[b] - this.left[a]) * part) * level + crackle;
                outRight[i] = (this.right[a] + (this.right[b] - this.right[a]) * part) * level + crackle;
            }
            return this.alive;
        }
    }
    registerProcessor('tape', TapeProcessor);
} else {
    module.exports = AudioManager;
}
