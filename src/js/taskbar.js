// taskbar.js = everything on the Windows taskbar (runs in the MAIN process):
//   1) Previous / Play-Pause / Next under the taskbar preview
//   2) widget mode: a small see-through strip ON the taskbar with the cover, song name and buttons (widget.html)
const { app, BrowserWindow, ipcMain, nativeImage, screen, Tray, Menu } = require('electron');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..');
// The looks of the widget (WIDGET page of the settings). The first value of each list is the default.
const CHOICES = { side: ['left', 'right'], style: ['card', 'line', 'mini'], color: ['theme', 'cover'], icon: ['show', 'hide'], name: ['short', 'full', 'scroll'],
  time: ['ring', 'text', 'off'], glass: ['yes', 'no'], dock: ['taskbar', 'free'] };
const WIDTHS = { line: 260, card: 260, mini: 157 };
// MINI is only the cover. With the mouse over it, the buttons slide out and the song name opens above.
const PANEL_HEIGHT = 52;
const COVER_AREA = 50; // width of the closed MINI
// Room for the Windows weather button, when it is at the left end of the taskbar.
const WEATHER_SPACE = 180;
// Room for the clock and the small icons, when the widget is on the right.
const CLOCK_SPACE = 250;

let win = null;      // the main window
let widget = null;   // the widget window (null = widget mode is off)
// What the renderer said last about the song (see the end of renderer.js).
let song = { title: "kaaninho's mp3", time: '', progress: 0, playing: false, accent: '#6c5ce7', coverColor: '', radio: false };
let cover = 'assets/icon.png';
let open = false;    // MINI is open (the mouse is over it)
let extra = 0;       // NAME FULL: how much wider the widget is, so the whole name fits
let prefs = null;    // the choices, read from the file only once
let below = false;   // the MINI panel opens under the cover (there is no room above it)
let tray = null;     // icon next to the clock, only for HIDE while the widget is open
let weatherSpace = 0; // WEATHER_SPACE when Windows shows the weather on the left

function alive() {
  return win !== null && !win.isDestroyed();
}

function send(channel) {
  if (alive()) win.webContents.send(channel);
}

// Show the main window again (widget, second start of the app). The widget stays.
function showWindow() {
  if (!alive()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.moveTop();
  win.focus();
}

// ---- Buttons under the taskbar preview (Windows only) ----
const thumbIcon = name => nativeImage.createFromPath(path.join(ROOT, 'assets', 'thumbar', name + '.png'));

function updateThumbar() {
  if (process.platform !== 'win32' || !alive() || !win.isVisible()) return;
  win.setThumbarButtons([
    { tooltip: 'Previous', icon: thumbIcon('prev'), click: () => send('global-shortcut-prev') },
    { tooltip: song.playing ? 'Pause' : 'Play', icon: thumbIcon(song.playing ? 'pause' : 'play'), click: () => send('global-shortcut-play-pause') },
    { tooltip: 'Next', icon: thumbIcon('next'), click: () => send('global-shortcut-next') }
  ]);
}

// ---- Widget mode ----
// widget.html talks with links and addresses like "#next" or "#drag=40" (it has no access to Node).
const WIDGET_FILE = () => path.join(app.getPath('userData'), 'widget.json');

// Saved in widget.json: the choices above, and x, y = place after dragging (null = the normal place).
// dock 'free' = not on the taskbar: it can be dragged anywhere, also to another screen.
function loadPrefs() {
  if (prefs) return prefs;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(WIDGET_FILE(), 'utf8')) || {}; } catch (e) { }
  prefs = { x: Number.isFinite(saved.x) ? saved.x : null, y: Number.isFinite(saved.y) ? saved.y : null };
  Object.entries(CHOICES).forEach(([name, list]) => { prefs[name] = list.includes(saved[name]) ? saved[name] : list[0]; });
  return prefs;
}

