// ===================================================================
// settings.js = the settings panel (opens on the right, like the playlist panel).
// This is a normal script (not a module), loaded after renderer.js, so it can use
// the names from renderer.js: el, ipcRenderer, player, formatTime, isPlaylistOpen, playlistResizeTimeout
// (and updatePipPlayIcon from miniPlayer.js, only when the sleep timer ends; queue is used by the sleep timer too).
// Only one panel (playlists or settings) is open at a time.
// Pages: VISUAL (theme, buttons, game, UI size),
// AUDIO (effect strength, equalizer, sound mode, crossfade, end silence, A-B loop), APP (yt-dlp update, sleep timer, app version at the bottom).
// ===================================================================

const settingsSidebar = document.getElementById('settings-sidebar');
const settingsToggleBtn = document.getElementById('settings-toggle-btn');
const settingsTabs = document.querySelectorAll('.settings-tab');
const settingsPages = document.querySelectorAll('.settings-page');

// Window width (base size) when the settings panel is open. Panel is 210px wide in the CSS: 326 + 210 + 9 = 545.
const SETTINGS_WINDOW_WIDTH = 545;

let isSettingsOpen = false;
let settingsResizeTimeout = null;

// Close the settings panel. skipResize = true when another panel opens right after (window stays wide).
function closeSettingsPanel(skipResize = false) {
    if (!isSettingsOpen) return;
    isSettingsOpen = false;
    settingsSidebar.classList.remove('active');
    clearTimeout(settingsResizeTimeout);
    if (skipResize) return;
    // Wait for the CSS animation (300 ms) before making the window smaller.
    settingsResizeTimeout = setTimeout(() => {
        if (!isSettingsOpen && !isPlaylistOpen) ipcRenderer.send('resize-window', 340, 545);
    }, 300);
}

function openSettingsPanel() {
    clearTimeout(settingsResizeTimeout);
    clearTimeout(playlistResizeTimeout);
    // If the playlist panel is open, it slides back and the settings panel replaces it.
    if (isPlaylistOpen) {
        isPlaylistOpen = false;
        el.playlistSidebar.classList.remove('active');
    }
    ipcRenderer.send('resize-window', SETTINGS_WINDOW_WIDTH, 545);
    isSettingsOpen = true;
    settingsSidebar.classList.add('active');
}

settingsToggleBtn.onclick = () => {
    if (isSettingsOpen) closeSettingsPanel();
    else openSettingsPanel();
};

// Arrow left of the tabs: close the panel.
document.getElementById('settings-close-btn').onclick = () => closeSettingsPanel();

// Tabs: show the page that matches data-page.
// The APP page asks yt-dlp for its version only when the page is opened (running yt-dlp at every start costs time).
settingsTabs.forEach(tab => {
    tab.onclick = () => {
        settingsTabs.forEach(t => t.classList.toggle('active', t === tab));
        settingsPages.forEach(page => {
            page.style.display = page.id === 'settings-page-' + tab.dataset.page ? '' : 'none';
        });
        if (tab.dataset.page === 'app') {
            showYtDlpVersion();
            checkAppVersion();
        }
    };
});

// Theme page: mark the chosen color dot. renderer.js already changes and saves the theme on click.
const settingsThemeDots = document.querySelectorAll('.settings-page .theme-dot');
function markSelectedTheme() {
    const saved = localStorage.getItem('pixel_theme') || 'default';
    settingsThemeDots.forEach(dot => dot.classList.toggle('selected', dot.dataset.theme === saved));
}
settingsThemeDots.forEach(dot => dot.addEventListener('click', markSelectedTheme));
markSelectedTheme();

