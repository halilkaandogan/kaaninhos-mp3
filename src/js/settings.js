// settings.js = the settings panel (same place as the playlist panel, only one is open). Loaded after
// renderer.js. Pages: VISUAL, AUDIO, WIDGET, APP. The player style and the MP3 colors are in views.js.

const settingsSidebar = document.getElementById('settings-sidebar');
const settingsToggleBtn = document.getElementById('settings-toggle-btn');
const settingsTabs = document.querySelectorAll('.settings-tab');
const settingsPages = document.querySelectorAll('.settings-page');

// Window width (base size) with the settings panel open: 326 + 210 + 9 = 545.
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
        if (!isSettingsOpen && !isPlaylistOpen) ipcRenderer.send('resize-window', ...mainSize(340));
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
    ipcRenderer.send('resize-window', ...mainSize(SETTINGS_WINDOW_WIDTH));
    isSettingsOpen = true;
    settingsSidebar.classList.add('active');
}

settingsToggleBtn.onclick = () => {
    if (isSettingsOpen) closeSettingsPanel();
    else openSettingsPanel();
};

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

// The chosen color dot gets a mark. renderer.js changes and saves the theme.
const settingsThemeDots = document.querySelectorAll('.settings-page .theme-dot');
function markSelectedTheme() {
    const saved = localStorage.getItem('pixel_theme') || 'silver';
    settingsThemeDots.forEach(dot => dot.classList.toggle('selected', dot.dataset.theme === saved));
}
settingsThemeDots.forEach(dot => dot.addEventListener('click', markSelectedTheme));
markSelectedTheme();
// Color rows slide open and closed. index.html says which one is open at first, a click saves the choice.
document.querySelectorAll('.fold-title').forEach(title => {
    const key = title.dataset.key || 'pixel_theme_panel';
    const show = open => {
        title.classList.toggle('open', open);
        title.nextElementSibling.classList.toggle('open', open);
    };
    const saved = localStorage.getItem(key);
    show(saved ? saved === 'open' : title.classList.contains('open'));
    title.onclick = () => {
        const open = !title.classList.contains('open');
        show(open);
        localStorage.setItem(key, open ? 'open' : 'closed');
    };
});

// A click on the widget opens the app on the WIDGET page (taskbar.js).
ipcRenderer.on('open-widget-settings', () => {
    if (isPipMode) return; // the Mini Player has no settings panel, the window only comes to the front
    if (!isSettingsOpen) openSettingsPanel();
    document.querySelector('.settings-tab[data-page="widget"]').click();
});

// ---- Star: this setting is not the normal one, so the sound is changed (AUDIO page, and the effect in the FX box) ----
function markEdited(element, edited) {
    element.classList.toggle('edited', edited);
    const page = document.getElementById('settings-page-audio');
    document.querySelector('.settings-tab[data-page="audio"]').classList.toggle('edited', page.querySelector('.edited') !== null);
}

// ---- AUDIO page: strength of each effect, and the equalizer ----
// The effect buttons turn effects on and off, these sliders only change how strong they are.
// key = name in player.amounts, show = the text next to the slider, fx = the effect button that gets the
// star, section = a title above this slider. Every section has its own RESET (back to "def").
// min and max are the same far from "def", so the normal value is the middle of every slider.
const showDb = v => (v > 0 ? '+' : '') + v + ' dB';
const AUDIO_SETTINGS = [
    { key: 'reverb',   label: 'REVERB',     fx: 'reverb', min: 0,     max: 3,    step: 0.1,   def: 1.5,   show: v => v.toFixed(1) },
    { key: 'bass',     label: 'BASS',       fx: 'bass',   min: 5,     max: 25,   step: 1,     def: 15,    show: v => v + ' dB' },
    { key: 'muffle',   label: 'MUFFLE',     fx: 'muffle', min: 200,   max: 1000, step: 50,    def: 600,   show: v => v + ' Hz' },
    { key: 'slow',     label: 'SLOW SPEED', fx: 'slow',   min: 0.8,   max: 1,    step: 0.01,  def: 0.9,   show: v => v.toFixed(2) + 'x' },
    { key: 'fast',     label: 'FAST SPEED', fx: 'speed',  min: 1,     max: 1.4,  step: 0.01,  def: 1.2,   show: v => v.toFixed(2) + 'x' },
    { key: 'panSpeed', label: '8D SPEED',   fx: '8d',     min: 0.003, max: 0.027, step: 0.00075, def: 0.015, show: v => Math.round(v / 0.015 * 100) + '%' },
    { key: 'eqLow',    label: 'LOW',        min: -12,   max: 12,   step: 1,     def: 0,     show: showDb, section: 'EQUALIZER' },
    { key: 'eqMid',    label: 'MID',        min: -12,   max: 12,   step: 1,     def: 0,     show: showDb },
    { key: 'eqHigh',   label: 'HIGH',       min: -12,   max: 12,   step: 1,     def: 0,     show: showDb }
];
const AUDIO_STORAGE_KEY = 'pixel_audio_amounts';

