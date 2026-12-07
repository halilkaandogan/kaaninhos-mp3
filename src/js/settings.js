// ===================================================================
// settings.js = the settings panel (opens on the right, like the playlist panel).
// This is a normal script (not a module), loaded after renderer.js, so it can use
// the names from renderer.js: el, ipcRenderer, isPlaylistOpen, playlistResizeTimeout.
// Only one panel (playlists or settings) is open at a time.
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

// Tabs: show the page that matches data-page.
settingsTabs.forEach(tab => {
    tab.onclick = () => {
        settingsTabs.forEach(t => t.classList.toggle('active', t === tab));
        settingsPages.forEach(page => {
            page.style.display = page.id === 'settings-page-' + tab.dataset.page ? '' : 'none';
        });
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

// ---- Audio page: one slider for each effect strength ----
// The effect buttons (REVERB, BASS...) still turn the effects on and off. These sliders only change how strong they are.
// key = name in player.amounts (audioManager.js). show = how the value is written next to the slider.
const AUDIO_SETTINGS = [
    { key: 'reverb',   label: 'REVERB',     min: 0.5,   max: 3,    step: 0.1,   def: 1.5,   show: v => v.toFixed(1) },
    { key: 'bass',     label: 'BASS',       min: 5,     max: 25,   step: 1,     def: 15,    show: v => v + ' dB' },
    { key: 'muffle',   label: 'MUFFLE',     min: 300,   max: 1500, step: 50,    def: 600,   show: v => v + ' Hz' },
    { key: 'slow',     label: 'SLOW SPEED', min: 0.7,   max: 0.95, step: 0.01,  def: 0.9,   show: v => v.toFixed(2) + 'x' },
    { key: 'fast',     label: 'FAST SPEED', min: 1.05,  max: 1.5,  step: 0.01,  def: 1.2,   show: v => v.toFixed(2) + 'x' },
    { key: 'panSpeed', label: '8D SPEED',   min: 0.0075, max: 0.0375, step: 0.00075, def: 0.015, show: v => Math.round(v / 0.015 * 100) + '%' }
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

(function buildAudioPage() {
    const page = document.getElementById('settings-page-audio');

    const title = document.createElement('div');
    title.className = 'settings-title';
    title.textContent = 'EFFECT STRENGTH';
    page.appendChild(title);

    AUDIO_SETTINGS.forEach(setting => {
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

        // Use the saved value now (the audio player starts with the defaults).
        setAudioAmount(setting, audioAmounts[setting.key]);
    });

    const resetBtn = document.createElement('button');
    resetBtn.className = 'settings-reset-btn';
    resetBtn.textContent = 'RESET';
    resetBtn.onclick = () => {
        AUDIO_SETTINGS.forEach(setting => {
            audioSliderRows[setting.key].slider.value = setting.def;
            setAudioAmount(setting, setting.def);
        });
        saveAudioAmounts();
    };
    page.appendChild(resetBtn);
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
