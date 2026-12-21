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
  <a href="CONTRIBUTING.md#adding-translations">翻訳を手伝う</a> •
  <a href="https://crowdin.com/project/rclone-manger">Crowdin</a>
</p>

<p align="center">
  <b>スタイリッシュかつ簡単に Rclone リモートを管理できる強力なクロスプラットフォーム GUI</b><br>
  <i>Angular 22 + Tauri で構築 · Linux • Windows • macOS • Android (ベータ) • サーバー (Docker) • ARM 対応</i>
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
    <img src="https://img.shields.io/github/downloads/Zarestia-Dev/rclone-manager/total?style=flat-square&color=e66100" alt="ダウンロード数">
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

## 概要

**RClone Manager** は、リモートファイルの管理と同期をシンプルにします。Rclone をコアとして採用し、組み込みファイルマネージャー（**Nautilus**）を備えたデスクトップ環境を提供することで、リモートファイルの転送・マウント・公開の手間なく直感的に行えます。

- 📂 **Nautilus ファイルマネージャー:** リモートファイルの閲覧、編集、移動、コピー、名前変更、削除が可能です。
- 👁️ **ファイルビューアー:** 動画、画像、PDF、音声、テキストファイルのインラインプレビューに対応しています。
- ⚡ **ビジュアルワークフロー (Visual Workflows):** ノードベースのインタラクティブなキャンバス、Cron スケジューラ、フォルダ監視、即時アラート通知を使用して、マルチステップのクラウドパイプラインを設計・自動化します。
- 🚀 **クイックラン (Quick Runs):** 状態をリアルタイム表示するカードグリッドから、ワンクリックでクラウド操作やカスタム CLI フラグプリセットを実行できます。
- ⚙️ **マウント & 公開:** 簡単なマウント操作と公開（WebDAV、SFTP、HTTP、FTP）の管理が行えます。
- 🔄 **ジョブウォッチャー:** 転送のリアルタイムモニタリングと帯域幅制御が可能です。
- 📱 **Android SAF & DocumentsProvider:** Storage Access Framework (SAF) とプロセス内 VFS マウントブリッジにより、root 権限や FUSE なしでシステムファイルピッカーからクラウドストレージにネイティブアクセスできます。
- 🌐 **サーバーモード:** Docker またはサーバーパッケージでサーバー、NAS、VPS 上に実行し、ブラウザーから使用できます。[サーバーと Docker](#サーバーと-docker) をご覧ください。

---

## スクリーンショット

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dark-ui.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/desktop-ui.png">
    <img alt="RClone Manager - ダッシュボード" src="assets/desktop-ui.png" width="90%">
  </picture>
  <br>
  <sub>ダッシュボード - クイック実行、マウント、リモートの概要を一目で確認</sub>
</p>

<p align="center">
  <img alt="RClone Manager - ワークフロービルダー" src="assets/workflow-builder.png" width="90%">
  <br>
  <sub>ワークフロービルダー - インタラクティブなノードキャンバスでマルチステップのクラウドパイプラインを設計・自動化</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Nautilus ファイルマネージャー" src="assets/nautilus.png" width="90%">
  <br>
  <sub>Nautilus - すべてのリモート上のファイルを閲覧、転送、管理</sub>
</p>

<p align="center">
  <i>📖 より詳しい機能を見たい場合は、<b><a href="https://hakanismail.info/zarestia/rclone-manager/docs/gallery">Wiki ギャラリー</a></b> をご覧ください。</i>
</p>

---

## インストール & ダウンロード

お好みのパッケージマネージャーを使用してインストールするか、[リリースページ](https://github.com/Zarestia-Dev/rclone-manager/releases) からスタンドアロンのバイナリを直接ダウンロードしてください。

### Linux

| 取得元               | バージョン                                                                                                                                                                              | インストールコマンド / ダウンロード                                                                                                  |
| :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **AUR**              | [![AUR Version](https://img.shields.io/aur/version/rclone-manager?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager)                                   | `yay -S rclone-manager`                                                                                                              |
| **AUR (Git)**        | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-git?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-git)                           | `yay -S rclone-manager-git`                                                                                                          |
| **Flathub**          | [![Flathub](https://img.shields.io/flathub/v/io.github.zarestia_dev.rclone-manager?style=flat&label=&color=2ec27e)](https://flathub.org/apps/io.github.zarestia_dev.rclone-manager)     | `flatpak install io.github.zarestia_dev.rclone-manager`                                                                              |
| **直接ダウンロード** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [最新リリース (.deb, .rpm, .pkg.tar.zst, .AppImage, ポータブル ZIP)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **ガイド:** [Wiki: インストール - Linux](https://hakanismail.info/zarestia/rclone-manager/docs/installation-linux) (Flatpak トラブルシューティング、スナップショットなど)

### macOS

| 取得元               | バージョン                                                                                                                                                                                                     | インストールコマンド / ダウンロード                                                                        |
| :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Homebrew**         | [![Homebrew Version](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/homebrew-zarestia/blob/main/Casks/rclone-manager.rb) | `brew tap Zarestia-Dev/zarestia && brew trust zarestia-dev/zarestia && brew install --cask rclone-manager` |
| **直接ダウンロード** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                        | [DMG、ポータブルアプリ ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                |

> 📚 **ガイド:** [Wiki: インストール - macOS](https://hakanismail.info/zarestia/rclone-manager/docs/installation-macos) (macFUSE および Gatekeeper の修正)

### Windows

| 取得元               | バージョン                                                                                                                                                                                                        | インストールコマンド / ダウンロード                                                                     |
| :------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| **Winget**           | [![Winget Version](https://img.shields.io/winget/v/RClone-Manager.rclone-manager?style=flat&label=&color=2ec27e)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/r/RClone-Manager/rclone-manager) | `winget install RClone-Manager.rclone-manager`                                                          |
| **Chocolatey**       | [![Chocolatey Version](https://img.shields.io/chocolatey/v/rclone-manager?style=flat&label=&color=2ec27e)](https://community.chocolatey.org/packages/rclone-manager)                                              | `choco install rclone-manager`                                                                          |
| **Scoop**            | [![Scoop Version](https://img.shields.io/scoop/v/rclone-manager?bucket=extras&style=flat&label=&color=2ec27e)](https://github.com/ScoopInstaller/Extras/blob/master/bucket/rclone-manager.json)                   | `scoop bucket add extras && scoop install rclone-manager`                                               |
| **直接ダウンロード** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                           | [セットアップ EXE、MSI、ポータブル ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **ガイド:** [Wiki: インストール - Windows](https://hakanismail.info/zarestia/rclone-manager/docs/installation-windows) (WinFsp マウント要件および SmartScreen 対策)

### Android (ベータ)

| 取得元               | バージョン                                                                                                                                                                              | インストールコマンド / ダウンロード                                                                                      |
| :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| **直接ダウンロード** | [![GitHub Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [APK ダウンロード (arm64-v8a, armeabi-v7a, x86_64, x86)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📱 **Storage Access Framework (SAF):** ネイティブな `DocumentsProvider` (`RcloneDocumentsProvider`) 連携とインプロセス VFS マウントブリッジを搭載し、root 権限や `/dev/fuse` なしで Android システムファイルピッカーや外部アプリにクラウドストレージを直接公開します。
>
> 📚 **ガイド:** [Wiki: Android サポート (ベータ)](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android) (Go エンジン / librclone の詳細、SAF プロバイダーと設定)

### サーバーと Docker

サーバー、NAS、または別のコンピューター上で実行し、ブラウザーから使用します。最も簡単に始められるのは Docker です。サーバーパッケージは Linux と Windows のデスクトップでシステムトレイにアイコンを表示します。

| 取得元               | バージョン                                                                                                                                                                                                             | インストールコマンド / ダウンロード                                                                                                                                      |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker**           | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager) | [docker-compose.yml](docker-compose.yml) を使って `docker compose up -d`、または [Docker でのクイックスタート](backend/server/README.md#quick-start-with-docker) を参照  |
| **AUR**              | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-server?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-server)                                                    | `yay -S rclone-manager-server`                                                                                                                                           |
| **直接ダウンロード** | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v)           | [サーバーのリリース (.deb, .rpm, .pkg.tar.zst, セットアップ EXE, MSI, Linux・Windows・macOS 用 ZIP)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) |

> 📚 **ガイド:** [RClone Manager Server](backend/server/README.md) (Docker ボリューム、認証、HTTPS、systemd サービス、リバースプロキシ) · [Wiki: インストール - サーバー](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server)

> 🛠️ **システム要件:** ドライブをマウントするには WinFsp (Windows)、macFUSE (macOS)、または FUSE3 (Linux) が必要です。Rclone 自体は未導入の場合に自動ダウンロードされます (Android アプリには組み込まれています)。[Wiki: システム要件](https://hakanismail.info/zarestia/rclone-manager/docs/Installation#%EF%B8%8F-dependencies) を参照してください。

---

## 開発 & サポート

- **ソースからのビルド:** [ビルドガイド](https://hakanismail.info/zarestia/rclone-manager/docs/building) を参照してください。
- **コード品質:** スタイルガイドラインについては [LINTING.md](LINTING.md) をご確認ください。
- **トラブルシューティング:** [トラブルシューティング Wiki](https://hakanismail.info/zarestia/rclone-manager/docs/troubleshooting) をご覧ください。

---

## 貢献

あらゆる形式での貢献を歓迎します！

- 🌍 **翻訳:** [Crowdin プロジェクト](https://crowdin.com/project/rclone-manger) に参加するか、[翻訳ガイド](CONTRIBUTING.md#adding-translations) をご覧ください。
- 🐛 **バグ & 機能リクエスト:** [Issue](https://github.com/Zarestia-Dev/rclone-manager/issues) を作成するか、[プロジェクトボード](https://github.com/users/Zarestia-Dev/projects/2) を確認してください。
- 🔧 **コードの変更:** プルリクエストを送信する前に [CONTRIBUTING.md](CONTRIBUTING.md) をご確認ください。
- 👥 **コントリビューター:** RClone Manager の開発に協力してくださった皆さんの一覧は [CONTRIBUTORS.md](CONTRIBUTORS.md) をご覧ください。

---

## ライセンス & サポート

- **ライセンス:** [GNU GPLv3](LICENSE) の下でライセンスされています – 使用、変更、配布が自由に行えます。
- **サポート:** このプロジェクトを気に入っていただけましたら、ぜひ GitHub で ⭐ をご検討ください！

<p align="center">
  Zarestia Dev Team が ❤️ を込めて開発<br>
  <sub>Rclone 搭載 | Angular & Tauri で構築</sub>
</p>