// Read the saved values. A broken one = the default. One outside the slider (saved by an older version) = its end.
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
        result[s.key] = saved[s.key] !== undefined && Number.isFinite(v) ? Math.min(s.max, Math.max(s.min, v)) : s.def;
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
    markEdited(audioSliderRows[setting.key].name, value !== setting.def);
    if (!setting.fx) return; // the equalizer has no effect button
    [setting.fx + '-btn', 'pip-fx-' + setting.fx].forEach(id => document.getElementById(id).classList.toggle('edited', value !== setting.def));
}

// RESET of one section.
function addAudioResetButton(page, settings) {
    const resetBtn = document.createElement('button');
    resetBtn.className = 'settings-reset-btn';
    resetBtn.textContent = 'RESET';
    resetBtn.onclick = () => {
        settings.forEach(setting => {
            audioSliderRows[setting.key].slider.value = setting.def;
            paintFill(audioSliderRows[setting.key].slider); // the blue part must move back too
            setAudioAmount(setting, setting.def);
        });
        saveAudioAmounts();
    };
    page.appendChild(resetBtn);
}

// Every page is made of groups: a small name and a card under it (the VISUAL page has them in index.html).
function addCard(page, name) {
    if (name) {
        const title = document.createElement('div');
        title.className = 'set-group';
        title.textContent = name;
        page.appendChild(title);
    }
    const card = document.createElement('div');
    card.className = 'set-card';
    page.appendChild(card);
    return card;
}

// One line of a card. inline = the name is left and the control right.
function addLine(card, name, inline = false) {
    const line = document.createElement('div');
    line.className = inline ? 'set-line inline' : 'set-line';
    if (name) {
        const title = document.createElement('div');
        title.className = 'settings-title';
        title.textContent = name;
        line.appendChild(title);
    }
    card.appendChild(line);
    return line;
}

