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
  <a href="CONTRIBUTING.md#adding-translations">Aidez à traduire</a> •
  <a href="https://crowdin.com/project/rclone-manger">Crowdin</a>
</p>

<p align="center">
  <b>Une interface graphique puissante et multiplateforme pour gérer les remotes Rclone avec style et simplicité.</b><br>
  <i>Conçu avec Angular 22 + Tauri · Support Linux • Windows • macOS • Android (Bêta) • Serveur (Docker) • ARM</i>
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
    <img src="https://img.shields.io/github/downloads/Zarestia-Dev/rclone-manager/total?style=flat-square&color=e66100" alt="Téléchargements">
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

## Présentation générale

**RClone Manager** simplifie la gestion et la synchronisation des fichiers distants. En utilisant Rclone comme colonne vertébrale, il offre un environnement de bureau avec un gestionnaire de fichiers intégré (**Nautilus**) pour transférer, monter et diffuser des fichiers distants sans effort.

- 📂 **Gestionnaire de fichiers Nautilus:** Parcourez, modifiez, déplacez, copiez, renommez et supprimez des fichiers distants.
- 👁️ **Visionneuse de fichiers:** Aperçus intégrés pour les vidéos, images, PDF, fichiers audio et textes.
- ⚡ **Flux de travail visuels (Workflows):** Concevez et automatisez des pipelines cloud multi-étapes avec un canevas interactif basé sur des nœuds, des déclencheurs cron, la surveillance de dossiers et des alertes instantanées.
- 🚀 **Exécutions rapides (Quick Runs):** Déclenchez des opérations cloud en un clic et gérez des préconfigurations d'arguments CLI depuis une grille de cartes interactive.
- ⚙️ **Montage & Diffusion:** Contrôles de montage simples et gestion des serveurs de diffusion (WebDAV, SFTP, HTTP, FTP).
- 🔄 **Suivi des tâches:** Surveillance des transferts en temps réel et contrôle de la bande passante.
- 📱 **Android SAF & DocumentsProvider :** Accédez nativement à vos stockages cloud distants dans les sélecteurs de fichiers système via le Storage Access Framework et un pont de montage VFS intégré, sans root ni FUSE.
- 🌐 **Mode serveur :** Exécutez-le sur un serveur, un NAS ou un VPS avec Docker ou les paquets serveur, et utilisez-le depuis votre navigateur. Voir [Serveur et Docker](#serveur-et-docker).

---

## Captures d'écran

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dark-ui.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/desktop-ui.png">
    <img alt="RClone Manager - Tableau de bord" src="assets/desktop-ui.png" width="90%">
  </picture>
  <br>
  <sub>Tableau de bord - Exécutions rapides, montages et aperçu des dépôts distants</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Éditeur de Workflows" src="assets/workflow-builder.png" width="90%">
  <br>
  <sub>Éditeur de Workflows - Concevez et automatisez des pipelines cloud multi-étapes sur un canevas interactif de nœuds</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Gestionnaire de fichiers Nautilus" src="assets/nautilus.png" width="90%">
  <br>
  <sub>Nautilus - Parcourez, transférez et gérez vos fichiers à travers tous vos dépôts distants</sub>
</p>

<p align="center">
  <i>📖 Vous voulez en voir plus ? Découvrez la <b><a href="https://hakanismail.info/zarestia/rclone-manager/docs/gallery">Galerie Wiki</a></b> pour toutes les fonctionnalités.</i>
</p>

---

## Installation & Téléchargements

Installez RClone Manager à l'aide de votre gestionnaire de paquets préféré, ou téléchargez des exécutables autonomes directement depuis la page des [Versions](https://github.com/Zarestia-Dev/rclone-manager/releases).

### Linux

| Source                    | Version                                                                                                                                                                                   | Commande d'installation / Téléchargement                                                                                                 |
| :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| **AUR**                   | [![Version AUR](https://img.shields.io/aur/version/rclone-manager?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager)                                     | `yay -S rclone-manager`                                                                                                                  |
| **AUR (Git)**             | [![Version AUR](https://img.shields.io/version/rclone-manager-git?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-git)                                 | `yay -S rclone-manager-git`                                                                                                              |
| **Flathub**               | [![Flathub](https://img.shields.io/flathub/v/io.github.zarestia_dev.rclone-manager?style=flat&label=&color=2ec27e)](https://flathub.org/apps/io.github.zarestia_dev.rclone-manager)       | `flatpak install io.github.zarestia_dev.rclone-manager`                                                                                  |
| **Téléchargement direct** | [![Dernière version](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [Dernières versions (.deb, .rpm, .pkg.tar.zst, .AppImage, ZIP portable)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guide:** [Wiki: Installation - Linux](https://hakanismail.info/zarestia/rclone-manager/docs/installation-linux) (résolution des problèmes Flatpak, snapshots, etc.)

### macOS

| Source                    | Version                                                                                                                                                                                                        | Commande d'installation / Téléchargement                                                                   |
| :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Homebrew**              | [![Version Homebrew](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/homebrew-zarestia/blob/main/Casks/rclone-manager.rb) | `brew tap Zarestia-Dev/zarestia && brew trust Zarestia-Dev/zarestia && brew install --cask rclone-manager` |
| **Téléchargement direct** | [![Dernière version](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                      | [DMG, app portable en ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                 |

> 📚 **Guide:** [Wiki: Installation - macOS](https://hakanismail.info/zarestia/rclone-manager/docs/installation-macos) (correctifs macFUSE & Gatekeeper)

### Windows

| Source                    | Version                                                                                                                                                                                                           | Commande d'installation / Téléchargement                                                              |
| :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| **Winget**                | [![Version Winget](https://img.shields.io/winget/v/RClone-Manager.rclone-manager?style=flat&label=&color=2ec27e)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/r/RClone-Manager/rclone-manager) | `winget install RClone-Manager.rclone-manager`                                                        |
| **Chocolatey**            | [![Version Chocolatey](https://img.shields.io/chocolatey/v/rclone-manager?style=flat&label=&color=2ec27e)](https://community.chocolatey.org/packages/rclone-manager)                                              | `choco install rclone-manager`                                                                        |
| **Scoop**                 | [![Version Scoop](https://img.shields.io/scoop/v/rclone-manager?bucket=extras&style=flat&label=&color=2ec27e)](https://github.com/ScoopInstaller/Extras/blob/master/bucket/rclone-manager.json)                   | `scoop bucket add extras && scoop install rclone-manager`                                             |
| **Téléchargement direct** | [![Dernière version](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                         | [Installateur EXE, MSI, ZIP portable](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guide:** [Wiki: Installation - Windows](https://hakanismail.info/zarestia/rclone-manager/docs/installation-windows) (conditions de montage WinFsp & SmartScreen)

### Android (Bêta)

| Source                    | Version                                                                                                                                                                                   | Commande d'installation / Téléchargement                                                                                    |
| :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- |
| **Téléchargement direct** | [![Dernière version](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [Téléchargements APK (arm64-v8a, armeabi-v7a, x86_64, x86)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📱 **Storage Access Framework (SAF) :** Intègre un `DocumentsProvider` natif (`RcloneDocumentsProvider`) et un pont de montage VFS in-process, permettant d'exposer les partages cloud distants directement aux sélecteurs de fichiers d'Android et aux applications externes sans nécessiter de root ou de `/dev/fuse`.
>
> 📚 **Guide :** [Wiki : Support Android (Bêta)](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android) (Détails du moteur Go / librclone, fournisseur SAF et configuration)

### Serveur et Docker

S'exécute sur un serveur, un NAS ou un autre ordinateur et s'utilise depuis le navigateur. Docker est le moyen le plus simple de commencer ; les paquets serveur affichent une icône dans la barre d'état système des bureaux Linux et Windows.

| Source                    | Version                                                                                                                                                                                                                | Commande d'installation / Téléchargement                                                                                                                                      |
| :------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker**                | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager) | `docker compose up -d` avec [docker-compose.yml](docker-compose.yml), ou voir [Démarrage rapide avec Docker](backend/server/README.md#quick-start-with-docker)                |
| **AUR**                   | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-server?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-server)                                                    | `yay -S rclone-manager-server`                                                                                                                                                |
| **Téléchargement direct** | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v)           | [Versions du serveur (.deb, .rpm, .pkg.tar.zst, installateur EXE, MSI, ZIP pour Linux, Windows et macOS)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) |

> 📚 **Guide :** [RClone Manager Server](backend/server/README.md) (volumes Docker, authentification, HTTPS, service systemd, proxys inverses) · [Wiki : Installation - Serveur](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server)

> 🛠️ **Configuration système requise:** Le montage de disques requiert WinFsp (Windows), macFUSE (macOS) ou FUSE3 (Linux). Rclone lui-même est téléchargé automatiquement s'il est manquant ; l'app Android l'intègre déjà. Voir [Wiki: Configuration système requise](https://hakanismail.info/zarestia/rclone-manager/docs/Installation#%EF%B8%8F-dependencies).

---

## Développement & Support

- **Compilation depuis les sources:** Référez-vous au [Guide de compilation](https://hakanismail.info/zarestia/rclone-manager/docs/building).
- **Qualité du code:** Consultez [LINTING.md](LINTING.md) pour les directives de style.
- **Dépannage:** Visitez notre [Wiki de dépannage](https://hakanismail.info/zarestia/rclone-manager/docs/troubleshooting).

---

## Contribution

Les contributions sous toutes leurs formes sont les bienvenues !

- 🌍 **Traductions:** Rejoignez le [Projet Crowdin](https://crowdin.com/project/rclone-manger) ou lisez le [Guide de traduction](CONTRIBUTING.md#adding-translations).
- 🐛 **Bugs & Fonctionnalités:** Ouvrez un [ticket](https://github.com/Zarestia-Dev/rclone-manager/issues) ou consultez le [Tableau de projet](https://github.com/users/Zarestia-Dev/projects/2).
- 🔧 **Modifications du code:** Veuillez lire [CONTRIBUTING.md](CONTRIBUTING.md) avant de soumettre une Pull Request.
- 👥 **Contributeurs:** Consultez [CONTRIBUTORS.md](CONTRIBUTORS.md) pour découvrir toutes les personnes qui ont contribué à RClone Manager.

---

## Licence & Support

- **Licence:** Publié sous licence [GNU GPLv3](LICENSE) – libre d'utilisation, de modification et de distribution.
- **Soutien:** Si vous appréciez ce projet, merci de laisser une ⭐ sur GitHub !

<p align="center">
  Fait avec ❤️ par l'équipe de développement Zarestia<br>
  <sub>Propulsé par Rclone | Développé avec Angular & Tauri</sub>
</p>
