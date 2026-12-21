<p align="center">
  <img src="assets/App Banner.png" alt="RClone Manager">
</p>

<h1 align="center">RClone Manager</h1>

<p align="center">
  <a href="README.md">🇺🇸 English</a> •
  <a href="README.tr-TR.md">🇹🇷 Türkçe</a> •
  <a href="README.zh-CN.md">🇨🇳 简体中文</a> •
  <a href="README.zh-TW.md">🇹🇼 繁體中文</a> •
  <a href="README.fr-FR.md">🇫🇷 Français</a> •
  <a href="README.es-ES.md">🇪🇸 Español</a> •
  <a href="README.pt-BR.md">🇧🇷 Português-Brasil</a> •
  <a href="README.ru-RU.md">🇷🇺 Русский</a> •
  <a href="README.ja-JP.md">🇯🇵 日本語</a> •
  <a href="README.sk-SK.md">🇸🇰 Slovenčina</a> •
  <a href="CONTRIBUTING.md#adding-translations">Help to translate</a> •
  <a href="https://crowdin.com/project/rclone-manger">Crowdin</a>
</p>

<p align="center">
  <b>A powerful, cross-platform GUI for managing Rclone remotes with style and ease.</b><br>
  <i>Built with Angular 22 + Tauri · Linux • Windows • macOS • Android (Beta) • Server (Docker) • ARM Support</i>
</p>

<p align="center">
  <a href="https://hakanismail.info/zarestia/rclone-manager/architecture">
    <img src="https://img.shields.io/badge/Architecture-Specification-blueviolet?style=for-the-badge" alt="Architecture Specification">
  </a>
</p>

<p align="center">
  <a href="https://hakanismail.info/zarestia/rclone-manager/docs">
    <img src="https://img.shields.io/badge/📚_Documentation_Wiki-blue?style=flat-square" alt="Documentation">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/releases">
    <img src="https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat-square&color=2ec27e" alt="Latest Release">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/releases">
    <img src="https://img.shields.io/github/downloads/Zarestia-Dev/rclone-manager/total?style=flat-square&color=e66100" alt="Downloads">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/blob/master/LICENSE">
    <img src="https://img.shields.io/github/license/Zarestia-Dev/rclone-manager?style=flat-square&color=9141ac" alt="License">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/stargazers">
    <img src="https://img.shields.io/github/stars/Zarestia-Dev/rclone-manager?style=flat-square&color=3584e4" alt="Stars">
  </a>
  <a href="https://crowdin.com/project/rclone-manger">
    <img src="https://badges.crowdin.net/rclone-manger/localized.svg?style=flat-square" alt="Crowdin Status">
  </a>
</p>

---

## Overview

**RClone Manager** simplifies remote file management and synchronization. Using Rclone as its backbone, it offers a desktop environment with a built-in file manager (**Nautilus**) to transfer, mount, and serve remote files effortlessly.