// ---- Audio page: one slider for each effect strength, and the equalizer ----
// The effect buttons (REVERB, BASS...) still turn the effects on and off. These sliders only change how strong they are.
// The equalizer (LOW, MID, HIGH) is always on: 0 dB = no change.
// key = name in player.amounts (audioManager.js). show = how the value is written next to the slider.
// section = a title is put before this slider. Every section has its own RESET button under it,
// so resetting the effects does not change the equalizer (and the other way). RESET sets the sliders back to "def".
const showDb = v => (v > 0 ? '+' : '') + v + ' dB';
const AUDIO_SETTINGS = [
    { key: 'reverb',   label: 'REVERB',     min: 0.5,   max: 3,    step: 0.1,   def: 1.5,   show: v => v.toFixed(1) },
    { key: 'bass',     label: 'BASS',       min: 5,     max: 25,   step: 1,     def: 15,    show: v => v + ' dB' },
    { key: 'muffle',   label: 'MUFFLE',     min: 300,   max: 1500, step: 50,    def: 600,   show: v => v + ' Hz' },
    { key: 'slow',     label: 'SLOW SPEED', min: 0.7,   max: 0.95, step: 0.01,  def: 0.9,   show: v => v.toFixed(2) + 'x' },
    { key: 'fast',     label: 'FAST SPEED', min: 1.05,  max: 1.5,  step: 0.01,  def: 1.2,   show: v => v.toFixed(2) + 'x' },
    { key: 'panSpeed', label: '8D SPEED',   min: 0.0075, max: 0.0375, step: 0.00075, def: 0.015, show: v => Math.round(v / 0.015 * 100) + '%' },
    { key: 'eqLow',    label: 'LOW',        min: -12,   max: 12,   step: 1,     def: 0,     show: showDb, section: 'EQUALIZER' },
    { key: 'eqMid',    label: 'MID',        min: -12,   max: 12,   step: 1,     def: 0,     show: showDb },
    { key: 'eqHigh',   label: 'HIGH',       min: -12,   max: 12,   step: 1,     def: 0,     show: showDb }
];
const AUDIO_STORAGE_KEY = 'pixel_audio_amounts';

// Read the saved values. If the saved text is broken or a number is out of range, use the default for that one.
function loadAudioAmounts() {
    let saved = {};
    try {
        const parsed = JSON.parse(localStorage.getItem(AUDIO_STORAGE_KEY));
        if (parsed && typeof parsed === 'object') saved = parsed;
    } catch (e) {
        saved = {};
    }
    const result = {};
    AUDIO_SETTINGS.forEach(s => {
        const v = Number(saved[s.key]);
        result[s.key] = Number.isFinite(v) && v >= s.min && v <= s.max ? v : s.def;
    });
    return result;
}

const audioAmounts = loadAudioAmounts();
const audioSliderRows = {};

function saveAudioAmounts() {
    localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify(audioAmounts));
}

function setAudioAmount(setting, value) {
    audioAmounts[setting.key] = value;
    player.setAmount(setting.key, value);
    audioSliderRows[setting.key].value.textContent = setting.show(value);
}

// RESET button for some sliders (one section).
function addAudioResetButton(page, settings) {
    const resetBtn = document.createElement('button');
    resetBtn.className = 'settings-reset-btn';
    resetBtn.textContent = 'RESET';
    resetBtn.onclick = () => {
        settings.forEach(setting => {
            audioSliderRows[setting.key].slider.value = setting.def;
            setAudioAmount(setting, setting.def);
        });
        saveAudioAmounts();
    };
    page.appendChild(resetBtn);
}

(function buildAudioPage() {
    const page = document.getElementById('settings-page-audio');

    const title = document.createElement('div');
    title.className = 'settings-title';
    title.textContent = 'EFFECT STRENGTH';
    page.appendChild(title);

    let sectionSettings = []; // the sliders of the section that is being built
    AUDIO_SETTINGS.forEach(setting => {
        if (setting.section) {
            addAudioResetButton(page, sectionSettings);
            sectionSettings = [];
            const sectionTitle = document.createElement('div');
            sectionTitle.className = 'settings-title settings-title-spaced';
            sectionTitle.textContent = setting.section;
            page.appendChild(sectionTitle);
        }
        const row = document.createElement('div');
        row.className = 'audio-row';

        const head = document.createElement('div');
        head.className = 'audio-row-head';
        const name = document.createElement('span');
        name.textContent = setting.label;
        const value = document.createElement('span');
        value.className = 'audio-row-value';
        head.appendChild(name);
        head.appendChild(value);

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = setting.min;
        slider.max = setting.max;
        slider.step = setting.step;
        slider.value = audioAmounts[setting.key];
        slider.oninput = () => setAudioAmount(setting, Number(slider.value));
        slider.onchange = saveAudioAmounts;

        row.appendChild(head);
        row.appendChild(slider);
        page.appendChild(row);
        audioSliderRows[setting.key] = { slider, value };
        sectionSettings.push(setting);

        // Use the saved value now (the audio player starts with the defaults).
        setAudioAmount(setting, audioAmounts[setting.key]);
    });

    addAudioResetButton(page, sectionSettings);
})();