(function buildAudioPage() {
    const page = document.getElementById('settings-page-audio');
    let line = addLine(addCard(page, 'EFFECT STRENGTH'));

    let sectionSettings = []; // the sliders of the section that is being built
    AUDIO_SETTINGS.forEach(setting => {
        if (setting.section) {
            addAudioResetButton(line, sectionSettings);
            sectionSettings = [];
            line = addLine(addCard(page, setting.section));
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
        paintFill(slider);
        slider.oninput = () => { paintFill(slider); setAudioAmount(setting, Number(slider.value)); };
        slider.onchange = saveAudioAmounts;

        row.appendChild(head);
        row.appendChild(slider);
        line.appendChild(row);
        audioSliderRows[setting.key] = { slider, value, name };
        sectionSettings.push(setting);

        // Use the saved value now (the audio player starts with the defaults).
        setAudioAmount(setting, audioAmounts[setting.key]);
    });

    addAudioResetButton(line, sectionSettings);
})();

// A line of a card with a name and choice buttons. options = [[value, label], ...]. The button of "current" is marked.
// onPick(value) runs on a click. isSwitch = two choices drawn as one switch, the first one is ON (no labels).
function buildChoiceRow(card, titleText, options, current, onPick, isSwitch = false) {
    const line = addLine(card, titleText, isSwitch);
    const row = document.createElement('div');
    row.className = isSwitch ? 'settings-switch' : 'settings-choice';
    const buttons = options.map(([value, label]) => {
        const b = document.createElement('button');
        if (!isSwitch) b.textContent = label;
        b.onclick = () => {
            mark(value);
            onPick(value);
        };
        row.appendChild(b);
        return { b, value };
    });
    line.appendChild(row);
    const mark = (value) => buttons.forEach(x => x.b.classList.toggle('selected', x.value === value));
    mark(current);
}

// The VINYL / RADIO / CLUB buttons (FX box; the Mini Player has no CLUB) show the sound mode that is ON.
function syncSoundFx() {
    ['vinyl', 'radio', 'club'].forEach(mode => {
        const on = player.retroMode === mode;
        document.getElementById(mode + '-fx-btn').classList.toggle('active', on);
        const mini = document.getElementById('pip-fx-' + mode);
        if (mini) mini.classList.toggle('active', on);
    });
}

// Sound modes of the FX box (audioManager.js, setRetroMode), a second click = off. Not saved.
['vinyl', 'radio', 'club'].forEach(mode => {
    document.getElementById(mode + '-fx-btn').onclick = () => {
        player.setRetroMode(player.retroMode === mode ? 'off' : mode);
        syncSoundFx();
    };
});

// ---- Audio page: crossfade, end silence (both are in playbackTools.js) ----
(function buildPlaybackOptions() {
    const page = document.getElementById('settings-page-audio');

    const card = addCard(page, 'PLAYBACK');
    if (![0, 3, 5].includes(crossfadeSeconds)) setCrossfade(0);
    buildChoiceRow(card, 'CROSSFADE', [[0, 'OFF'], [3, '3S'], [5, '5S']], crossfadeSeconds, setCrossfade);

    buildChoiceRow(card, 'SKIP END SILENCE', [[true, 'ON'], [false, 'OFF']], skipEndSilence, setSkipEndSilence, true);

    const note = document.createElement('div');
    note.className = 'settings-info';
    note.textContent = '* = a sound effect is changed';
    page.appendChild(note);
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
    const line = addLine(addCard(page, 'YT-DLP'));

    ytDlpVersionText = document.createElement('div');
    ytDlpVersionText.className = 'settings-info';
    ytDlpVersionText.textContent = 'VERSION: ...';
    line.appendChild(ytDlpVersionText);

    ytDlpUpdateBtn = document.createElement('button');
    ytDlpUpdateBtn.className = 'settings-reset-btn settings-btn-blue';
    ytDlpUpdateBtn.textContent = 'UPDATE YT-DLP';
    ytDlpUpdateBtn.onclick = runYtDlpUpdate;
    line.appendChild(ytDlpUpdateBtn);

    ytDlpStatusText = document.createElement('div');
    ytDlpStatusText.className = 'settings-status ytdlp-status';
    line.appendChild(ytDlpStatusText);
})();

// ---- Visual page: UI size ----
// - and + change the size by 5% (from 85% to 115%). main.js keeps the choice and changes the window size and the zoom.
const UI_SCALE_STEP_MIN = 85;
const UI_SCALE_STEP_MAX = 115;
const scaleMinusBtn = document.getElementById('ui-scale-minus');
const scalePlusBtn = document.getElementById('ui-scale-plus');
const scaleValueText = document.getElementById('ui-scale-value');

// Percent here, main.js wants 1 = 100%.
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
    if (sleepAtEnd && el.loop.classList.contains('active')) setLoopMode('off');
    if (sleepEndTime) sleepTicker = setInterval(sleepTick, 1000);
    sleepTick();
}

// Should the music stop when the song that plays now is over?
function sleepStopsNow() {
    return sleepAtEnd === 'song' || (sleepAtEnd === 'queue' && queue.length === 0);
}

function stopForSleep() {
    setSleepTimer(0);
    clearTrack(); // back to the look of a first start (renderer.js)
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
                setPlayIcon(false);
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

    const line = addLine(addCard(page, 'SLEEP TIMER'));

    const choice = document.createElement('div');
    choice.className = 'settings-choice';
    SLEEP_CHOICES.forEach(minutes => {
        const b = document.createElement('button');
        b.dataset.sleep = minutes;
        b.textContent = minutes === 0 ? 'OFF' : minutes + 'M';
        b.title = minutes === 0 ? 'Sleep timer off' : 'Pause the music after ' + minutes + ' minutes';
        b.onclick = () => setSleepTimer(minutes);
        choice.appendChild(b);
        sleepButtons.push(b);
    });
    line.appendChild(choice);

    const endChoice = document.createElement('div');
    endChoice.className = 'settings-choice sleep-end-choice';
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
    line.appendChild(endChoice);

    sleepStatusText = document.createElement('div');
    sleepStatusText.className = 'settings-status sleep-status';
    line.appendChild(sleepStatusText);

    // LOOP turned on again: the song would never end, so END SONG / END QUEUE are turned off.
    el.loop.addEventListener('click', () => {
        if (sleepAtEnd && el.loop.classList.contains('active')) setSleepTimer(0);
    });

    setSleepTimer(0);
})();

// ---- App page: Discord status ----
// main.js does the work. OFF at the start: with ON, other people see which song plays.
(function buildDiscordChoice() {
    const page = document.getElementById('settings-page-app');
    const saved = localStorage.getItem('pixel_discord') === 'on';
    const card = addCard(page, '');
    page.prepend(card); // first thing on the page
    buildChoiceRow(card, 'DISCORD STATUS', [[true, 'ON'], [false, 'OFF']], saved, (on) => {
        localStorage.setItem('pixel_discord', on ? 'on' : 'off');
        ipcRenderer.send('set-discord', on);
    }, true);
    ipcRenderer.send('set-discord', saved);
})();

