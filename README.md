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

kaaninho's mp3 is a small pixel-art music player for YouTube, live radio and your own MP3 files. Its Mini Player can stay on top of your game while you play.

## Features

<details open>
<summary><b>🎵 Music and playlists</b></summary>
<br>

YouTube and your own MP3 files, playlists and a queue, import from Spotify or YouTube Music (a Spotify link takes the first 100 songs; for all of them, select the songs in Spotify, copy and paste them), and a broken song check. Every playlist is a cover card: a collage of its songs, or a picture you choose (Spotify imports bring their own picture). Without internet, a song from your computer plays.

<div align="center">
  <img src="assets/features/playlists.png" alt="playlists, queue and import" width="800">
</div>

</details>

<details>
<summary><b>📻 Live radio</b></summary>
<br>

A RADIO panel with live stations: Turkish pop, Latin, German pop and rap, jazz and more. Add your own station with its stream address (MP3, AAC or .m3u8), delete or sort them by dragging. A pixel radio and a live sound bar show while a station plays, also in the Mini Player and the widget. RADIO and VINYL buttons give the stream a retro sound.

<div align="center">
  <img src="assets/features/radio.png" alt="radio mode, station list, Mini Player and widget" width="800">
</div>

</details>

<details>
<summary><b>🎛️ Sound</b></summary>
<br>

Slow, Speed, Reverb, Bass, 8D and Muffle, an equalizer, sound modes, A-B loop, crossfade and a sleep timer.

<div align="center">
  <img src="assets/features/sound.png" alt="effect buttons, effect strength and equalizer" width="800">
</div>

</details>

<details>
<summary><b>💬 Discord status</b></summary>
<br>

Turn on DISCORD STATUS (settings > APP) and your profile says "Listening to kaaninho's mp3", with the song, its cover and a time bar. It is off at the start. When it is on, other people can see which song you play. It works while the Discord desktop app is open.

</details>

<details>
<summary><b>🪟 Mini Player</b></summary>
<br>

A small window that stays on top of your game or your work. It remembers its size. A game in true fullscreen mode hides every window above it (also the widget), so use its windowed or borderless mode.

<div align="center">
  <img src="assets/features/mini-player.png" alt="Mini Player and its buttons" width="800">
</div>

</details>

<details>
<summary><b>📌 Taskbar widget and keys</b></summary>
<br>

A small widget on the taskbar or anywhere on the screen. Media keys and global shortcuts work too: `Alt + P` play/pause, `Alt + Left / Right` previous/next, `Alt + + / -` volume.

<div align="center">
  <img src="assets/features/widget.png" alt="widget styles: card, line and mini" width="800">
</div>

</details>

<details>
<summary><b>🎨 Themes and look</b></summary>
<br>

16 color themes, three button styles (Basic, Retro and Soft), a wave progress bar you can click or drag, your own game screen color and UI size.

<div align="center">
  <img src="assets/features/themes.png" alt="five looks of the main view" width="800">
</div>

</details>

<details>
<summary><b>⚙️ Settings</b></summary>
<br>

Everything in one panel, one button back to default, and one click to update yt-dlp. The basketball game can be turned off to use less CPU.

<div align="center">
  <img src="assets/features/settings.png" alt="settings pages and the basketball game on and off" width="800">
</div>

</details>

### What you will not find

No ads · No account · No login panel

## Download

There is nothing to install. Download the `.exe` file from the **[Releases](https://github.com/halilkaandogan/kaaninhos-mp3/releases/latest)** page and double-click it. The ready-made app works on Windows.

**Windows SmartScreen:** the app is not signed, so Windows may say "Windows protected your PC" the first time. Click **More info**, then **Run anyway**.

<details>
<summary><b>Run it from the source</b></summary>
<br>

You need [Node.js](https://nodejs.org/) and a copy of `yt-dlp.exe` in the project folder (the app updates it once a day).

```bash
npm install     # install the packages (only once)
npm start       # run the app
npm run dist    # build the portable .exe (the result is in dist_build)
```

The app is built with Electron, so you can try it on Linux or macOS too. However, I only test and build it on Windows, so a few things (global shortcuts, the icon, `yt-dlp.exe`) may need small changes on other systems. If you see the error `Electron failed to install correctly`, run `npm rebuild electron`.

</details>

<details>
<summary><b>Project structure</b></summary>
<br>

```
main.js                     Main process: window, UI size, shortcuts, covers, link check, Discord status
index.html                  The page layout
widget.html                 The taskbar widget
src/css/                    All styles and themes (one file for each part)
src/js/renderer.js          Main logic: playback, controls, YouTube search
src/js/playlistsUI.js       The playlists panel
src/js/ytdlp.js             YouTube search, audio links, yt-dlp update
src/js/taskbar.js           Widget mode and taskbar preview buttons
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
assets/                     App icons and README pictures
```

</details>

<details>
<summary><b>Where your data is saved</b></summary>
<br>

The app saves everything in `%APPDATA%\kaaninhos-mp3`: `playlists.json` holds your playlists, the `covers` folder holds the album covers of your own files, `settings.json` holds the UI size and `widget.json` the place of the widget. Your theme, button style, game switch, game screen color, sound settings, Discord status, A-B loops and best game score are stored in the app's local storage.

</details>

## Notice

kaaninho's mp3 is a hobby project. It is not affiliated with or endorsed by Spotify, YouTube, YouTube Music or Discord. These names belong to their owners. The app does not host, store or sell any music.

The radio list only has links to public live streams that the stations offer for free. The app plays them directly from the station, it does not record, copy or re-send them. Some of the streams are run by third parties, not by the owners of the music or the brands they play. The names belong to their owners. If you own a station and want its link removed, please open an issue or write to halilkaandogan@hotmail.com.

## License

MIT