// A title + a row of choice buttons. options = [[value, label], ...]. The button of "current" is marked.
// onPick(value) runs on a click. spaced = more space above the title. wrap = 2 buttons per line.
function buildChoiceRow(page, titleText, options, current, onPick, spaced = false, wrap = false) {
    const title = document.createElement('div');
    title.className = 'settings-title' + (spaced ? ' settings-title-spaced' : '');
    title.textContent = titleText;
    page.appendChild(title);
    const row = document.createElement('div');
    row.className = 'settings-choice' + (wrap ? ' settings-choice-wrap' : '');
    const buttons = options.map(([value, label]) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.onclick = () => {
            mark(value);
            onPick(value);
        };
        row.appendChild(b);
        return { b, value };
    });
    const mark = (value) => buttons.forEach(x => x.b.classList.toggle('selected', x.value === value));
    mark(current);
    page.appendChild(row);
}

// ---- Audio page: sound mode, crossfade, end silence ----
// Sound mode = a retro sound (audioManager.js, setRetroMode). Crossfade and end silence are in playbackTools.js.
(function buildPlaybackOptions() {
    const page = document.getElementById('settings-page-audio');

    const savedMode = localStorage.getItem('pixel_sound_mode') || 'off';
    player.setRetroMode(savedMode);
    buildChoiceRow(page, 'SOUND MODE', [['off', 'OFF'], ['radio', 'RADIO'], ['vinyl', 'VINYL'], ['club', 'CLUB']], player.retroMode, (mode) => {
        player.setRetroMode(mode);
        localStorage.setItem('pixel_sound_mode', mode);
    }, true, true);

    if (![0, 3, 5].includes(crossfadeSeconds)) setCrossfade(0);
    buildChoiceRow(page, 'CROSSFADE', [[0, 'OFF'], [3, '3S'], [5, '5S']], crossfadeSeconds, setCrossfade);

    buildChoiceRow(page, 'SKIP END SILENCE', [[true, 'ON'], [false, 'OFF']], skipEndSilence, setSkipEndSilence);

    // A-B loop (playbackTools.js): show the button, and if the part plays once (then the next song) or always.
    buildChoiceRow(page, 'A-B LOOP BUTTON', [[true, 'ON'], [false, 'OFF']], abButtonOn, setAbButtonOn);
    if (![0, 1].includes(abRepeatTarget)) setAbRepeat(0);
    buildChoiceRow(page, 'A-B REPEAT', [[1, 'ONCE'], [0, 'ALWAYS']], abRepeatTarget, setAbRepeat);
})();

// ---- App page: yt-dlp (at the top of the page) ----
// yt-dlp gets the audio of the YouTube songs. When YouTube changes something, old yt-dlp versions stop working.
// main.js updates it by itself once a day. The UPDATE button does the same at once (when songs do not play).
let ytDlpVersionText = null;
let ytDlpStatusText = null;
let ytDlpUpdateBtn = null;
let ytDlpVersionLoaded = false;

async function showYtDlpVersion() {
    if (ytDlpVersionLoaded) return;
    ytDlpVersionLoaded = true;
    ytDlpVersionText.textContent = 'VERSION: ...';
    let version = null;
    try { version = await ipcRenderer.invoke('ytdlp-version'); } catch (e) { }
    ytDlpVersionText.textContent = 'VERSION: ' + (version || 'NOT FOUND');
}

async function runYtDlpUpdate() {
    ytDlpUpdateBtn.disabled = true;
    ytDlpUpdateBtn.textContent = 'UPDATING...';
    ytDlpStatusText.textContent = '';
    let result = null;
    try { result = await ipcRenderer.invoke('ytdlp-update'); } catch (e) { }
    ytDlpUpdateBtn.disabled = false;
    ytDlpUpdateBtn.textContent = 'UPDATE YT-DLP';
    if (result && result.version) ytDlpVersionText.textContent = 'VERSION: ' + result.version;
    if (result && result.success) {
        ytDlpStatusText.textContent = result.status === 'updated' ? 'UPDATED!' : 'ALREADY THE NEWEST VERSION.';
    } else {
        ytDlpStatusText.textContent = (result && result.error) || 'Update failed.';
    }
}