- 📂 **Nautilus File Manager:** Browse, edit, move, copy, rename, and delete remote files.
- 👁️ **File Viewer:** Inline previews for videos, images, PDFs, audio, and text.
- ⚡ **Visual Workflows:** Design and automate multi-step cloud pipelines with an interactive node-based canvas, cron triggers, folder watchers, and instant alert notifications.
- 🚀 **Quick Runs:** Trigger one-click cloud operations and custom CLI flag presets directly from a status-aware card grid.
- ⚙️ **Mount & Serve:** Easy mount controls and serve management (WebDAV, SFTP, HTTP, FTP).
- 🔄 **Job Watcher:** Real-time transfer monitoring and bandwidth control.
- 📱 **Android SAF & DocumentsProvider:** Access cloud remotes natively in system file pickers via Storage Access Framework and in-process VFS mount bridge without root.
- 🌐 **Server Mode:** Run it on a server, NAS or VPS with Docker or the server packages, and use it from your browser. See [Server & Docker](#server--docker).

---

## Screenshots

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dark-ui.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/desktop-ui.png">
    <img alt="RClone Manager - Dashboard" src="assets/desktop-ui.png" width="90%">
  </picture>
  <br>
  <sub>Dashboard - Quick Runs, Mounts & remote overview at a glance</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Workflow Builder" src="assets/workflow-builder.png" width="90%">
  <br>
  <sub>Workflow Builder - Design and automate multi-step cloud pipelines on an interactive node canvas</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Nautilus File Manager" src="assets/nautilus.png" width="90%">
  <br>
  <sub>Nautilus - Browse, transfer, and manage files across all your remotes</sub>
</p>

<p align="center">
  <i>📖 Want to see more? Check out the <b><a href="https://hakanismail.info/zarestia/rclone-manager/docs/gallery">Wiki Gallery</a></b> for all features.</i>
</p>

---

## Installation & Downloads

Install RClone Manager using your preferred package manager, or download standalone binaries directly from the [Releases](https://github.com/Zarestia-Dev/rclone-manager/releases) page.

### Linux

| Source              | Version                                                                                                                                                                                 | Install Command / Download                                                                                                            |
| :------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| **AUR**             | [![AUR Version](https://img.shields.io/aur/version/rclone-manager?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager)                                   | `yay -S rclone-manager`                                                                                                               |
| **AUR (Git)**       | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-git?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-git)                           | `yay -S rclone-manager-git`                                                                                                           |
| **Flathub**         | [![Flathub](https://img.shields.io/flathub/v/io.github.zarestia_dev.rclone-manager?style=flat&label=&color=2ec27e)](https://flathub.org/apps/io.github.zarestia_dev.rclone-manager)     | `flatpak install io.github.zarestia_dev.rclone-manager`                                                                               |
| **Direct Download** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [Latest Releases (.deb, .rpm, .pkg.tar.zst, .AppImage, Portable zip)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guide:** [Wiki: Installation - Linux](https://hakanismail.info/zarestia/rclone-manager/docs/installation-linux) (troubleshooting Flatpak, snapshots, etc.)

### macOS

| Source              | Version                                                                                                                                                                                                        | Install Command / Download                                                                                 |
| :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Homebrew**        | [![Homebrew Version](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/homebrew-zarestia/blob/main/Casks/rclone-manager.rb) | `brew tap Zarestia-Dev/zarestia && brew trust zarestia-dev/zarestia && brew install --cask rclone-manager` |
| **Direct Download** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                        | [DMG, Portable app ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                    |

> 📚 **Guide:** [Wiki: Installation - macOS](https://hakanismail.info/zarestia/rclone-manager/docs/installation-macos) (macFUSE & Gatekeeper fixes)

### Windows

| Source              | Version                                                                                                                                                                                                           | Install Command / Download                                                                     |
| :------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| **Winget**          | [![Winget Version](https://img.shields.io/winget/v/RClone-Manager.rclone-manager?style=flat&label=&color=2ec27e)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/r/RClone-Manager/rclone-manager) | `winget install RClone-Manager.rclone-manager`                                                 |
| **Chocolatey**      | [![Chocolatey Version](https://img.shields.io/chocolatey/v/rclone-manager?style=flat&label=&color=2ec27e)](https://community.chocolatey.org/packages/rclone-manager)                                              | `choco install rclone-manager`                                                                 |
| **Scoop**           | [![Scoop Version](https://img.shields.io/scoop/v/rclone-manager?bucket=extras&style=flat&label=&color=2ec27e)](https://github.com/ScoopInstaller/Extras/blob/master/bucket/rclone-manager.json)                   | `scoop bucket add extras && scoop install rclone-manager`                                      |
| **Direct Download** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                           | [Setup EXE, MSI, Portable ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guide:** [Wiki: Installation - Windows](https://hakanismail.info/zarestia/rclone-manager/docs/installation-windows) (WinFsp mounting requirements & SmartScreen)

### Android (Beta)

| Source              | Version                                                                                                                                                                                 | Install Command / Download                                                                                            |
| :------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **Direct Download** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [APK Downloads (arm64-v8a, armeabi-v7a, x86_64, x86)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📱 **Storage Access Framework (SAF):** Features native `DocumentsProvider` (`RcloneDocumentsProvider`) integration and an in-process VFS mount bridge, exposing mounted cloud remotes directly to Android system file pickers and external apps without requiring root or `/dev/fuse`.
>
> 📚 **Guide:** [Wiki: Android Support (Beta)](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android) (Go engine / librclone details, SAF provider & setup)

### Server & Docker

Runs on a server, NAS or another computer and is used from the browser. Docker is the easiest way to start; the server packages add a system tray on Linux and Windows desktops.

| Source              | Version                                                                                                                                                                                                                | Install Command / Download                                                                                                                                         |
| :------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker**          | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager) | `docker compose up -d` with [docker-compose.yml](docker-compose.yml), or see [Quick start with Docker](backend/server/README.md#quick-start-with-docker)           |
| **AUR**             | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-server?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-server)                                                    | `yay -S rclone-manager-server`                                                                                                                                     |
| **Direct Download** | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v)           | [Server Releases (.deb, .rpm, .pkg.tar.zst, Setup EXE, MSI, ZIP for Linux, Windows and macOS)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) |

> 📚 **Guide:** [RClone Manager Server](backend/server/README.md) (Docker volumes, authentication, HTTPS, systemd service, reverse proxies) · [Wiki: Installation - Server](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server)

> 🛠️ **System Requirements:** Mounting drives requires WinFsp (Windows), macFUSE (macOS), or FUSE3 (Linux). Rclone itself is downloaded automatically if missing; the Android app has it built in. See [Wiki: System Requirements](https://hakanismail.info/zarestia/rclone-manager/docs/Installation#%EF%B8%8F-dependencies).

---

## Development & Support

- **Building from Source:** Refer to the [Building Guide](https://hakanismail.info/zarestia/rclone-manager/docs/building).
- **Code Quality:** Check out [LINTING.md](LINTING.md) for style guidelines.
- **Troubleshooting:** Visit our [Troubleshooting Wiki](https://hakanismail.info/zarestia/rclone-manager/docs/troubleshooting).

---

## Contributing

We welcome contributions of all forms!

- 🌍 **Translations:** Join the [Crowdin Project](https://crowdin.com/project/rclone-manger) or read the [Translation Guide](CONTRIBUTING.md#adding-translations).
- 🐛 **Bugs & Features:** Open an [issue](https://github.com/Zarestia-Dev/rclone-manager/issues) or check the [Project Board](https://github.com/users/Zarestia-Dev/projects/2).
- 🔧 **Code changes:** Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting a Pull Request.
- 👥 **Contributors:** Check out [CONTRIBUTORS.md](CONTRIBUTORS.md) to see everyone who has helped build RClone Manager.

---

## License & Support

- **License:** Licensed under the [GNU GPLv3](LICENSE) – free to use, modify, and distribute.
- **Support:** If you like this project, please consider leaving a ⭐ on GitHub!

<p align="center">
  Made with ❤️ by the Zarestia Dev Team<br>
  <sub>Powered by Rclone | Built with Angular & Tauri</sub>
</p>
