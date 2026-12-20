// game.js
// The small basketball mini-game (runs in the renderer, draws on <canvas id="game-canvas">).
// How it works: click the canvas -> the ball jumps (like it is in water). Put the ball in the hoop -> +1 point.
// Moving the app window also pushes the ball (see update()).
// Fonts: uses "Press Start 2P" (loaded in src/css/themes.css).
// Pause/resume: renderer.js can call window.pauseGameLoop() / window.resumeGameLoop()
//   (for example when the Mini Player is open, so the game does not use CPU for nothing).
// Flag window.isPipActive is set somewhere else (renderer.js) and is read at the bottom of this file.

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

// Make the canvas 2x bigger inside (sharper on high-DPI screens). CSS size stays the same.
// All the numbers in the game use this "scale", so do not mix with CSS pixels.
const scale = 2;
const rect = canvas.getBoundingClientRect();
canvas.width = rect.width * scale;
canvas.height = rect.height * scale;
const width = canvas.width;
const height = canvas.height;


let score = 0;
// Best score of all time, saved in localStorage. newBestShown = the "NEW BEST!" text was shown in this game already.
let bestScore = Number(localStorage.getItem('pixel_game_best')) || 0;
let newBestShown = false;
let bubbles = [];  // small white circles (water effect)
let popups = [];   // floating text like "+1"


// ---- Colors on the screen ----
// The background is CSS (#water-game-container). These are the things drawn on it, they depend on the background.
const GREY_COLORS = {
    text: 'rgba(29, 29, 29, 0.7)', best: 'rgba(29, 29, 29, 0.45)', board: '#999',
    netThin: 'rgba(255, 255, 255, 0.3)', net: 'rgba(255, 255, 255, 0.8)', bubble: 'rgba(255, 255, 255, 0.5)'
};
let colors = GREY_COLORS;

// color = 'default' (grey) or '#rrggbb'. Called by settings.js.
function setGameColor(color) {
    const box = document.getElementById('water-game-container');
    if (color === 'default') {
        box.style.background = ''; // the grey from the CSS
        box.style.borderColor = '';
        document.documentElement.style.removeProperty('--game-bg'); // the Mini Player uses the same background (miniPlayer.css)
        colors = GREY_COLORS;
    } else {
        const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
        const bottom = rgb.map(v => Math.round(v * 0.8)); // a bit darker at the bottom, like the grey one
        box.style.background = 'linear-gradient(to bottom, ' + color + ', rgb(' + bottom.join(', ') + '))';
        box.style.borderColor = 'rgb(' + rgb.map(v => Math.round(v * 0.6)).join(', ') + ')'; // the edge in the same color
        document.documentElement.style.setProperty('--game-bg', box.style.background);
        // How light the color is: 0 = black, 255 = white.
        const light = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
        if (light < 120) {
            colors = {
                text: 'rgba(255, 255, 255, 0.85)', best: 'rgba(255, 255, 255, 0.55)', board: '#ccc',
                netThin: 'rgba(255, 255, 255, 0.3)', net: 'rgba(255, 255, 255, 0.8)', bubble: 'rgba(255, 255, 255, 0.35)'
            };
        } else if (light > 205) { // a white net cannot be seen on a very light color
            colors = {
                text: 'rgba(29, 29, 29, 0.7)', best: 'rgba(29, 29, 29, 0.45)', board: '#888',
                netThin: 'rgba(0, 0, 0, 0.18)', net: 'rgba(0, 0, 0, 0.4)', bubble: 'rgba(0, 0, 0, 0.15)'
            };
        } else {
            colors = { ...GREY_COLORS, board: '#666' };
        }
    }
    draw(); // the ball may be resting, so draw again now
}
window.setGameColor = setGameColor;

// ---- Physics settings (change these to change how the ball feels) ----
const gravity = 0.07;      // pulls the ball down
const buoyancy = -0.03;    // pushes up (water). Real force = gravity + buoyancy = 0.04
const friction = 0.975;    // slows the ball every frame (closer to 1 = slides more)
const wallBounce = -0.5;   // negative = go the other way, 0.5 = loses half speed on bounce
// Last window position, to find how much the user moved the window
let lastWinX = window.screenX, lastWinY = window.screenY;

