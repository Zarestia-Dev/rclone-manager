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
  <a href="CONTRIBUTING.md#adding-translations">帮助翻译</a> •
  <a href="https://crowdin.com/project/rclone-manger">Crowdin</a>
</p>

<p align="center">
  <b>一个强大且跨平台的 GUI，用于以时尚、轻松的方式管理 Rclone 远程连接。</b><br>
  <i>使用 Angular 22 + Tauri 构建 · 支持 Linux • Windows • macOS • Android (测试版) • 服务器 (Docker) • ARM</i>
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
    <img src="https://img.shields.io/github/downloads/Zarestia-Dev/rclone-manager/total?style=flat-square&color=e66100" alt="下载量">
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

## 项目概述

**RClone Manager** 简化了远程文件管理和同步。以 Rclone 为核心骨架，它提供了一个带有内置文件管理器（**Nautilus**）的桌面环境，使您可以轻松传输、挂载和提供远程文件服务。

- 📂 **Nautilus 文件管理器:** 浏览、编辑、移动、复制、重命名和删除远程文件。
- 👁️ **文件查看器:** 视频、图像、PDF、音频和文本的行内预览。
- ⚡ **可视化工作流 (Visual Workflows):** 通过交互式节点画布、Cron 定时器、文件夹监视器和即时警报通知，设计并自动化多步骤云端管道。
- 🚀 **快捷运行 (Quick Runs):** 从状态感知的卡片网格中一键触发云端操作与自定义 CLI 参数预设。
- ⚙️ **挂载与服务:** 简便的挂载控制和服务管理（WebDAV、SFTP、HTTP、FTP）。
- 🔄 **任务监视器:** 实时传输监控和带宽控制。
- 📱 **Android SAF 与 DocumentsProvider:** 通过存储访问框架 (SAF) 和内置 VFS 挂载桥，无需 Root 或 FUSE 即可在系统文件选择器中原生访问云端远程存储。
- 🌐 **服务器模式:** 通过 Docker 或服务器安装包在服务器、NAS 或 VPS 上运行，并在浏览器中使用。参见 [服务器与 Docker](#服务器与-docker)。

---

## 界面截图

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dark-ui.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/desktop-ui.png">
    <img alt="RClone Manager - 控制面板" src="assets/desktop-ui.png" width="90%">
  </picture>
  <br>
  <sub>控制面板 - 快捷运行、挂载与远端概览一目了然</sub>
</p>

<p align="center">
  <img alt="RClone Manager - 工作流编辑器" src="assets/workflow-builder.png" width="90%">
  <br>
  <sub>工作流编辑器 - 在交互式节点画布上设计和自动化多步骤云端管道</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Nautilus 文件管理器" src="assets/nautilus.png" width="90%">
  <br>
  <sub>Nautilus - 浏览、传输和管理所有远端存储中的文件</sub>
</p>

<p align="center">
  <i>📖 想了解更多？请访问 <b><a href="https://hakanismail.info/zarestia/rclone-manager/docs/gallery">Wiki 画廊</a></b> 了解所有功能。</i>
</p>

---

## 安装与下载

使用您偏好的包管理器安装 RClone Manager，或直接从 [发布页面](https://github.com/Zarestia-Dev/rclone-manager/releases) 下载独立二进制文件。

### Linux

| 来源          | 版本                                                                                                                                                                                    | 安装命令 / 下载                                                                                                              |
| :------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| **AUR**       | [![AUR 版本](https://img.shields.io/aur/version/rclone-manager?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager)                                      | `yay -S rclone-manager`                                                                                                      |
| **AUR (Git)** | [![AUR 版本](https://img.shields.io/aur/version/rclone-manager-git?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-git)                              | `yay -S rclone-manager-git`                                                                                                  |
| **Flathub**   | [![Flathub](https://img.shields.io/flathub/v/io.github.zarestia_dev.rclone-manager?style=flat&label=&color=2ec27e)](https://flathub.org/apps/io.github.zarestia_dev.rclone-manager)     | `flatpak install io.github.zarestia_dev.rclone-manager`                                                                      |
| **直接下载**  | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [最新版本 (.deb, .rpm, .pkg.tar.zst, .AppImage, 便携式 ZIP)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **指南:** [Wiki: 安装 - Linux](https://hakanismail.info/zarestia/rclone-manager/docs/installation-linux)（Flatpak 问题排查、Snap 等）

### macOS

| 来源         | 版本                                                                                                                                                                                                        | 安装命令 / 下载                                                                                            |
| :----------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Homebrew** | [![Homebrew 版本](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/homebrew-zarestia/blob/main/Casks/rclone-manager.rb) | `brew tap Zarestia-Dev/zarestia && brew trust Zarestia-Dev/zarestia && brew install --cask rclone-manager` |
| **直接下载** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                     | [DMG、便携式应用 ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                      |

> 📚 **指南:** [Wiki: 安装 - macOS](https://hakanismail.info/zarestia/rclone-manager/docs/installation-macos)（macFUSE 与 Gatekeeper 修复）

### Windows

| 来源           | 版本                                                                                                                                                                                                           | 安装命令 / 下载                                                                                 |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| **Winget**     | [![Winget 版本](https://img.shields.io/winget/v/RClone-Manager.rclone-manager?style=flat&label=&color=2ec27e)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/r/RClone-Manager/rclone-manager) | `winget install RClone-Manager.rclone-manager`                                                  |
| **Chocolatey** | [![Chocolatey 版本](https://img.shields.io/chocolatey/v/rclone-manager?style=flat&label=&color=2ec27e)](https://community.chocolatey.org/packages/rclone-manager)                                              | `choco install rclone-manager`                                                                  |
| **Scoop**      | [![Scoop 版本](https://img.shields.io/scoop/v/rclone-manager?bucket=extras&style=flat&label=&color=2ec27e)](https://github.com/ScoopInstaller/Extras/blob/master/bucket/rclone-manager.json)                   | `scoop bucket add extras && scoop install rclone-manager`                                       |
| **直接下载**   | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                        | [安装程序 EXE、MSI、便携式 ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **指南:** [Wiki: 安装 - Windows](https://hakanismail.info/zarestia/rclone-manager/docs/installation-windows)（WinFsp 挂载要求与 SmartScreen）

### Android (测试版)

| 来源         | 版本                                                                                                                                                                                    | 安装命令 / 下载                                                                                                  |
| :----------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| **直接下载** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [APK 下载 (arm64-v8a, armeabi-v7a, x86_64, x86)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📱 **存储访问框架 (SAF):** 提供原生 `DocumentsProvider` (`RcloneDocumentsProvider`) 集成与进程内 VFS 挂载桥，无需 Root 或 `/dev/fuse` 即可将已挂载的云端存储直接公开给 Android 系统文件选择器和外部应用程序。
>
> 📚 **指南:** [Wiki: Android 支持 (测试版)](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android) (Go 引擎 / librclone 详细信息、SAF 提供程序及配置)

### 服务器与 Docker

运行在服务器、NAS 或另一台电脑上，通过浏览器使用。Docker 是最简单的入门方式；服务器安装包会在 Linux 和 Windows 桌面的系统托盘中显示图标。

| 来源         | 版本                                                                                                                                                                                                                   | 安装命令 / 下载                                                                                                                                                       |
| :----------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker**   | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager) | 使用 [docker-compose.yml](docker-compose.yml) 运行 `docker compose up -d`，或参见 [使用 Docker 快速开始](backend/server/README.md#quick-start-with-docker)            |
| **AUR**      | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-server?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-server)                                                    | `yay -S rclone-manager-server`                                                                                                                                        |
| **直接下载** | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v)           | [服务器版本 (.deb, .rpm, .pkg.tar.zst, 安装程序 EXE, MSI, 适用于 Linux、Windows 和 macOS 的 ZIP)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) |

> 📚 **指南:** [RClone Manager Server](backend/server/README.md)（Docker 卷、身份验证、HTTPS、systemd 服务、反向代理）· [Wiki: 安装 - 服务器](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server)

> 🛠️ **系统要求:** 挂载驱动器需要 WinFsp (Windows)、macFUSE (macOS) 或 FUSE3 (Linux)。如果缺失，Rclone 本身会自动下载；Android 应用已内置 Rclone。参见 [Wiki: 系统要求](https://hakanismail.info/zarestia/rclone-manager/docs/Installation#%EF%B8%8F-dependencies)。

---

## 开发与支持

- **从源码构建:** 参考 [构建指南](https://hakanismail.info/zarestia/rclone-manager/docs/building)。
- **代码质量:** 访问 [LINTING.md](LINTING.md) 获取样式指南。
- **问题排查:** 访问我们的 [问题排查 Wiki](https://hakanismail.info/zarestia/rclone-manager/docs/troubleshooting)。

---

## 参与贡献

我们欢迎任何形式的贡献！

- 🌍 **翻译:** 加入 [Crowdin 项目](https://crowdin.com/project/rclone-manger) 或阅读 [翻译指南](CONTRIBUTING.md#adding-translations)。
- 🐛 **错误与功能:** 提交 [Issue](https://github.com/Zarestia-Dev/rclone-manager/issues) 或查看 [项目看板](https://github.com/users/Zarestia-Dev/projects/2)。
- 🔧 **代码更改:** 请在提交 Pull Request 之前阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 👥 **贡献者:** 查看 [CONTRIBUTORS.md](CONTRIBUTORS.md)，了解所有为 RClone Manager 做出贡献的人。

---

## 许可证与支持

- **许可证:** 采用 [GNU GPLv3](LICENSE) 授权 – 免费使用、修改和分发。
- **支持:** 如果您喜欢这个项目，请考虑在 GitHub 上给它一个 ⭐！

<p align="center">
  由 Zarestia 团队倾心制作<br>
  <sub>基于 Rclone | 使用 Angular & Tauri 构建</sub>
</p>