(function buildAppPage() {
    const page = document.getElementById('settings-page-app');

    const title = document.createElement('div');
    title.className = 'settings-title';
    title.textContent = 'YT-DLP';
    page.appendChild(title);

    const info = document.createElement('div');
    info.className = 'settings-info';
    info.textContent = 'Plays the YouTube songs. Update it when songs do not start.';
    page.appendChild(info);

    ytDlpVersionText = document.createElement('div');
    ytDlpVersionText.className = 'settings-info settings-info-tight';
    ytDlpVersionText.textContent = 'VERSION: ...';
    page.appendChild(ytDlpVersionText);

    ytDlpUpdateBtn = document.createElement('button');
    ytDlpUpdateBtn.className = 'settings-reset-btn settings-btn-blue';
    ytDlpUpdateBtn.textContent = 'UPDATE YT-DLP';
    ytDlpUpdateBtn.onclick = runYtDlpUpdate;
    page.appendChild(ytDlpUpdateBtn);

    ytDlpStatusText = document.createElement('div');
    ytDlpStatusText.className = 'settings-status ytdlp-status';
    page.appendChild(ytDlpStatusText);
})();

// ---- Visual page: button style (classic or retro) ----
// The choice is saved. CSS reads data-buttons on <html> (classic = no attribute).
const buttonStyleButtons = document.querySelectorAll('#button-style-choice button');

function applyButtonStyle(style) {
    if (style === 'retro') document.documentElement.setAttribute('data-buttons', 'retro');
    else document.documentElement.removeAttribute('data-buttons');
    buttonStyleButtons.forEach(b => b.classList.toggle('selected', b.dataset.style === style));
}

buttonStyleButtons.forEach(b => {
    b.onclick = () => {
        applyButtonStyle(b.dataset.style);
        localStorage.setItem('pixel_button_style', b.dataset.style);
    };
});
applyButtonStyle(localStorage.getItem('pixel_button_style') === 'retro' ? 'retro' : 'classic');

// ---- Visual page: basketball game on/off ----
// OFF = the game loop is stopped (saves CPU) and the app icon is shown instead (CSS: data-game="off" on <html>).
// window.gameFrozen is read by game.js, so the loop does not start again by itself (for example after the Mini Player).
const gameToggleButtons = document.querySelectorAll('#game-toggle-choice button');

function applyGameSetting(mode) {
    const off = mode === 'off';
    window.gameFrozen = off;
    if (off) {
        document.documentElement.setAttribute('data-game', 'off');
        if (window.pauseGameLoop) window.pauseGameLoop();
    } else {
        document.documentElement.removeAttribute('data-game');
        if (window.resumeGameLoop && !window.isPipActive) window.resumeGameLoop();
    }
    gameToggleButtons.forEach(b => b.classList.toggle('selected', b.dataset.game === mode));
}

gameToggleButtons.forEach(b => {
    b.onclick = () => {
        applyGameSetting(b.dataset.game);
        localStorage.setItem('pixel_game', b.dataset.game);
    };
});
applyGameSetting(localStorage.getItem('pixel_game') === 'off' ? 'off' : 'on');

// ---- Visual page: game screen color ----
// GREY is the normal look. The last dot opens the color window of Windows. game.js picks the colors of the
// score, net, board and bubbles, so they can be seen on every background.
const gameColorDots = document.querySelectorAll('#game-color-choice .game-color-dot');
const gameColorInput = document.getElementById('game-color-input');

// value = 'default' or '#rrggbb'
function applyGameColor(value) {
    const color = /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : 'default';
    window.setGameColor(color);
    let preset = false;
    gameColorDots.forEach(dot => {
        const selected = dot.dataset.color === color;
        if (selected) preset = true;
        dot.classList.toggle('selected', selected);
    });
    gameColorInput.classList.toggle('selected', !preset);
    if (color !== 'default') gameColorInput.value = color;
}

function saveGameColor(value) {
    applyGameColor(value);
    localStorage.setItem('pixel_game_color', value);
}

gameColorDots.forEach(dot => {
    dot.style.background = dot.dataset.color === 'default' ? '#c6c6c6' : dot.dataset.color;
    dot.onclick = () => saveGameColor(dot.dataset.color);
});
gameColorInput.oninput = () => saveGameColor(gameColorInput.value);
applyGameColor(localStorage.getItem('pixel_game_color') || 'default');

