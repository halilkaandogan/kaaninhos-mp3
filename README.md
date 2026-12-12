<div align="center">
  <img src="assets/icon.png" alt="kaaninho's mp3 logo" width="110" style="border-radius: 22px;">

  <h1>kaaninho's mp3</h1>
  <p><b>Your music, your games, one tiny retro player.</b></p>

  [![Download](https://img.shields.io/badge/Download-.exe-success?style=for-the-badge&logo=windows)](https://github.com/halilkaandogan/kaaninhos-mp3/releases/latest)
  ![Electron](https://img.shields.io/badge/Electron-191970?style=for-the-badge&logo=Electron&logoColor=white)
  ![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)

  <br/>
  <img src="assets/screenshot1.png" alt="kaaninho's mp3 main view" width="300">
</div>

<br/>

## Why should you use kaaninho's mp3?

**No ads. No account. No login panel.**
**Just open the app and listen to your songs.**

kaaninho's mp3 is a small pixel-art music player for YouTube and for your own MP3 files. It is light on your computer, using very little CPU and memory, and its Mini Player can stay on top of your game while you play.

## What you get

- **Play anything** - search YouTube or open your own MP3 files. Album covers are loaded for you.
- **Mini Player** - a small window that always stays on top. Move it, resize it, and use the audio effects right from it.
- **Playlists and queue** - create your own playlists, import them from Spotify or YouTube Music, and drag songs to change the queue order. Drop MP3 files or whole folders on the app to add them to a playlist, search for a song inside a playlist, and save your queue as a new playlist.
- **Playlist check** - the `CHECK` button finds deleted YouTube videos and moved or deleted files. Fix them with one click or delete them.
- **Audio effects** - Slow, Speed, Reverb, Bass, 8D and Muffle, each one a single click away. There is also a 3-band equalizer and sound modes (Radio, Vinyl, Club).
- **A-B loop** - repeat one part of a song again and again. The loop is saved for every song.
- **Smooth song changes** - songs can fade into each other (crossfade), and long silence at the end of a song is skipped.
- **Sleep timer** - the music fades out and stops after 15, 30 or 60 minutes, or it stops at the end of the song or the queue.
- **Customization** - open the settings panel (top right) to choose one of 16 color themes, switch the button style, pick the color of the game screen, change the UI size and set how strong each audio effect is. A long song name slides across its box (slow, fast or off). If YouTube songs stop playing, update yt-dlp with one click on the APP page. The APP page also tells you when there is a new version of the app. The app remembers your choices.
- **Basketball mini-game** - a little game to play while the music is on. Your best score is saved. You can turn it off to save CPU.
- **Global shortcuts** - control your music from any app or game: `Alt + P` play/pause, `Alt + Right` / `Alt + Left` next/previous song, `Alt + +` / `Alt + -` volume.

## Download

There is nothing to install. Download the `.exe` file from the **[Releases](https://github.com/halilkaandogan/kaaninhos-mp3/releases/latest)** page and double-click it. The ready-made app works on Windows.

**Windows SmartScreen:** the app is not signed, so Windows may say "Windows protected your PC" the first time. Click **More info**, then **Run anyway**.

## Run it from the source

You need [Node.js](https://nodejs.org/) and a copy of `yt-dlp.exe` in the project folder (the app updates it once a day).

```bash
npm install     # install the packages (only once)
npm start       # run the app
npm run dist    # build the portable .exe (the result is in dist_build)
```

The app is built with Electron, so you can try it on Linux or macOS too. However, I only test and build it on Windows, so a few things (global shortcuts, the icon, `yt-dlp.exe`) may need small changes on other systems. If you see the error `Electron failed to install correctly`, run `npm rebuild electron`.

### Project structure

```
main.js                     Main process: window, UI size, shortcuts, yt-dlp, covers, link check
index.html                  The page layout
src/css/style.css           All styles and themes
src/js/renderer.js          Main logic: playback, playlists, controls
src/js/queue.js             The queue (Up Next)
src/js/importUI.js          The import playlist popup
src/js/playbackTools.js     A-B loop, crossfade, skipping the end silence
src/js/miniPlayer.js        Mini Player
src/js/playlistTools.js     Drag and drop into playlists, playlist check
src/js/settings.js          Settings panel, yt-dlp update, sleep timer, version check
src/js/titleScroll.js       Scrolling of long song names
src/js/audioManager.js      Audio chain, effects, equalizer and sound modes (Web Audio)
src/js/playlist.js          Saving and loading playlists
src/js/playlistImporter.js  Spotify / YouTube Music import
src/js/game.js              The basketball game
assets/                     App icons and the screenshot
```

### Where your data is saved

The app saves everything in `%APPDATA%\kaaninhos-mp3`: `playlists.json` holds your playlists, the `covers` folder holds the album covers of your own files, and `settings.json` holds the UI size. Your theme, button style, game switch, game screen color, sound settings, A-B loops and best game score are stored in the app's local storage.

## License

MIT
