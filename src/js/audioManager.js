// audioManager.js
// Runs in the renderer process (it uses window.AudioContext, so it needs the browser side of Electron).
// This class controls the music: play/pause, volume, loop, seek and all audio effects.
// The effects use the Web Audio API. Signal flow is explained in the constructor.
// Used by: renderer.js (creates one AudioManager and calls the methods below).

class AudioManager {
    constructor() {
        // AudioContext = main object of Web Audio API. webkit one is only for old browsers.
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioContext();

        // Normal HTML Audio element. This one really plays the file/stream.
        this.audio = new Audio();
        // anonymous = needed so Web Audio can read a stream from another domain (YouTube stream etc.)
        this.audio.crossOrigin = "anonymous";

        // ---- Create all the audio nodes (like small boxes that change the sound) ----
        this.source = this.ctx.createMediaElementSource(this.audio); // takes sound from the <audio> element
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

        // ---- Connect the nodes ----
        // Main path (dry sound):
        // source -> bass -> muffle -> splitter -> left/right gain -> merger -> main volume -> speakers
        this.source.connect(this.bassNode);
        this.bassNode.connect(this.muffleFilter);
        this.muffleFilter.connect(this.splitter);
        this.splitter.connect(this.leftGain, 0);
        this.splitter.connect(this.rightGain, 1);
        this.leftGain.connect(this.merger, 0, 0);
        this.rightGain.connect(this.merger, 0, 1);
        this.merger.connect(this.gainNode);
        this.gainNode.connect(this.ctx.destination);

        // Reverb path (side path, comes from source directly):
        // source -> convolver -> reverbGain -> main volume
        // Note: reverb does NOT go through bass/muffle, it takes the original sound.
        this.source.connect(this.convolver);
        this.convolver.connect(this.reverbGain);
        this.reverbGain.connect(this.gainNode);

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
        this.amounts = { reverb: 1.5, bass: 15, slow: 0.90, fast: 1.20, panSpeed: 0.015, muffle: 600 };
        // Which effects are ON now (needed to apply a new strength at once).
        this.reverbOn = false;
        this.bassOn = false;
        this.muffleOn = false;

        this.panInterval = null;     // timer id for the 8D effect
        this.panOn = false;          // 8D is ON (the timer runs only while music plays, see below)
        this.panAngle = 0;           // where the 8D sound is now (kept, so it goes on from the same place after a pause)
        this.suspendTimeout = null;  // timer id for auto-suspend after pause (save CPU)
        this.currentSpeedMode = 'normal'; // 'normal' | 'slow' | 'fast'

        // Browser sometimes resets playbackRate when a new song loads,
        // so we set the speed again on these events.
        this.audio.addEventListener('loadedmetadata', () => this._applySpeed());
        this.audio.addEventListener('canplay', () => this._applySpeed());
        this.audio.addEventListener('play', () => this._applySpeed());
        this.audio.addEventListener('playing', () => this._applySpeed());
        // The 8D timer runs only while the music plays (no CPU work when paused or when the song ended).
        this.audio.addEventListener('playing', () => { if (this.panOn) this._start8DTimer(); });
        this.audio.addEventListener('pause', () => this._stop8DTimer());
        this.audio.addEventListener('ended', () => this._stop8DTimer());
        // If something changes the rate to a wrong value, put it back.
        this.audio.addEventListener('ratechange', () => {
            if (this.currentSpeedMode === 'slow' && this.audio.playbackRate !== this.amounts.slow) {
                this._applySpeed();
            } else if (this.currentSpeedMode === 'fast' && this.audio.playbackRate !== this.amounts.fast) {
                this._applySpeed();
            }
        });
    }

    // Set playback speed from currentSpeedMode.
    // preservesPitch = false means pitch changes with speed (like old tape / nightcore style).
    _applySpeed() {
        this.audio.preservesPitch = false;
        this.audio.mozPreservesPitch = false;
        this.audio.webkitPreservesPitch = false;

        if (this.currentSpeedMode === 'slow') {
            this.audio.defaultPlaybackRate = this.amounts.slow;
            this.audio.playbackRate = this.amounts.slow;
        } else if (this.currentSpeedMode === 'fast') {
            this.audio.defaultPlaybackRate = this.amounts.fast;
            this.audio.playbackRate = this.amounts.fast;
        } else {
            // normal speed: keep the pitch normal
            this.audio.preservesPitch = true;
            this.audio.defaultPlaybackRate = 1.0;
            this.audio.playbackRate = 1.0;
        }
    }

    // Start playing. If url is given, load this new song first.
    // If url is empty, it just continues the current song (resume).
    // Returns the Promise from audio.play() (caller can use .catch).
    play(url) {
        // cancel the "suspend after pause" timer, because we play again
        if (this.suspendTimeout) {
            clearTimeout(this.suspendTimeout);
            this.suspendTimeout = null;
        }
        // Browser can suspend the AudioContext, so wake it up
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        if (url) {
            this.audio.src = url;
            this._applySpeed();
        }
        return this.audio.play();
    }