// ---- Visual page: UI size ----
// - and + change the size by 5% (from 85% to 115%). main.js keeps the choice and changes the window size and the zoom.
const UI_SCALE_STEP_MIN = 85;
const UI_SCALE_STEP_MAX = 115;
const scaleMinusBtn = document.getElementById('ui-scale-minus');
const scalePlusBtn = document.getElementById('ui-scale-plus');
const scaleValueText = document.getElementById('ui-scale-value');

// Percent is a whole number (100 = 100%). We send it to main.js divided by 100.
let uiScalePercent = Math.round(ipcRenderer.sendSync('get-ui-scale-pref') * 100);
if (!Number.isFinite(uiScalePercent)) uiScalePercent = 100;

function showScalePercent() {
    scaleValueText.textContent = uiScalePercent + '%';
    scaleMinusBtn.disabled = uiScalePercent <= UI_SCALE_STEP_MIN;
    scalePlusBtn.disabled = uiScalePercent >= UI_SCALE_STEP_MAX;
}

function changeScalePercent(delta) {
    const next = Math.min(UI_SCALE_STEP_MAX, Math.max(UI_SCALE_STEP_MIN, uiScalePercent + delta));
    if (next === uiScalePercent) return;
    uiScalePercent = next;
    showScalePercent();
    ipcRenderer.send('set-ui-scale-pref', uiScalePercent / 100);
}

scaleMinusBtn.onclick = () => changeScalePercent(-5);
scalePlusBtn.onclick = () => changeScalePercent(5);
showScalePercent();

// ---- App page: sleep timer (under yt-dlp) ----
// OFF / 15 / 30 / 60 minutes. When the time is over, the music fades out in 5 seconds and pauses.
// The fade only uses player.setVolume, so the volume slider does not move. After the pause the slider volume is set again.
// END SONG / END QUEUE: no fade, the music stops when this song (or the last song of the queue) is over.
// playbackTools.js asks sleepStopsNow() at the end of every song.
const SLEEP_CHOICES = [0, 15, 30, 60];
const SLEEP_FADE_MS = 5000;
let sleepEndTime = 0;    // Date.now() value when the music stops (0 = the timer is off)
let sleepTicker = null;  // updates the text and checks the time, once per second
let sleepAtEnd = null;   // 'song' | 'queue' | null
let sleepButtons = [];
let sleepStatusText = null;

// choice = minutes (0 = off), 'song' or 'queue'. Only one choice is active.
function setSleepTimer(choice) {
    clearInterval(sleepTicker);
    sleepTicker = null;
    sleepAtEnd = typeof choice === 'string' ? choice : null;
    sleepEndTime = choice > 0 ? Date.now() + choice * 60000 : 0;
    sleepButtons.forEach(b => b.classList.toggle('selected', b.dataset.sleep === String(choice)));
    // A song with LOOP on never ends, so END SONG / END QUEUE turn LOOP off.
    if (sleepAtEnd && el.loop.classList.contains('active')) el.loop.click();
    if (sleepEndTime) sleepTicker = setInterval(sleepTick, 1000);
    sleepTick();
}

// Should the music stop when the song that plays now is over?
function sleepStopsNow() {
    return sleepAtEnd === 'song' || (sleepAtEnd === 'queue' && queue.length === 0);
}

function stopForSleep() {
    setSleepTimer(0);
    player.pause();
    el.playBtn.innerText = '▶';
    updatePipPlayIcon(false);
}

function sleepTick() {
    if (!sleepEndTime) {
        if (sleepAtEnd === 'song') sleepStatusText.textContent = 'STOPS AFTER THIS SONG';
        else if (sleepAtEnd === 'queue') sleepStatusText.textContent = 'STOPS AFTER THE QUEUE';
        else sleepStatusText.textContent = '';
        return;
    }
    const left = sleepEndTime - Date.now();
    if (left <= 0) {
        setSleepTimer(0);
        fadeOutAndPause();
        return;
    }
    sleepStatusText.textContent = 'STOPS IN ' + formatTime(Math.ceil(left / 1000));
}

function fadeOutAndPause() {
    if (!player.isPlaying) return;
    const startVolume = el.vol.value / 100;
    const start = Date.now();
    const fade = setInterval(() => {
        const progress = (Date.now() - start) / SLEEP_FADE_MS;
        // The user paused by hand during the fade: stop the fade, give the volume back.
        if (progress >= 1 || !player.isPlaying) {
            clearInterval(fade);
            if (player.isPlaying) {
                player.pause();
                el.playBtn.innerText = '▶';
                updatePipPlayIcon(false);
            }
            player.setVolume(el.vol.value / 100);
            return;
        }
        player.setVolume(startVolume * (1 - progress));
    }, 100);
}

