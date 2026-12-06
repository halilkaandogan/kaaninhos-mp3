<div align="center">
  <img src="assets/icon.png" alt="kaaninho's mp3 logo" width="100" style="border-radius: 20px; margin-bottom: 20px;">
  
  <h1>kaaninho's mp3</h1>
  <p><i>A simple, retro desktop music player.</i></p>
  
  ![Electron](https://img.shields.io/badge/Electron-191970?style=for-the-badge&logo=Electron&logoColor=white)
  ![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
  ![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)
  [![Download](https://img.shields.io/badge/Download-.exe-success?style=for-the-badge&logo=windows)](https://github.com/halilkaandogan/kaaninhos-mp3/releases/latest)
</div>

<br/>

## About
I made **kaaninho's mp3** because I wanted a small music player for my desktop that just works.

**No ads. No account. No login.** Open it, search a song, and press play.

It plays music from YouTube or from your own files, with a retro pixel-art look. It is light, it stays on top of your games, and it is easy to use. If you like retro design and want some music while you study or play, I think you will like it.

<div align="center">
  <img src="assets/screenshot1.png" alt="Main View" width="300" style="border-radius: 10px; box-shadow: 0px 4px 10px rgba(0,0,0,0.2);">
  <p><i>Main View</i></p>
</div>

<br/>

## Features
- **Search & Play:** Search for any song on YouTube and play it right away.
- **Mini Player:** Keep a small, resizable player always on top while you play games or browse. It shows the album art with a soft glow.
- **Local MP3 Files:** Play your own music files. Album covers are loaded automatically.
- **Queue:** Add songs to the queue, change their order with drag and drop, and control what plays next.
- **Playlists:** Make your own playlists, or import public playlists from Spotify and YouTube Music.
- **Audio Effects:** Use Slow, Speed, Reverb, Bass Boost, 8D Audio, and Muffle with one click.
- **Smart Cache:** Songs start fast because stream links are saved for a short time.
- **Safe by Design:** Song names are cleaned before they are shown, links are checked before use, and the app only loads its own files.
- **Global Shortcuts:** Control your music from any app or game: `Alt + P` to play or pause, `Alt + Right` / `Alt + Left` for next or previous, and `Alt + +` / `Alt + -` to change the volume.
- **Themes:** Change the colors with one click (Default, Black, Yellow, Pink, Blue).
- **Mini-Game:** Play a small basketball game while you listen.

## Download & Install
You do not need to install anything. Download the `.exe` file from the **[Releases](https://github.com/halilkaandogan/kaaninhos-mp3/releases/latest)** page and open it.

## For Developers
If you want to run the project from the source code:

1. Clone this repository.
2. Make sure you have [Node.js](https://nodejs.org/) installed.
3. Download `yt-dlp.exe` and place it in the root folder. The app updates it by itself once a day.
4. Open your terminal in the folder and run:

```bash
npm install
npm start
```

> **Note for Linux / npm 10+ users:** If you see `Error: Electron failed to install correctly...`, run:
> ```bash
> npm rebuild electron
> npm start
> ```

To build the `.exe` file:
```bash
npm run dist
```

## License
MIT