// The ball. x,y = center. vx,vy = speed. radius uses scale.
const ball = {
    x: width / 3, y: height - 20,
    vx: 0, vy: 0,
    radius: 9 * scale,
    color: '#ff7f50', lineColor: '#8b4500',
    rotation: 0
};
// The hoop on the right side.
//   x = left end of the rim, w = rim width, rimY = height of the rim
//   netBottomY = where the net ends (ball passes here = score)
//   backboardX = x of the board (ball bounces on it)
//   ballInNet = true while the ball is falling inside the net (special mode)
const hoop = {
    x: width - 65 * scale,
    rimY: height / 2 - 4,        // a bit lower than the middle (the screen is taller now)
    netBottomY: height / 2 + 51,
    w: 38 * scale,
    backboardX: width - 15,
    ballInNet: false
};

// Show a text (like "+1") in the middle. It moves up and disappears (timer = frames).
function createPopup(text) {
    popups.push({ text, x: width/2, y: height/2, timer: 45 });
}

// After a point: if the score is higher than the best score, save it.
// "NEW BEST!" is shown one time, when the old best is passed (not in the very first game, when the best is 0).
function updateBestScore() {
    if (score <= bestScore) return;
    if (bestScore > 0 && !newBestShown) {
        newBestShown = true;
        // A bit later, so it does not cover the "+1" text.
        setTimeout(() => createPopup("NEW BEST!"), 400);
    }
    bestScore = score;
    localStorage.setItem('pixel_game_best', String(bestScore));
}

// Add one water bubble. If speed is not given, it is random.
function createBubble(x, y, speed) {
    bubbles.push({ x: x, y: y, speed: speed || (1 + Math.random() * 3), size: Math.random() * 4 * scale });
}

// Click on the canvas = push the ball.
// Ball always goes up. Left half click -> ball goes right, right half click -> ball goes left.
// Plus a small random push so every click is a bit different.
canvas.addEventListener('mousedown', (e) => {
    const r = canvas.getBoundingClientRect();
    const clickX = (e.clientX - r.left) * scale;
    
    for (let i = 0; i < 6; i++) createBubble(clickX + (Math.random() - 0.5) * 20, height);
    ball.vy -= 5 + Math.random() * 2;
    if (clickX < width / 2) ball.vx += 3 + Math.random() * 2;
    else ball.vx -= 3 + Math.random() * 2;
    ball.vx += (Math.random() - 0.5);
});


// Game logic. Runs one time every frame (called from loop()).
function update() {
    // MODE 1: ball is inside the net. Normal physics is off, ball falls and moves to the net center.
    if (hoop.ballInNet) {
        ball.vy += 0.25; ball.vx *= 0.6;
        ball.x += ((hoop.x + hoop.w / 2) - ball.x) * 0.15; // pull to the center of the hoop
        ball.y += ball.vy; ball.x += ball.vx;
        // ball passed the bottom of the net -> SCORE
        if (ball.y > hoop.netBottomY) {
            score++; createPopup("+1");
            for (let i = 0; i < 15; i++) createBubble(ball.x, ball.y, 4);
            updateBestScore();
            hoop.ballInNet = false;
        }
        // ball went back up over the rim -> no score, leave net mode
        if (ball.y < hoop.rimY - 10) hoop.ballInNet = false;
        return; // skip the normal physics below
    }

    // MODE 2: normal physics.

    // Window shake: if the user drags the app window, the ball moves in the opposite direction.
    // We ignore very big jumps (>= 50 px), because that is not dragging (for example the window snapped or the screen changed).
    const dX = window.screenX - lastWinX; const dY = window.screenY - lastWinY;
    if (Math.abs(dX) > 0 && Math.abs(dX) < 50) ball.vx -= dX * 0.1;
    if (Math.abs(dY) > 0 && Math.abs(dY) < 50) ball.vy -= dY * 0.1;
    lastWinX = window.screenX; lastWinY = window.screenY;

    // Gravity, friction and move the ball
    ball.vy += gravity + buoyancy;
    ball.vx *= friction; ball.vy *= friction;
    ball.x += ball.vx; ball.y += ball.vy;
    ball.rotation += ball.vx * 0.05; // ball turns when it moves left/right

    // Bounce on the 4 walls of the canvas
    if (ball.x + ball.radius > width) { ball.x = width - ball.radius; ball.vx *= wallBounce; }
    if (ball.x - ball.radius < 0) { ball.x = ball.radius; ball.vx *= wallBounce; }
    if (ball.y + ball.radius > height) { ball.y = height - ball.radius; ball.vy *= wallBounce; }
    if (ball.y - ball.radius < 0) { ball.y = ball.radius; ball.vy *= wallBounce; }

    // Backboard: ball cannot go through it (only near the hoop height)
    if (ball.x + ball.radius > hoop.backboardX && ball.y < hoop.rimY + 40 && ball.y > hoop.rimY - 60) {
        ball.x = hoop.backboardX - ball.radius; ball.vx *= wallBounce;
    }

    // Enter the net: ball is going DOWN, at rim height, and between the two rim ends
    // (5 px margin on each side) -> start net mode
    if (ball.vy > 0 && ball.y > hoop.rimY && ball.y < hoop.rimY + 15) {
        if (ball.x > hoop.x + 5 && ball.x < hoop.x + hoop.w - 5) { hoop.ballInNet = true; ball.vy *= 0.5; }
    }

    // Rim ends: the ball hits the left or right end of the rim and bounces back
    if (!hoop.ballInNet && ball.vy > 0) {
        if (Math.abs(ball.x - hoop.x) < 8 && Math.abs(ball.y - hoop.rimY) < 8) { ball.vy *= -0.7; ball.vx *= -0.7; }
        if (Math.abs(ball.x - (hoop.x + hoop.w)) < 8 && Math.abs(ball.y - hoop.rimY) < 8) { ball.vy *= -0.7; ball.vx *= -0.7; }
    }
}


