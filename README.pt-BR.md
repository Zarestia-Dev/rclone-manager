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
  <a href="CONTRIBUTING.md#adding-translations">Ajude a traduzir</a> •
  <a href="https://crowdin.com/project/rclone-manger">Crowdin</a>
</p>

<p align="center">
  <b>Uma interface gráfica poderosa e multiplataforma para gerenciar remotos do Rclone com estilo e facilidade.</b><br>
  <i>Criado com Angular 22 + Tauri · Suporte a Linux • Windows • macOS • Android (Beta) • Servidor (Docker) • ARM</i>
</p>

<p align="center">
  <a href="https://hakanismail.info/zarestia/rclone-manager/architecture">
    <img src="https://img.shields.io/badge/Architecture-Specification-blueviolet?style=for-the-badge" alt="Architecture Specification">
  </a>
</p>

<p align="center">
  <a href="https://hakanismail.info/zarestia/rclone-manager/docs">
    <img src="https://img.shields.io/badge/📚_Documentação_Wiki-blue?style=flat-square" alt="Documentação">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/releases">
    <img src="https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat-square&color=2ec27e" alt="Último Lançamento">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/releases">
    <img src="https://img.shields.io/github/downloads/Zarestia-Dev/rclone-manager/total?style=flat-square&color=e66100" alt="Downloads">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/blob/master/LICENSE">
    <img src="https://img.shields.io/github/license/Zarestia-Dev/rclone-manager?style=flat-square&color=9141ac" alt="Licença">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/stargazers">
    <img src="https://img.shields.io/github/stars/Zarestia-Dev/rclone-manager?style=flat-square&color=3584e4" alt="Estrelas">
  </a>
  <a href="https://crowdin.com/project/rclone-manger">
    <img src="https://badges.crowdin.net/rclone-manger/localized.svg?style=flat-square" alt="Status do Crowdin">
  </a>
</p>

---

## Visão Geral

O **RClone Manager** simplifica o gerenciamento e a sincronização de arquivos remotos. Usando o Rclone como base, ele oferece um ambiente de desktop com um gerenciador de arquivos integrado (**Nautilus**) para transferir, montar e servir arquivos remotos sem esforço.

