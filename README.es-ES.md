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
  <a href="CONTRIBUTING.md#adding-translations">Ayuda a traducir</a> •
  <a href="https://crowdin.com/project/rclone-manger">Crowdin</a>
</p>

<p align="center">
  <b>Una interfaz gráfica potente y multiplataforma para gestionar remotos de Rclone con estilo y facilidad.</b><br>
  <i>Creado con Angular 22 + Tauri · Soporte para Linux • Windows • macOS • Android (Beta) • Servidor (Docker) • ARM</i>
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
    <img src="https://img.shields.io/github/downloads/Zarestia-Dev/rclone-manager/total?style=flat-square&color=e66100" alt="Descargas">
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

## Descripción general

**RClone Manager** simplifica la gestión y sincronización de archivos remotos. Utilizando Rclone como base, ofrece un entorno de escritorio con un gestor de archivos integrado (**Nautilus**) para transferir, montar y servir archivos remotos sin esfuerzo.

- 📂 **Gestor de archivos Nautilus:** Navega, edita, mueve, copia, renombra y elimina archivos remotos.
- 👁️ **Visor de archivos:** Vista previa integrada para vídeos, imágenes, PDFs, audio y texto.
- ⚡ **Flujos de trabajo visuales (Workflows):** Diseñe y automatice canalizaciones en la nube con un lienzo interactivo basado en nodos, disparadores cron, monitoreo de carpetas y alertas instantáneas.
- 🚀 **Ejecuciones rápidas (Quick Runs):** Inicie operaciones en la nube con un solo clic y aplique ajustes preestablecidos de CLI desde una cuadrícula de tarjetas intuitiva.
- ⚙️ **Montar y Servir:** Controles de montaje sencillos y gestión de servidores (WebDAV, SFTP, HTTP, FTP).
- 🔄 **Monitor de trabajos:** Supervisión de transferencias y control de ancho de banda en tiempo real.
- 📱 **Android SAF y DocumentsProvider:** Acceda a almacenamientos remotos en la nube de forma nativa desde los selectores de archivos del sistema mediante Storage Access Framework y un puente de montaje VFS sin necesidad de root ni FUSE.
- 🌐 **Modo servidor:** Ejecútalo en un servidor, NAS o VPS con Docker o los paquetes del servidor y úsalo desde el navegador. Consulta [Servidor y Docker](#servidor-y-docker).

---

## Capturas de pantalla

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dark-ui.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/desktop-ui.png">
    <img alt="RClone Manager - Panel de control" src="assets/desktop-ui.png" width="90%">
  </picture>
  <br>
  <sub>Panel de control - Ejecuciones rápidas, montajes y vista general de remotos</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Editor de Workflows" src="assets/workflow-builder.png" width="90%">
  <br>
  <sub>Editor de Workflows - Diseña y automatiza pipelines cloud de múltiples pasos en un lienzo interactivo de nodos</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Administrador de archivos Nautilus" src="assets/nautilus.png" width="90%">
  <br>
  <sub>Nautilus - Navega, transfiere y administra archivos en todos tus remotos</sub>
</p>

<p align="center">
  <i>📖 ¿Quieres ver más? Echa un vistazo a la <b><a href="https://hakanismail.info/zarestia/rclone-manager/docs/gallery">Galería de la Wiki</a></b> para ver todas las funciones.</i>
</p>

---

## Instalación y Descargas

Instala RClone Manager usando tu gestor de paquetes preferido, o descarga los binarios directamente desde la página de [Versiones](https://github.com/Zarestia-Dev/rclone-manager/releases).

### Linux

| Origen               | Versión                                                                                                                                                                                 | Comando de instalación / Descarga                                                                                                       |
| :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| **AUR**              | [![Versión AUR](https://img.shields.io/aur/version/rclone-manager?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager)                                   | `yay -S rclone-manager`                                                                                                                 |
| **AUR (Git)**        | [![Versión AUR](https://img.shields.io/aur/version/rclone-manager-git?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-git)                           | `yay -S rclone-manager-git`                                                                                                             |
| **Flathub**          | [![Flathub](https://img.shields.io/flathub/v/io.github.zarestia_dev.rclone-manager?style=flat&label=&color=2ec27e)](https://flathub.org/apps/io.github.zarestia_dev.rclone-manager)     | `flatpak install io.github.zarestia_dev.rclone-manager`                                                                                 |
| **Descarga directa** | [![Última versión](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [Últimas versiones (.deb, .rpm, .pkg.tar.zst, .AppImage, ZIP portable)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guía:** [Wiki: Instalación - Linux](https://hakanismail.info/zarestia/rclone-manager/docs/installation-linux) (resolución de problemas con Flatpak, snap, etc.)

### macOS

| Origen               | Versión                                                                                                                                                                                                           | Comando de instalación / Descarga                                                                          |
| :------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Homebrew**         | [![Versión de Homebrew](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/homebrew-zarestia/blob/main/Casks/rclone-manager.rb) | `brew tap Zarestia-Dev/zarestia && brew trust Zarestia-Dev/zarestia && brew install --cask rclone-manager` |
| **Descarga directa** | [![Última versión](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                           | [DMG, app portable en ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                 |

> 📚 **Guía:** [Wiki: Instalación - macOS](https://hakanismail.info/zarestia/rclone-manager/docs/installation-macos) (soluciones para macFUSE y Gatekeeper)

### Windows

| Origen               | Versión                                                                                                                                                                                                              | Comando de instalación / Descarga                                                                   |
| :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **Winget**           | [![Versión de Winget](https://img.shields.io/winget/v/RClone-Manager.rclone-manager?style=flat&label=&color=2ec27e)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/r/RClone-Manager/rclone-manager) | `winget install RClone-Manager.rclone-manager`                                                      |
| **Chocolatey**       | [![Versión de Chocolatey](https://img.shields.io/chocolatey/v/rclone-manager?style=flat&label=&color=2ec27e)](https://community.chocolatey.org/packages/rclone-manager)                                              | `choco install rclone-manager`                                                                      |
| **Scoop**            | [![Versión de Scoop](https://img.shields.io/scoop/v/rclone-manager?bucket=extras&style=flat&label=&color=2ec27e)](https://github.com/ScoopInstaller/Extras/blob/master/bucket/rclone-manager.json)                   | `scoop bucket add extras && scoop install rclone-manager`                                           |
| **Descarga directa** | [![Última versión](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                              | [Instalador EXE, MSI, ZIP portable](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guía:** [Wiki: Instalación - Windows](https://hakanismail.info/zarestia/rclone-manager/docs/installation-windows) (requisitos de montaje de WinFsp y SmartScreen)

### Android (Beta)

| Fuente               | Versión                                                                                                                                                                                 | Comando de Instalación / Descarga                                                                                     |
| :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **Descarga Directa** | [![Última Versión](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [Descargas APK (arm64-v8a, armeabi-v7a, x86_64, x86)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📱 **Storage Access Framework (SAF):** Cuenta con integración nativa de `DocumentsProvider` (`RcloneDocumentsProvider`) y un puente de montaje VFS en proceso, exponiendo los remotos en la nube directamente a los selectores de archivos de Android y aplicaciones externas sin requerir root ni `/dev/fuse`.
>
> 📚 **Guía:** [Wiki: Soporte para Android (Beta)](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android) (Detalles del motor Go / librclone, proveedor SAF y configuración)

### Servidor y Docker

Se ejecuta en un servidor, un NAS u otro equipo y se usa desde el navegador. Docker es la forma más sencilla de empezar; los paquetes del servidor muestran un icono en la bandeja del sistema en los escritorios Linux y Windows.

| Origen               | Versión                                                                                                                                                                                                                | Comando de instalación / Descarga                                                                                                                                             |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker**           | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager) | `docker compose up -d` con [docker-compose.yml](docker-compose.yml), o consulta [Inicio rápido con Docker](backend/server/README.md#quick-start-with-docker)                  |
| **AUR**              | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-server?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-server)                                                    | `yay -S rclone-manager-server`                                                                                                                                                |
| **Descarga directa** | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v)           | [Versiones del servidor (.deb, .rpm, .pkg.tar.zst, instalador EXE, MSI, ZIP para Linux, Windows y macOS)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) |

> 📚 **Guía:** [RClone Manager Server](backend/server/README.md) (volúmenes de Docker, autenticación, HTTPS, servicio systemd, proxies inversos) · [Wiki: Instalación - Servidor](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server)

> 🛠️ **Requisitos del sistema:** Montar unidades requiere WinFsp (Windows), macFUSE (macOS) o FUSE3 (Linux). Rclone se descarga automáticamente si no se encuentra en el sistema; la app de Android ya lo incluye. Consulta [Wiki: Requisitos del sistema](https://hakanismail.info/zarestia/rclone-manager/docs/Installation#%EF%B8%8F-dependencies).

---

## Soporte y Desarrollo

- **Compilar desde el código fuente:** Consulta la [Guía de compilación](https://hakanismail.info/zarestia/rclone-manager/docs/building).
- **Calidad del código:** Visita [LINTING.md](LINTING.md) para conocer las pautas de estilo.
- **Solución de problemas:** Visita nuestra [Wiki de solución de problemas](https://hakanismail.info/zarestia/rclone-manager/docs/troubleshooting).

---

## Contribuir

¡Toda contribución es bienvenida!

- 🌍 **Traducciones:** Únete al [Proyecto en Crowdin](https://crowdin.com/project/rclone-manger) o lee la [Guía de traducción](CONTRIBUTING.md#adding-translations).
- 🐛 **Errores y funciones:** Abre un [problema](https://github.com/Zarestia-Dev/rclone-manager/issues) o consulta el [Tablero del proyecto](https://github.com/users/Zarestia-Dev/projects/2).
- 🔧 **Cambios en el código:** Lee [CONTRIBUTING.md](CONTRIBUTING.md) antes de enviar un Pull Request.
- 👥 **Colaboradores:** Consulta [CONTRIBUTORS.md](CONTRIBUTORS.md) para ver a todas las personas que han ayudado a crear RClone Manager.

---

## Licencia y Soporte

- **Licencia:** Distribuido bajo la licencia [GNU GPLv3](LICENSE) – libre para usar, modificar y distribuir.
- **Soporte:** Si te gusta este proyecto, ¡considera dejar una ⭐ en GitHub!

<p align="center">
  Creado con ❤️ por el equipo de desarrollo de Zarestia<br>
  <sub>Desarrollado por Rclone | Construido con Angular y Tauri</sub>
</p>