// Draw everything. Runs every frame after update(). Order = back to front.
function draw() {
    ctx.clearRect(0, 0, width, height);

    // Backboard (grey) + small red square on it
    ctx.fillStyle = colors.board; ctx.fillRect(hoop.backboardX, hoop.rimY - 35, 6, 50);
    ctx.fillStyle = '#c0392b'; ctx.fillRect(hoop.backboardX + 2, hoop.rimY - 10, 4, 4);

    // Net, thin lines (3 lines inside, transparent white)
    ctx.beginPath();
    const netTopY = hoop.rimY; const netBotY = hoop.netBottomY;
    for (let i = 1; i < 4; i++) {
        let xTop = hoop.x + (hoop.w / 4) * i; let xBot = (hoop.x + 10) + ((hoop.w - 20) / 4) * i;
        ctx.moveTo(xTop, netTopY); ctx.lineTo(xBot, netBotY);
    }
    ctx.strokeStyle = colors.netThin; ctx.lineWidth = 1; ctx.stroke();
    
    // Net, thick lines (outer lines + the middle horizontal line)
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
        let xTop = hoop.x + (hoop.w / 4) * i; let xBot = (hoop.x + 10) + ((hoop.w - 20) / 4) * i;
        ctx.moveTo(xTop, netTopY); ctx.lineTo(xBot, netBotY);
    }
    const midY = netTopY + (netBotY - netTopY) / 2;
    ctx.moveTo(hoop.x + 5, midY); ctx.lineTo(hoop.x + hoop.w - 5, midY);
    ctx.strokeStyle = colors.net; ctx.lineWidth = 1.5; ctx.stroke();

    // Rim (red thick line)
    ctx.beginPath();
    ctx.moveTo(hoop.x, hoop.rimY); ctx.lineTo(hoop.x + hoop.w, hoop.rimY);
    ctx.strokeStyle = '#ad4141'; ctx.lineWidth = 4 * scale; ctx.lineCap = 'round'; ctx.stroke();

    // Ball: save state, move to the ball center, rotate, draw circle + cross lines, restore
    ctx.save(); ctx.translate(ball.x, ball.y); ctx.rotate(ball.rotation);
    ctx.beginPath(); ctx.arc(0, 0, ball.radius, 0, Math.PI * 2);
    ctx.fillStyle = ball.color; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = ball.lineColor; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-ball.radius, 0); ctx.lineTo(ball.radius, 0); ctx.moveTo(0, -ball.radius); ctx.lineTo(0, ball.radius); ctx.stroke();
    ctx.restore();

    drawBubblesAndScore();
}