// ---- Widget page: the strip on the taskbar ----
// main.js does the work and keeps the choices (src/js/taskbar.js).
(function buildWidgetPage() {
    const page = document.getElementById('settings-page-widget');
    const prefs = ipcRenderer.sendSync('get-widget-prefs');

    const openBtn = document.createElement('button');
    openBtn.className = 'settings-reset-btn settings-btn-blue widget-open-btn';
    openBtn.textContent = 'OPEN WIDGET';
    // The settings panel closes first (it needs 300 ms), then the app makes way for the widget.
    let widgetOpen = false;
    openBtn.onclick = () => {
        if (widgetOpen) {
            ipcRenderer.send('toggle-widget');
            return;
        }
        closeSettingsPanel();
        setTimeout(() => ipcRenderer.send('toggle-widget'), 350);
    };
    page.appendChild(openBtn);
    ipcRenderer.on('widget-open', () => { widgetOpen = true; openBtn.textContent = 'CLOSE WIDGET'; });
    ipcRenderer.on('widget-closed', () => { widgetOpen = false; openBtn.textContent = 'OPEN WIDGET'; });

    // [group, [[name, title, options, isSwitch], ...]]
    [['LOOK', [['style', 'STYLE', [['card', 'CARD'], ['line', 'LINE'], ['mini', 'MINI']]],
               ['color', 'COLOR', [['theme', 'THEME'], ['cover', 'COVER']]],
               ['glass', 'TRANSPARENT', [['yes', 'YES'], ['no', 'NO']], true]]],
     ['SONG', [['name', 'SONG NAME', [['short', 'SHORT'], ['full', 'FULL'], ['scroll', 'SCROLL']]],
               ['time', 'SONG TIME', [['ring', 'RING'], ['text', 'TEXT'], ['off', 'OFF']]]]],
     ['PLACE', [['dock', 'ON TASKBAR', [['taskbar', 'YES'], ['free', 'NO']], true],
                ['side', 'PLACE', [['left', 'LEFT'], ['right', 'RIGHT']]],
                ['icon', 'APP IN TASKBAR', [['show', 'SHOW'], ['hide', 'HIDE']], true]]]].forEach(([group, rows]) => {
        const card = addCard(page, group);
        rows.forEach(([name, text, options, isSwitch]) => {
            buildChoiceRow(card, text, options, prefs[name], (value) => ipcRenderer.send('set-widget-pref', name, value), isSwitch);
        });
    });

    const info = document.createElement('div');
    info.className = 'settings-info';
    info.textContent = 'APP IN TASKBAR off: while the widget is open the app waits in the tray. Click the widget cover to come back, double click to close the widget.';
    page.appendChild(info);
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
        appUpdateStatusText.textContent = result.isNewer ? '' : 'IS UP TO DATE';
        appDownloadBtn.textContent = 'DOWNLOAD ' + result.latest;
        appDownloadBtn.hidden = !result.isNewer;
        settingsToggleBtn.classList.toggle('has-update', result.isNewer);
        document.querySelector('.settings-tab[data-page="app"]').classList.toggle('has-update', result.isNewer);
    });
}

// ---- DEFAULT SETTINGS: every setting goes back to how it was at the first start ----
// Playlists and songs are not touched.
function makeDefaultButton() {
    const button = document.createElement('button');
    button.className = 'settings-reset-btn default-settings-btn';
    button.textContent = 'DEFAULT SETTINGS';
    button.onclick = () => showConfirm('Reset all settings?\nPlaylists stay.', (yes) => {
        if (!yes) return;
        Object.keys(localStorage)
            .filter(key => key.startsWith('pixel_'))
            .forEach(key => localStorage.removeItem(key));
        ipcRenderer.send('resize-window', 340, 545); // the panel is closed after the reload
        ipcRenderer.send('reset-settings'); // main.js resets the rest and loads the page again
    });
    return button;
}