function savePrefs(next) {
  prefs = next;
  try { fs.writeFileSync(WIDGET_FILE(), JSON.stringify(prefs)); } catch (e) { }
}

// The taskbar is the part of the screen that is not in the work area (bottom or top).
// If it cannot be found (hidden taskbar, or a taskbar on the side), the widget sits at the bottom.
// "at" = { x, y } while the widget is dragged. y is always the top of the row with the cover:
// the MINI panel is above that row, or under it when the row is too close to the top of the screen.
function widgetBounds(at) {
  const { bounds, workArea } = screen.getPrimaryDisplay();
  const top = workArea.y - bounds.y;
  const bottom = (bounds.y + bounds.height) - (workArea.y + workArea.height);
  const height = Math.max(40, top || bottom || 48);
  const prefs = loadPrefs();
  const width = WIDTHS[prefs.style] + extra;
  const panel = prefs.style === 'mini' ? PANEL_HEIGHT : 0;
  const free = prefs.dock === 'free';
  let x = at ? at.x : prefs.x;
  let y = free ? (at ? at.y : prefs.y) : null;
  if (x === null) x = prefs.side === 'right' ? workArea.x + workArea.width - width - (free ? 10 : CLOCK_SPACE) : workArea.x + (free ? 10 : weatherSpace);
  // Free: at first just above the taskbar, then where it was dropped, also on another screen.
  if (free && y === null) y = workArea.y + workArea.height - height - 10;
  const area = free ? screen.getDisplayNearestPoint({ x, y }).bounds : workArea;
  x = Math.min(area.x + area.width - width, Math.max(area.x, x));
  if (free) {
    y = Math.min(area.y + area.height - height, Math.max(area.y, y));
    below = y - panel < area.y;
  } else {
    y = top ? bounds.y : bottom ? bounds.y + bounds.height - height : workArea.y + workArea.height - height;
    below = top > 0;
  }
  return { x, y: below ? y : y - panel, width, height: height + panel };
}

// Where the row with the cover is now.
function barPosition() {
  const [x, y] = widget.getPosition();
  return { x, y: below || loadPrefs().style !== 'mini' ? y : y + PANEL_HEIGHT };
}

// The values go into the page of the widget. JSON.stringify keeps a song name from being run as code.
function runInWidget(name, value) {
  if (!widget || widget.isDestroyed()) return;
  widget.webContents.executeJavaScript('window.' + name + ' && ' + name + '(' + JSON.stringify(value) + ')').catch(() => {});
}

function updateWidget() {
  if (!widget) return;
  const { style, color, name, time, glass } = loadPrefs();
  runInWidget('showSong', {
    ...song,
    accent: color === 'cover' && song.coverColor ? song.coverColor : song.accent,
    name,
    baseWidth: WIDTHS[style],
    classes: ['style-' + style, 'time-' + time, 'glass-' + glass, below ? 'topbar' : '', open ? 'open' : ''].join(' ')
  });
}

// The cover is sent only when it changes (a cover of a local file can be big).
function updateCover() {
  runInWidget('showCover', cover);
}

// Closed MINI: the window has room for the panel and the buttons, but only the cover is really there
// (setShape), so clicks on the empty part reach what is behind it.
function updateShape() {
  if (!widget || widget.isDestroyed()) return;
  const b = widget.getBounds();
  if (loadPrefs().style !== 'mini' || open) {
    widget.setShape([{ x: 0, y: 0, width: b.width, height: b.height }]);
    return;
  }
  const y = below ? 0 : PANEL_HEIGHT;
  widget.setShape([{ x: 0, y, width: COVER_AREA, height: b.height - PANEL_HEIGHT }]);
}

function placeWidget() {
  if (!widget || widget.isDestroyed()) return;
  widget.setBounds(widgetBounds());
  updateShape();
}

// Messages of widget.html.
let drag = null; // timer while the widget is dragged