(function buildSleepTimer() {
    const page = document.getElementById('settings-page-app');

    const title = document.createElement('div');
    title.className = 'settings-title settings-title-spaced settings-red';
    title.textContent = 'SLEEP TIMER';
    page.appendChild(title);

    const choice = document.createElement('div');
    choice.className = 'settings-choice settings-choice-tight settings-red';
    SLEEP_CHOICES.forEach(minutes => {
        const b = document.createElement('button');
        b.dataset.sleep = minutes;
        b.textContent = minutes === 0 ? 'OFF' : minutes + 'M';
        b.title = minutes === 0 ? 'Sleep timer off' : 'Pause the music after ' + minutes + ' minutes';
        b.onclick = () => setSleepTimer(minutes);
        choice.appendChild(b);
        sleepButtons.push(b);
    });
    page.appendChild(choice);

    const endChoice = document.createElement('div');
    endChoice.className = 'settings-choice settings-red sleep-end-choice';
    [['song', 'END OF SONG', 'Stop when this song is over'],
     ['queue', 'END OF QUEUE', 'Stop when the queue (UP NEXT) is over']].forEach(([value, label, hint]) => {
        const b = document.createElement('button');
        b.dataset.sleep = value;
        b.textContent = label;
        b.title = hint;
        b.onclick = () => setSleepTimer(value);
        endChoice.appendChild(b);
        sleepButtons.push(b);
    });
    page.appendChild(endChoice);

    sleepStatusText = document.createElement('div');
    sleepStatusText.className = 'settings-status settings-red';
    page.appendChild(sleepStatusText);

    // LOOP turned on again: the song would never end, so END SONG / END QUEUE are turned off.
    el.loop.addEventListener('click', () => {
        if (sleepAtEnd && el.loop.classList.contains('active')) setSleepTimer(0);
    });

    setSleepTimer(0);
})();

// ---- App page: app version (at the bottom of the page) ----
// main.js asks GitHub for the newest release. Nothing is installed by itself: DOWNLOAD opens the release page.
// The check runs once at start (a red dot on the settings button = there is a new version).
let appVersionText = null;
let appUpdateStatusText = null;
let appDownloadBtn = null;
let appVersionRequest = null;
let appVersionKnown = false; // GitHub answered, no need to ask again

function checkAppVersion() {
    if (appVersionKnown || appVersionRequest) return;
    appUpdateStatusText.textContent = 'CHECKING...';
    appVersionRequest = ipcRenderer.invoke('app-version-check').catch(() => null).then(result => {
        appVersionRequest = null;
        if (result) appVersionText.textContent = 'VERSION ' + result.current;
        if (!result || !result.latest) {
            appUpdateStatusText.textContent = 'COULD NOT CHECK';
            return;
        }
        appVersionKnown = true;
        appUpdateStatusText.textContent = result.isNewer ? 'IS OUT OF DATE. NEW: ' + result.latest : 'IS UP TO DATE';
        appDownloadBtn.hidden = !result.isNewer;
        settingsToggleBtn.classList.toggle('has-update', result.isNewer);
        document.querySelector('.settings-tab[data-page="app"]').classList.toggle('has-update', result.isNewer);
    });
}

(function buildAppVersion() {
    const footer = document.createElement('div');
    footer.className = 'app-footer';
    document.getElementById('settings-page-app').appendChild(footer);

    appVersionText = document.createElement('div');
    footer.appendChild(appVersionText);

    appUpdateStatusText = document.createElement('div');
    appUpdateStatusText.className = 'app-footer-status';
    footer.appendChild(appUpdateStatusText);

    appDownloadBtn = document.createElement('button');
    appDownloadBtn.className = 'settings-reset-btn settings-btn-blue';
    appDownloadBtn.textContent = 'DOWNLOAD';
    appDownloadBtn.hidden = true;
    appDownloadBtn.onclick = () => ipcRenderer.send('open-release-page');
    footer.appendChild(appDownloadBtn);

    const owner = document.createElement('div');
    owner.className = 'app-footer-owner';
    owner.textContent = '\u00A9 2026 @halilkaandogan';
    footer.appendChild(owner);

    // A bit after the start, so it does not slow the start down.
    setTimeout(checkAppVersion, 3000);
})();