(function buildAppVersion() {
    const footer = document.createElement('div');
    footer.className = 'app-footer';
    document.getElementById('settings-page-app').appendChild(footer);

    appDownloadBtn = document.createElement('button');
    appDownloadBtn.className = 'settings-reset-btn settings-btn-blue';
    appDownloadBtn.textContent = 'DOWNLOAD';
    appDownloadBtn.hidden = true;
    appDownloadBtn.onclick = () => ipcRenderer.send('open-release-page');
    footer.appendChild(appDownloadBtn);

    appVersionText = document.createElement('div');
    footer.appendChild(appVersionText);

    appUpdateStatusText = document.createElement('div');
    appUpdateStatusText.className = 'app-footer-status';
    footer.appendChild(appUpdateStatusText);

    const owner = document.createElement('div');
    owner.className = 'app-footer-owner';
    owner.textContent = '\u00A9 2026 @halilkaandogan';
    footer.appendChild(owner);
    footer.appendChild(makeDefaultButton()); // last, away from the buttons that are used often

    // A bit after the start, so it does not slow the start down.
    setTimeout(checkAppVersion, 3000);
})();

// ---- Choices work like sliders ----
// The filled part is a knob: hold and move it, and on release it goes to the nearest choice.
// A normal click works too.
function makeSlider(row) {
    const knob = document.createElement('span');
    knob.className = 'choice-knob';
    row.appendChild(knob);
    const buttons = [...row.querySelectorAll('button')];
    let press = null;
    let dragged = false;

    function place(button) {
        if (dragged && press) return; // the mouse moves the knob now
        knob.hidden = !button;
        if (!button) return;
        knob.style.width = button.offsetWidth + 'px';
        knob.style.height = button.offsetHeight + 'px';
        knob.style.transform = 'translate(' + button.offsetLeft + 'px, ' + button.offsetTop + 'px)';
    }
    const placeSelected = () => place(buttons.find(b => b.classList.contains('selected')));

    // The choice under the knob.
    function nearest(x, y) {
        const distance = b => Math.hypot(b.offsetLeft + b.offsetWidth / 2 - x, b.offsetTop + b.offsetHeight / 2 - y);
        return buttons.reduce((best, b) => (distance(b) < distance(best) ? b : best));
    }

    row.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        press = { x: e.clientX, y: e.clientY, id: e.pointerId };
        dragged = false;
    });
    row.addEventListener('pointermove', (e) => {
        if (!press) return;
        if (!(e.buttons & 1)) { release(); return; } // the button was let go outside
        if (!dragged && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
        if (!dragged) {
            dragged = true;
            try { row.setPointerCapture(press.id); } catch (err) { }
            row.classList.add('dragging');
        }
        const box = row.getBoundingClientRect();
        const scale = box.width / row.offsetWidth || 1;
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        const x = Math.min(last.offsetLeft, Math.max(first.offsetLeft, (e.clientX - box.left) / scale - knob.offsetWidth / 2));
        const y = Math.min(last.offsetTop, Math.max(first.offsetTop, (e.clientY - box.top) / scale - knob.offsetHeight / 2));
        knob.hidden = false;
        knob.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
        const near = nearest(x + knob.offsetWidth / 2, y + knob.offsetHeight / 2);
        buttons.forEach(b => b.classList.toggle('near', b === near));
    });
    function release() {
        if (press && dragged) {
            const near = buttons.find(b => b.classList.contains('near'));
            row.classList.remove('dragging');
            buttons.forEach(b => b.classList.remove('near'));
            press = null;
            if (near && !near.classList.contains('selected')) near.click();
            placeSelected();
        }
        press = null;
        // The click of the release comes right after this; after that, clicks are normal again.
        setTimeout(() => { dragged = false; }, 0);
    }
    row.addEventListener('pointerup', release);
    row.addEventListener('pointercancel', release);
    // The browser click on the button under the mouse after a drag is not wanted (near.click() is not a real one).
    row.addEventListener('click', (e) => {
        if (dragged && e.isTrusted) e.stopPropagation();
    }, true);

    // Move the knob when the choice changes, or when the page gets its size (it was hidden).
    new MutationObserver(placeSelected).observe(row, { subtree: true, attributes: true, attributeFilter: ['class'] });
    new ResizeObserver(placeSelected).observe(row);
}
document.querySelectorAll('.settings-choice').forEach(makeSlider);

// ---- Visual page: PROGRESS WAVE (the drawing is CSS in controls.css, the picture is made in renderer.js) ----
const waveButtons = document.querySelectorAll('#wave-choice button');
function setWave(on) {
    if (on) document.documentElement.setAttribute('data-wave', 'on');
    else document.documentElement.removeAttribute('data-wave');
    waveButtons.forEach(b => b.classList.toggle('selected', (b.dataset.wave === 'on') === on));
    paintFill(el.progressBar);
}
waveButtons.forEach(b => {
    b.onclick = () => {
        localStorage.setItem('pixel_wave', b.dataset.wave);
        setWave(b.dataset.wave === 'on');
    };
});
setWave(localStorage.getItem('pixel_wave') === 'on'); // nothing saved yet = OFF (a plain line)