// The page only says "start" and "drop". Here the window follows the mouse (many messages from the page are slow).
function startDrag(movedX, movedY) {
  stopDrag();
  const cursor = screen.getCursorScreenPoint();
  const from = { x: cursor.x - movedX, y: cursor.y - movedY };
  const start = barPosition();
  const end = Date.now() + 20000; // safety, if "drop" never comes
  drag = setInterval(() => {
    if (!widget || widget.isDestroyed() || Date.now() > end) { stopDrag(); return; }
    const now = screen.getCursorScreenPoint();
    const wasBelow = below;
    // On the taskbar it moves only left and right (widgetBounds ignores y there).
    const next = widgetBounds({ x: start.x + now.x - from.x, y: start.y + now.y - from.y });
    const [oldX, oldY] = widget.getPosition();
    if (next.x !== oldX || next.y !== oldY) widget.setBounds(next);
    if (below !== wasBelow) { updateShape(); updateWidget(); } // the panel changed its side
  }, 16);
}

function stopDrag() {
  clearInterval(drag);
  drag = null;
}
function onWidgetMessage(message) {
  const [action, value] = message.split('=');
  if (action === 'open') {
    showWindow();
    send('open-widget-settings');
  }
  else if (action === 'close') { closeWidget(); showWindow(); }
  else if (['prev', 'play-pause', 'next'].includes(action)) send('global-shortcut-' + action);
  else if (action === 'hover') {
    open = value === '1';
    updateShape();
    updateWidget();
  } else if (action === 'drag') {
    const [movedX, movedY] = String(value).split(',').map(v => Number(v) || 0);
    startDrag(movedX, movedY || 0);
  } else if (action === 'drop' && drag) {
    stopDrag();
    savePrefs({ ...loadPrefs(), ...barPosition() });
  } else if (action === 'extra') {
    const next = Math.min(360, Math.max(-60, Math.round(Number(value) || 0)));
    if (next === extra) return;
    extra = next;
    placeWidget();
  }
}

// HIDE: while the widget is open the app has no taskbar button, it waits in the tray.
function updateTray() {
  const wanted = widget !== null && loadPrefs().icon === 'hide';
  if (!wanted) {
    if (tray) tray.destroy();
    tray = null;
    return;
  }
  if (tray) return;
  tray = new Tray(path.join(ROOT, 'assets', 'icon.ico'));
  tray.setToolTip("kaaninho's mp3");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open', click: showWindow },
    { label: 'Close widget', click: () => { closeWidget(); showWindow(); } },
    { label: 'Quit', click: () => app.quit() }
  ]));
  tray.on('click', showWindow);
}

function tellMainWindow() {
  updateTray();
  send(widget ? 'widget-open' : 'widget-closed');
}

// Windows 11 shows the weather at the left end of the taskbar when the taskbar icons are in the middle.
// Asked one time when the widget opens. A missing value in the registry means "on".
// A place chosen by dragging is not changed.
function findWeather() {
  if (process.platform !== 'win32' || Number(os.release().split('.')[2]) < 22000) return;
  execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'], { windowsHide: true }, (error, stdout) => {
    if (error) return;
    const isOff = name => new RegExp(name + '\\s+REG_DWORD\\s+0x0\\b').test(stdout);
    weatherSpace = isOff('TaskbarDa') || isOff('TaskbarAl') ? 0 : WEATHER_SPACE;
    placeWidget();
  });
}