// Draw bubbles, popup texts and the score. Also moves them and removes the old ones.
// NOTE: the code removes items with splice inside forEach. This can skip one item
// in the same frame, but it is not visible in practice.
function drawBubblesAndScore() {
    // Bubbles go up. Remove when they leave the top of the canvas.
    ctx.fillStyle = colors.bubble;
    bubbles.forEach((b, i) => {
        ctx.beginPath(); ctx.arc(b.x, b.y, b.size, 0, Math.PI * 2); ctx.fill();
        b.y -= b.speed; if (b.y < -10) bubbles.splice(i, 1);
    });

    // Popup texts (like "+1") go up slowly. Removed when timer ends.
    popups.forEach((p, i) => {
        ctx.fillStyle = colors.text; ctx.font = '10px "Press Start 2P", cursive';
        ctx.textAlign = 'center'; ctx.fillText(p.text, p.x, p.y);
        p.y -= 0.5; p.timer--; if (p.timer <= 0) popups.splice(i, 1);
    });
    ctx.textAlign = 'left';

    // Score at the top-left corner, the best score at the bottom-left corner
    ctx.font = '16px "Press Start 2P", cursive';
    ctx.fillStyle = colors.text;
    ctx.fillText("PTS:" + score, 15, 25);
    // Same size as PTS: a smaller size is under 7 screen pixels, and this font cannot draw its letters there.
    ctx.font = '16px "Press Start 2P", cursive';
    ctx.fillStyle = colors.best;
    ctx.fillText("BEST:" + bestScore, 15, height - 12);
}

// ---- Game loop ----
let gameAnimId = null;    // id from requestAnimationFrame. null = no frame is waiting
let gameSleepTimer = null; // id of the slow timer used while the ball is resting (see below)

// The ball is resting when it lies on the floor, does not move, and nothing else is animating.
// Then we do not need to draw 60 frames per second, the picture would be the same.
function isGameResting() {
    return !hoop.ballInNet
        && bubbles.length === 0 && popups.length === 0
        && ball.y + ball.radius >= height - 1
        && Math.abs(ball.vx) < 0.05 && Math.abs(ball.vy) < 0.3;
}

// One frame: update the logic, draw, then ask the browser for the next frame.
// If the ball is resting, we stop drawing and only look at the window position 4 times per second.
function loop() {
    update();
    draw();
    if (isGameResting()) {
        ball.vx = 0;
        ball.vy = 0;
        gameAnimId = null;
        gameSleepTimer = setTimeout(checkGameWake, 250);
    } else {
        gameAnimId = requestAnimationFrame(loop);
    }
}

// While sleeping: if the user moved the window, wake up (the ball must move). A click also wakes the game (see below).
function checkGameWake() {
    gameSleepTimer = null;
    if (window.screenX !== lastWinX || window.screenY !== lastWinY) {
        wakeGame();
    } else {
        gameSleepTimer = setTimeout(checkGameWake, 250);
    }
}

// Go back to normal 60 fps drawing.
function wakeGame() {
    if (gameSleepTimer) {
        clearTimeout(gameSleepTimer);
        gameSleepTimer = null;
    }
    if (!gameAnimId) gameAnimId = requestAnimationFrame(loop);
}

// A click pushes the ball, so the loop must run again.
canvas.addEventListener('mousedown', wakeGame);

// Stop the loop (saves CPU when the game is not visible)
function pauseGameLoop() {
    if (gameAnimId) {
        cancelAnimationFrame(gameAnimId);
        gameAnimId = null;
    }
    if (gameSleepTimer) {
        clearTimeout(gameSleepTimer);
        gameSleepTimer = null;
    }
}

// Start the loop again. If it is already running (or sleeping), do nothing.
// We reset the window position and the ball speed first, because while the game was paused the window
// could move, and the ball would get a big jump.
function resumeGameLoop() {
    if (gameAnimId || gameSleepTimer) return;
    if (window.gameFrozen) return; // the game is turned off in the settings (settings.js)
    lastWinX = window.screenX;
    lastWinY = window.screenY;
    ball.vx = 0;
    ball.vy = 0;
    gameAnimId = requestAnimationFrame(loop);
}

// Make these two functions global, so renderer.js can call them
window.pauseGameLoop = pauseGameLoop;
window.resumeGameLoop = resumeGameLoop;

// When the app is hidden (minimized / another tab) -> pause.
// When it is visible again -> resume, but NOT if the Mini Player (PiP) is active
// (window.isPipActive is set by renderer.js).
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        pauseGameLoop();
    } else if (!window.isPipActive) {
        resumeGameLoop();
    }
});

// Start the game when this file loads
resumeGameLoop();
