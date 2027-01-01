# Gnomish Shell

[Русский](README.md) | **English**

A GNOME-style desktop for Windows 11: a top bar instead of the taskbar, an overview of all windows on the Win key, a dock, an app grid, a calendar and quick settings.

![The overview: every window on one screen, search and the dock](docs/images/overview.png)

<sub>The windows, apps and music in the pictures are made up; the interface is real.</sub>

The interface is in English; Russian can be chosen in Gnomish Center. Names of apps and devices come from Windows, in its own language.

## Install

1. Download `Gnomish-Shell-Setup-<version>.zip` from [Releases](https://github.com/g1miks/GNOMISH-SHELL/releases/latest).
2. Extract the whole archive.
3. Run `Gnomish Setup.exe` and follow the steps. No administrator rights are needed.

**Windows may show a SmartScreen warning.** The installer is not digitally signed. If you downloaded it from this page and trust it, choose "More info" → "Run anyway". You can also build it yourself: `npm install`, then `npm run setup`.

**To uninstall**, use Settings → Apps → Installed apps, or Gnomish Center. The Windows taskbar comes back.

Requires 64-bit Windows 11 (x64). Windows 10 and ARM have not been tested.

## Features

- **Overview and apps:** tap Win to see every window, live, so a video keeps playing; start typing to find an app, or click the magnifier in the field to find Windows settings and files as well; pin apps to the dock.
- **Workspaces** as in GNOME: thumbnails in the overview, windows dragged between them, always an empty one at the end. Win+PageUp and Win+PageDown switch, with Shift the window comes along. They are the real Windows desktops.
- **Alt+Tab** in the same style, with live windows; the cross, a middle click, Delete or W closes one.
- **Calendar** with Windows notifications and a media player.
- **Sound:** the volume of each program, and the choice of speakers, headphones and microphone.
- **Gnomish Center:** colours, clock, bar icons, dock, Win key, start at sign-in.
- A bar on every monitor; it hides under full-screen games and videos.
- The keyboard language on the bar, as a flag or as letters; a click switches it.
- The system menu (as Win+X in Windows) on a right click on "Show apps" in the dock.
- Wi-Fi in quick settings: pick a network and join it.
- Screen recording with sound: a button in the menu or Ctrl+Shift+Alt+R.
- Live Wallpaper Engine wallpapers in the overview.
- Battery level of a wireless mouse and headset, asked from the receiver itself: many models of Logitech, Razer, SteelSeries, HyperX, Corsair, ASUS ROG, VXE, ATK, VGN, Pulsar, Glorious, MCHOSE, JBL, Sony INZONE, Jabra and others, and Bluetooth devices whose level Windows knows.

**Only a VXE R1 SE+ mouse and an MCHOSE V9 Pro 2 headset have been tested on real hardware.** The others follow documented protocols and were checked with recorded answers. The exact list is in [`src/charge`](src/charge). If your device is missing or shows a wrong level, please open an [issue](https://github.com/g1miks/GNOMISH-SHELL/issues).

## Good to know

- The shell runs on top of Windows and does not change system files. It hides the taskbar and brings it back on exit; if the shell crashes, a separate process does that.
- To open the overview with the Win key, the shell installs a system-wide keyboard hook. Key presses are not stored anywhere. The code is in [`src/keyhook-worker.js`](src/keyhook-worker.js). Antivirus or anti-cheat software may object to it.
- Once a day the installed shell asks GitHub whether there is a new version and downloads it by itself: in the background and never during a game. It is installed the next time the shell starts, and if it does not work, the previous version comes back. Every update is signed with the author's key; nobody else's is installed. To switch it off: Gnomish Center → System → Update automatically.
- The shell's own code makes no other internet requests and sends nothing about you or your computer. Settings and the log stay on your computer, in `%APPDATA%\gnomish-shell`.
- It is built on Electron, so it takes about 300 MB on disk.

## Build from source

You need Node.js and Windows 11.

```powershell
git clone https://github.com/g1miks/GNOMISH-SHELL.git
cd GNOMISH-SHELL
npm install
npm start          # run
npm run quit       # close
npm run setup      # build the installer into dist
```

If `npm start` says Electron is not installed, run `node node_modules\electron\install.js`: newer npm versions do not run install scripts by themselves.

More details, in Russian: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

[MIT](LICENSE). Uses [Electron](https://github.com/electron/electron) and [koffi](https://koffi.dev), both MIT. Battery levels are read with protocols documented by other projects, above all [Battery Hub](https://github.com/battery-hub/battery-hub); see [THIRD-PARTY.md](THIRD-PARTY.md).

This is an independent project. It is not affiliated with or endorsed by the GNOME Foundation or Microsoft; GNOME, Windows and the names of the devices are trademarks of their owners.