function openWidget() {
  if (widget || !alive()) return;
  open = false;
  extra = 0;
  stopDrag();
  widget = new BrowserWindow({
    ...widgetBounds(),
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    webPreferences: { sandbox: true, spellcheck: false }
  });
  const current = widget;
  current.setAlwaysOnTop(true, 'screen-saver');
  current.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  current.webContents.on('will-navigate', (e) => e.preventDefault());
  current.webContents.on('did-navigate-in-page', (event, url) => {
    const message = url.split('#')[1];
    if (message && widget === current) onWidgetMessage(message);
  });
  current.once('ready-to-show', () => {
    updateShape();
    current.showInactive();
    updateWidget();
    updateCover();
  });
  // A click on the taskbar puts the taskbar above the widget, so the widget is moved up again, very soon.
  // 16 ms = one frame: a longer wait makes the widget blink (it is hidden behind the taskbar for a moment).
  const onTop = setInterval(() => { if (!current.isDestroyed()) current.moveTop(); }, 16);
  // Another resolution, taskbar size or monitor: go to the right place again.
  const screenEvents = ['display-metrics-changed', 'display-added', 'display-removed'];
  screenEvents.forEach(name => screen.on(name, placeWidget));
  current.on('closed', () => {
    screenEvents.forEach(name => screen.removeListener(name, placeWidget));
    clearInterval(onTop);
    stopDrag();
    // Closed by something else: the app must not stay hidden.
    if (widget === current) {
      widget = null;
      tellMainWindow();
      showWindow();
    }
  });
  current.loadFile(path.join(ROOT, 'widget.html'));
  tellMainWindow();
  findWeather();
  // HIDE = no taskbar button while the app is minimized with the widget open. The widget brings it back.
  if (loadPrefs().icon === 'hide') win.hide();
  else win.minimize();
}

function closeWidget() {
  if (!widget) return;
  const current = widget;
  widget = null;
  if (!current.isDestroyed()) current.destroy();
  tellMainWindow();
}

// ---- Messages from the renderer ----
ipcMain.on('toggle-widget', () => { if (widget) closeWidget(); else openWidget(); });
ipcMain.on('get-widget-prefs', (event) => { event.returnValue = loadPrefs(); });
ipcMain.on('set-widget-pref', (event, name, value) => {
  if (!CHOICES[name] || !CHOICES[name].includes(value)) return;
  const next = { ...loadPrefs(), [name]: value };
  // A new side or style: go to the normal place of that side again.
  if (name === 'side' || name === 'style' || name === 'dock') next.x = next.y = null;
  savePrefs(next);
  extra = 0;
  open = false;
  placeWidget();
  updateWidget();
  updateTray();
});

// The song and play/pause state from the renderer.
function setPlayerState(state) {
  const wasPlaying = song.playing;
  song = {
    title: String(state.title),
    time: String(state.time || ''),
    progress: Math.min(100, Math.max(0, Number(state.progress) || 0)),
    playing: state.playing === true,
    radio: state.radio === true,
    accent: /^#[0-9a-f]{3,8}$/i.test(state.accent) ? state.accent : song.accent,
    coverColor: /^#[0-9a-f]{6}$/i.test(state.coverColor) ? state.coverColor : ''
  };
  if (wasPlaying !== song.playing) updateThumbar();
  updateWidget();
}

function setCover(src) {
  if (typeof src !== 'string') return;
  cover = src || 'assets/icon.png';
  updateCover();
}

// DEFAULT SETTINGS: close the widget, forget its choices and place, and the old song.
function resetWidget() {
  closeWidget();
  try { fs.unlinkSync(WIDGET_FILE()); } catch (e) { }
  prefs = null;
  extra = 0;
  setCover('');
  setPlayerState({ title: "kaaninho's mp3", playing: false });
}

// Called by main.js for every new window.
function attachTaskbar(newWindow) {
  win = newWindow;
  // Windows forgets the preview buttons when a hidden window is shown again.
  newWindow.on('show', updateThumbar);
  // With HIDE, minimizing the app while the widget is open also takes it off the taskbar.
  newWindow.on('minimize', () => { if (widget && loadPrefs().icon === 'hide') newWindow.hide(); });
  // X closes the app, also when the widget is open.
  newWindow.on('closed', closeWidget);
}

module.exports = { attachTaskbar, setCover, setPlayerState, showWindow, resetWidget };