    // Pause the music. After 2.5 seconds, suspend the AudioContext to save CPU/battery.
    pause() {
        this.audio.pause();
        if (this.suspendTimeout) clearTimeout(this.suspendTimeout);
        this.suspendTimeout = setTimeout(() => {
            if (this.audio.paused && this.ctx.state === 'running') {
                this.ctx.suspend().catch(() => {});
            }
        }, 2500);
    }

    // Play if paused, pause if playing. Returns true if music is playing now.
    togglePlay() {
        // .catch: a dead stream link must not give an "Uncaught (in promise)" error.
        // The 'error' event of the audio element handles it (see onError and renderer.js).
        if (this.audio.paused) this.play().catch(() => {});
        else this.pause();
        return !this.audio.paused;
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
        this._applySpeed();
    }

    // Reverb: amounts.reverb = how loud the echo is (1.5 by default). Bigger number = more reverb.
    setReverb(active) {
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
    // (8D reads panSpeed on every tick, so it needs nothing more here.)
    setAmount(key, value) {
        if (!(key in this.amounts) || !Number.isFinite(value)) return;
        this.amounts[key] = value;
        if (key === 'reverb' && this.reverbOn) this.setReverb(true);
        else if (key === 'bass' && this.bassOn) this.setBass(true);
        else if (key === 'muffle' && this.muffleOn) this.setMuffled(true);
        else if ((key === 'slow' || key === 'fast') && this.currentSpeedMode === key) this._applySpeed();
    }

    // 8D audio: sound moves left <-> right slowly (use headphones).
    // We change left and right volume with a timer (every 25 ms). The timer runs only while the music plays.
    set8D(active) {
        this.panOn = active;
        this._stop8DTimer();

        if (active) {
            this.panAngle = 0;
            if (!this.audio.paused) this._start8DTimer();
        } else {
            // effect off: go back to normal volume on both sides
            const now = this.ctx.currentTime;
            this.leftGain.gain.setTargetAtTime(1, now, 0.03);
            this.rightGain.gain.setTargetAtTime(1, now, 0.03);
        }
    }

    // Start the 8D timer (only one timer at a time).
    _start8DTimer() {
        if (this.panInterval) return;
        this.panInterval = setInterval(() => {
            this.panAngle += this.amounts.panSpeed; // speed of moving. Bigger = faster (0.015 by default)
            const pos = (Math.sin(this.panAngle) + 1) / 2; // goes between 0 (left) and 1 (right)
            const now = this.ctx.currentTime;
            // 0.15 = minimum volume on a side, so the other ear never gets full silence
            const lVal = 0.15 + 0.85 * Math.cos(pos * (Math.PI / 2));
            const rVal = 0.15 + 0.85 * Math.sin(pos * (Math.PI / 2));
            // setTargetAtTime = smooth change (no clicking sound)
            this.leftGain.gain.setTargetAtTime(lVal, now, 0.03);
            this.rightGain.gain.setTargetAtTime(rVal, now, 0.03);
        }, 25);
    }

    _stop8DTimer() {
        if (this.panInterval) {
            clearInterval(this.panInterval);
            this.panInterval = null;
        }
    }

    // ---- Basic controls ----

    // val = 0 to 1 (0 = silent, 1 = full). Uses the main gain node, not audio.volume.
    setVolume(val) { this.gainNode.gain.value = val; }

    // true = repeat the same song
    setLoop(active) { this.audio.loop = active; }

    // Seek by percent (0-100). Used by the progress bar.
    setTime(percent) {
        if (this.audio.duration) {
            this.audio.currentTime = (percent / 100) * this.audio.duration;
        }
    }

    // ---- Event callbacks (renderer.js gives a function, we call it) ----
    // Note: we use "on..." properties, so only ONE callback per event (new one replaces old one).

    // callback(currentTime, duration) is called many times while the song plays
    onTimeUpdate(callback) {
        this.audio.ontimeupdate = () => {
            if (this.audio.duration) {
                callback(this.audio.currentTime, this.audio.duration);
            }
        };
    }

    // callback is called when the song finishes (usually play next song here)
    onEnded(callback) {
        this.audio.onended = callback;
    }

    // callback is called when the song cannot load or stops with an error
    // (for example an old YouTube link that does not work any more).
    onError(callback) {
        this.audio.onerror = callback;
    }


    // ---- Read-only getters (short way to read audio element values) ----
    get duration() { return this.audio.duration; }
    get currentTime() { return this.audio.currentTime; }
    get paused() { return this.audio.paused; }
    get isPlaying() { return !this.audio.paused; }
    get src() { return this.audio.src; }

    // Set the time in seconds directly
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

module.exports = AudioManager;
