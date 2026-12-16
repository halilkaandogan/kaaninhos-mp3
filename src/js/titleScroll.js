// ===================================================================
// titleScroll.js = a name that does not fit its box slides to the left, and after a small gap it comes again from the right.
// Always: the title box, the Mini Player title and the name of the open playlist.
// Only under the mouse: rows and cards of the lists (moving hundreds of rows at once would use the CPU).
// settings > VISUAL > SONG NAME SCROLL: OFF / SLOW / FAST (OFF = the name is cut with "...").
// This is a normal script (not a module). The other files only change the text, this file sees the change by itself.
// ===================================================================

const SCROLL_SPEEDS = { off: 0, slow: 30, fast: 60 }; // pixels per second
const SCROLL_STORAGE_KEY = 'pixel_title_scroll';

// Titles that are always on the screen.
const scrollTitles = ['song-title', 'pip-song-title', 'current-playlist-title'].map(id => document.getElementById(id));
// Rows and cards of the lists, and the name inside them.
const SCROLL_ROWS = '.fav-item, .yt-item, .playlist-card, .import-log-item';
const SCROLL_ROW_NAMES = '.row-title, .yt-meta-title, .playlist-card-title, .import-log-name';

const scrollButtons = document.querySelectorAll('#title-scroll-choice button');
let scrollMode = localStorage.getItem(SCROLL_STORAGE_KEY);
if (!(scrollMode in SCROLL_SPEEDS)) scrollMode = 'slow';
let hoveredName = null; // the name of the list row under the mouse

function stopScroll(title) {
    if (title.scrollAnimation) title.scrollAnimation.cancel();
    title.scrollAnimation = null;
    title.removeAttribute('data-loop');
    title.style.textOverflow = '';
    title.style.textAlign = '';
}

// Start the movement of one name from the beginning (new text, new size or new setting).
function startScroll(title) {
    stopScroll(title);

    // A hidden element has width 0: nothing to do, the ResizeObserver calls again when it shows.
    const box = title.clientWidth;
    const text = title.scrollWidth;
    if (!SCROLL_SPEEDS[scrollMode] || !box || text <= box) return;

    // A second copy of the name follows the first one after a gap (CSS: [data-loop]::after). When the copy is where
    // the name was at the start, the animation begins again, so no jump is seen.
    title.style.textOverflow = 'clip';
    title.style.textAlign = 'left';
    title.setAttribute('data-loop', title.textContent);
    const distance = title.scrollWidth - text; // the name + the gap
    // It never stops. One step per pixel, so it does not redraw 60 times a second.
    title.scrollAnimation = title.animate([{ textIndent: '0px' }, { textIndent: -distance + 'px' }], {
        duration: distance / SCROLL_SPEEDS[scrollMode] * 1000,
        easing: 'steps(' + Math.round(distance) + ')',
        iterations: Infinity
    });
    if (title === songTitle && clearShown()) title.scrollAnimation.pause();
}

// The main title stands still while the × (clear the song) is shown: the mouse is over the title box.
const songTitle = document.getElementById('song-title');
const clearShown = () => songTitle.parentElement.matches('.has-song:hover');
songTitle.parentElement.addEventListener('mouseenter', () => {
    if (songTitle.scrollAnimation && clearShown()) songTitle.scrollAnimation.pause();
});
songTitle.parentElement.addEventListener('mouseleave', () => {
    if (songTitle.scrollAnimation) songTitle.scrollAnimation.play();
});

function hoverName(name) {
    if (name === hoveredName) return;
    if (hoveredName) stopScroll(hoveredName);
    hoveredName = name;
    if (name) startScroll(name);
}

// One listener for all lists, so new rows work by themselves.
document.addEventListener('mouseover', (e) => {
    const row = e.target.closest(SCROLL_ROWS);
    hoverName(row && row.querySelector(SCROLL_ROW_NAMES));
});
document.documentElement.addEventListener('mouseleave', () => hoverName(null));

function setTitleScroll(mode) {
    scrollMode = mode;
    scrollButtons.forEach(b => b.classList.toggle('selected', b.dataset.scroll === mode));
    scrollTitles.forEach(startScroll);
}

scrollButtons.forEach(b => {
    b.onclick = () => {
        localStorage.setItem(SCROLL_STORAGE_KEY, b.dataset.scroll);
        setTitleScroll(b.dataset.scroll);
    };
});

scrollTitles.forEach(title => {
    new MutationObserver(() => startScroll(title)).observe(title, { childList: true, characterData: true, subtree: true });
    new ResizeObserver(() => startScroll(title)).observe(title);
});

setTitleScroll(scrollMode);
// The pixel font may load after this script, and it changes the width of the text.
document.fonts.ready.then(() => scrollTitles.forEach(startScroll));