- 📂 **Gerenciador de Arquivos Nautilus:** Navegue, edite, mova, copie, renomeie e exclua arquivos remotos.
- 👁️ **Visualizador de Arquivos:** Visualizações integradas para vídeos, imagens, PDFs, áudio e texto.
- ⚡ **Fluxos de Trabalho Visuais (Workflows):** Projete e automatize pipelines em nuvem com um canvas interativo baseado em nós, agendamentos cron, monitoramento de pastas e notificações de alerta instantâneas.
- 🚀 **Execuções Rápidas (Quick Runs):** Inicie operações na nuvem com um clique e acesse predefinições de argumentos CLI diretamente de uma grade de cartões com status em tempo real.
- ⚙️ **Montar e Servir:** Controles fáceis de montagem e gerenciamento de servidores (WebDAV, SFTP, HTTP, FTP).
- 🔄 **Monitor de Tarefas:** Monitoramento de transferências em tempo real e controle de largura de banda.
- 📱 **Android SAF & DocumentsProvider:** Acesse armazenamentos remotos na nuvem nativamente em seletores de arquivos do sistema via Storage Access Framework e ponte de montagem VFS sem root ou FUSE.
- 🌐 **Modo Servidor:** Execute-o em um servidor, NAS ou VPS com Docker ou com os pacotes do servidor e use-o pelo navegador. Veja [Servidor e Docker](#servidor-e-docker).

---

## Capturas de Tela

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dark-ui.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/desktop-ui.png">
    <img alt="RClone Manager - Painel" src="assets/desktop-ui.png" width="90%">
  </picture>
  <br>
  <sub>Painel - Execuções rápidas, montagens e visão geral dos remotos</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Editor de Workflows" src="assets/workflow-builder.png" width="90%">
  <br>
  <sub>Editor de Workflows - Projete e automatize pipelines em nuvem com um canvas interativo baseado em nós</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Gerenciador de Arquivos Nautilus" src="assets/nautilus.png" width="90%">
  <br>
  <sub>Nautilus - Navegue, transfira e gerencie arquivos em todos os seus remotos</sub>
</p>

<p align="center">
  <i>📖 Quer ver mais? Confira a <b><a href="https://hakanismail.info/zarestia/rclone-manager/docs/gallery">Galeria da Wiki</a></b> com todos os recursos.</i>
</p>

---

## Instalação e Downloads

Instale o RClone Manager usando o seu gerenciador de pacotes preferido ou baixe os binários independentes diretamente da página de [Lançamentos (Releases)](https://github.com/Zarestia-Dev/rclone-manager/releases).

### Linux

| Fonte               | Versão                                                                                                                                                                                     | Comando de Instalação / Download                                                                                                          |
| :------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| **AUR**             | [![Versão AUR](https://img.shields.io/aur/version/rclone-manager?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager)                                       | `yay -S rclone-manager`                                                                                                                   |
| **AUR (Git)**       | [![Versão AUR](https://img.shields.io/aur/version/rclone-manager-git?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-git)                               | `yay -S rclone-manager-git`                                                                                                               |
| **Flathub**         | [![Flathub](https://img.shields.io/flathub/v/io.github.zarestia_dev.rclone-manager?style=flat&label=&color=2ec27e)](https://flathub.org/apps/io.github.zarestia_dev.rclone-manager)        | `flatpak install io.github.zarestia_dev.rclone-manager`                                                                                   |
| **Download Direto** | [![Lançamento GitHub](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [Últimos Lançamentos (.deb, .rpm, .pkg.tar.zst, .AppImage, ZIP Portátil)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guia:** [Wiki: Instalação - Linux](https://hakanismail.info/zarestia/rclone-manager/docs/installation-linux) (solução de problemas do Flatpak, snapshots, etc.)

### macOS

| Fonte               | Versão                                                                                                                                                                                                        | Comando de Instalação / Download                                                                           |
| :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------- |
| **Homebrew**        | [![Versão Homebrew](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/homebrew-zarestia/blob/main/Casks/rclone-manager.rb) | `brew tap Zarestia-Dev/zarestia && brew trust Zarestia-Dev/zarestia && brew install --cask rclone-manager` |
| **Download Direto** | [![Lançamento GitHub](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                    | [DMG, App Portátil em ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                 |

> 📚 **Guia:** [Wiki: Instalação - macOS](https://hakanismail.info/zarestia/rclone-manager/docs/installation-macos) (correções para macFUSE e Gatekeeper)

### Windows

| Fonte               | Versão                                                                                                                                                                                                           | Comando de Instalação / Download                                                                    |
| :------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **Winget**          | [![Versão Winget](https://img.shields.io/winget/v/RClone-Manager.rclone-manager?style=flat&label=&color=2ec27e)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/r/RClone-Manager/rclone-manager) | `winget install RClone-Manager.rclone-manager`                                                      |
| **Chocolatey**      | [![Versão Chocolatey](https://img.shields.io/chocolatey/v/rclone-manager?style=flat&label=&color=2ec27e)](https://community.chocolatey.org/packages/rclone-manager)                                              | `choco install rclone-manager`                                                                      |
| **Scoop**           | [![Versão Scoop](https://img.shields.io/scoop/v/rclone-manager?bucket=extras&style=flat&label=&color=2ec27e)](https://github.com/ScoopInstaller/Extras/blob/master/bucket/rclone-manager.json)                   | `scoop bucket add extras && scoop install rclone-manager`                                           |
| **Download Direto** | [![Lançamento GitHub](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                       | [Instalador EXE, MSI, ZIP Portátil](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Guia:** [Wiki: Instalação - Windows](https://hakanismail.info/zarestia/rclone-manager/docs/installation-windows) (requisitos de montagem do WinFsp e SmartScreen)

### Android (Beta)

| Fonte               | Versão                                                                                                                                                                                     | Comando de Instalação / Download                                                                                      |
| :------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **Download Direto** | [![Lançamento GitHub](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [Downloads APK (arm64-v8a, armeabi-v7a, x86_64, x86)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📱 **Storage Access Framework (SAF):** Inclui integração nativa com `DocumentsProvider` (`RcloneDocumentsProvider`) e uma ponte de montagem VFS em processo, expondo armazenamentos remotos diretamente aos seletores de arquivos do Android e aplicativos externos sem a necessidade de root ou `/dev/fuse`.
>
> 📚 **Guia:** [Wiki: Suporte a Android (Beta)](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android) (Detalhes do motor Go / librclone, provedor SAF e configuração)

### Servidor e Docker

Roda em um servidor, NAS ou outro computador e é usado pelo navegador. O Docker é a forma mais fácil de começar; os pacotes do servidor mostram um ícone na bandeja do sistema em desktops Linux e Windows.

| Fonte               | Versão                                                                                                                                                                                                                 | Comando de Instalação / Download                                                                                                                                               |
| :------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker**          | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager) | `docker compose up -d` com o [docker-compose.yml](docker-compose.yml), ou veja o [Início rápido com Docker](backend/server/README.md#quick-start-with-docker)                  |
| **AUR**             | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-server?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-server)                                                    | `yay -S rclone-manager-server`                                                                                                                                                 |
| **Download Direto** | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v)           | [Lançamentos do Servidor (.deb, .rpm, .pkg.tar.zst, Instalador EXE, MSI, ZIP para Linux, Windows e macOS)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) |

> 📚 **Guia:** [RClone Manager Server](backend/server/README.md) (volumes do Docker, autenticação, HTTPS, serviço systemd, proxies reversos) · [Wiki: Instalação - Servidor](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server)

> 🛠️ **Requisitos do Sistema:** A montagem de unidades requer WinFsp (Windows), macFUSE (macOS) ou FUSE3 (Linux). O Rclone em si é baixado automaticamente se estiver ausente; o app para Android já o inclui. Veja a [Wiki: Requisitos do Sistema](https://hakanismail.info/zarestia/rclone-manager/docs/Installation#%EF%B8%8F-dependencies).

---

## Desenvolvimento e Suporte

- **Compilando a partir do Código-Fonte:** Consulte o [Guia de Compilação](https://hakanismail.info/zarestia/rclone-manager/docs/building).
- **Qualidade do Código:** Verifique o [LINTING.md](LINTING.md) para diretrizes de estilo.
- **Solução de Problemas:** Visite nossa [Wiki de Solução de Problemas](https://hakanismail.info/zarestia/rclone-manager/docs/troubleshooting).

---

## Contribuindo

Aceitamos contribuições de todas as formas!

- 🌍 **Traduções:** Junte-se ao [Projeto Crowdin](https://crowdin.com/project/rclone-manger) ou leia o [Guia de Tradução](CONTRIBUTING.md#adding-translations).
- 🐛 **Bugs e Recursos:** Abra uma [issue](https://github.com/Zarestia-Dev/rclone-manager/issues) ou verifique o [Quadro do Projeto](https://github.com/users/Zarestia-Dev/projects/2).
- 🔧 **Alterações de Código:** Por favor, leia o [CONTRIBUTING.md](CONTRIBUTING.md) antes de enviar um Pull Request.
- 👥 **Colaboradores:** Confira o [CONTRIBUTORS.md](CONTRIBUTORS.md) para ver todos que ajudaram a construir o RClone Manager.

---

## Licença e Suporte

- **Licença:** Licenciado sob a [GNU GPLv3](LICENSE) – livre para usar, modificar e distribuir.
- **Suporte:** Se você gosta deste projeto, por favor, considere deixar uma ⭐ no GitHub!

<p align="center">
  Desenvolvido com ❤️ pela Equipe de Desenvolvimento Zarestia<br>
  <sub>Distribuído por Rclone | Construído com Angular & Tauri</sub>
</p>
