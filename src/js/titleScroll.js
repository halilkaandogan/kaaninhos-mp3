// titleScroll.js = a name that does not fit slides to the left and comes again from the right.
// Always: the title, the song name of a radio station and the name of the open playlist (while its panel is
// open). Only under the mouse: the Mini Player name (it stays on top of other apps, so it should cost no CPU
// there) and list rows and cards. SONG NAME SCROLL = OFF cuts every name with "...".
// The other files only change the text, this file sees it by itself.

const SCROLL_SPEED = 30; // pixels per second
const SCROLL_STORAGE_KEY = 'pixel_title_scroll';

// The names that are watched for a new text or size.
const scrollTitles = ['song-title', 'song-artist', 'pip-song-title', 'current-playlist-title'].map(id => document.getElementById(id));
// Rows and cards of the lists, and the name inside them.
const SCROLL_ROWS = '.fav-item, .yt-item, .playlist-card, .import-log-item';
const SCROLL_ROW_NAMES = '.row-title, .yt-meta-title, .playlist-card-title, .import-log-name';

const scrollButtons = document.querySelectorAll('#title-scroll-choice button');
let scrollOn = localStorage.getItem(SCROLL_STORAGE_KEY) !== 'off'; // ON at the first start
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
    if (!scrollOn || !box || text <= box) return;
    if (title === pipTitle && !miniPlayer.matches(':hover')) return;
    if (title.id === 'song-artist' && !isRadio()) return; // only the song name of a station slides there
    if (title.id === 'current-playlist-title' && !listPanel.classList.contains('active')) return; // panel closed

    // A second copy of the name follows the first one after a gap (CSS: [data-loop]::after). When the copy is where
    // the name was at the start, the animation begins again, so no jump is seen.
    title.style.textOverflow = 'clip';
    title.style.textAlign = 'left';
    title.setAttribute('data-loop', title.textContent);
    const distance = title.scrollWidth - text; // the name + the gap
    // It never stops. One step per pixel, so it does not redraw 60 times a second.
    title.scrollAnimation = title.animate([{ textIndent: '0px' }, { textIndent: -distance + 'px' }], {
        duration: distance / SCROLL_SPEED * 1000,
        easing: 'steps(' + Math.round(distance) + ')',
        iterations: Infinity
    });
    if (title === songTitle && clearShown()) title.scrollAnimation.pause();
}

// The name of the open list only slides while its panel is open, so a closed panel costs no CPU.
const listPanel = document.getElementById('playlist-sidebar');
new MutationObserver(() => startScroll(document.getElementById('current-playlist-title')))
    .observe(listPanel, { attributeFilter: ['class'] });

// The main title stands still while the × (clear the song) is shown: the mouse is over the title box.
const songTitle = document.getElementById('song-title');
const clearShown = () => songTitle.parentElement.matches('.has-song:hover');
songTitle.parentElement.addEventListener('mouseenter', () => {
    if (songTitle.scrollAnimation && clearShown()) songTitle.scrollAnimation.pause();
});
songTitle.parentElement.addEventListener('mouseleave', () => {
    if (songTitle.scrollAnimation) songTitle.scrollAnimation.play();
});

// The Mini Player name slides while the mouse is anywhere on the Mini Player.
const pipTitle = document.getElementById('pip-song-title');
const miniPlayer = document.getElementById('pip-player-container');
miniPlayer.addEventListener('mouseenter', () => startScroll(pipTitle));
miniPlayer.addEventListener('mouseleave', () => stopScroll(pipTitle));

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

function setTitleScroll(on) {
    scrollOn = on;
    scrollButtons.forEach(b => b.classList.toggle('selected', (b.dataset.scroll === 'on') === on));
    scrollTitles.forEach(startScroll);
}

scrollButtons.forEach(b => {
    b.onclick = () => {
        localStorage.setItem(SCROLL_STORAGE_KEY, b.dataset.scroll);
        setTitleScroll(b.dataset.scroll === 'on');
    };
});

scrollTitles.forEach(title => {
    new MutationObserver(() => startScroll(title)).observe(title, { childList: true, characterData: true, subtree: true });
    new ResizeObserver(() => startScroll(title)).observe(title);
});

setTitleScroll(scrollOn);
