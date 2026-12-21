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
  <a href="CONTRIBUTING.md#adding-translations">Çeviriye yardım edin</a> •
  <a href="https://crowdin.com/project/rclone-manger">Crowdin</a>
</p>

<p align="center">
  <b>Rclone uzak bağlantılarını stil ve kolaylıkla yönetmek için güçlü, çapraz platform bir GUI.</b><br>
  <i>Angular 22 + Tauri ile yapıldı · Linux • Windows • macOS • Android (Beta) • Sunucu (Docker) • ARM Desteği</i>
</p>

<p align="center">
  <a href="https://hakanismail.info/zarestia/rclone-manager/architecture">
    <img src="https://img.shields.io/badge/Architecture-Specification-blueviolet?style=for-the-badge" alt="Mimari Spesifikasyon">
  </a>
</p>

<p align="center">
  <a href="https://hakanismail.info/zarestia/rclone-manager/docs">
    <img src="https://img.shields.io/badge/📚_Dökümantasyon_Wiki-blue?style=flat-square" alt="Dökümantasyon">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/releases">
    <img src="https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat-square&color=2ec27e" alt="Son Sürüm">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/releases">
    <img src="https://img.shields.io/github/downloads/Zarestia-Dev/rclone-manager/total?style=flat-square&color=e66100" alt="İndirmeler">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/blob/master/LICENSE">
    <img src="https://img.shields.io/github/license/Zarestia-Dev/rclone-manager?style=flat-square&color=9141ac" alt="Lisans">
  </a>
  <a href="https://github.com/Zarestia-Dev/rclone-manager/stargazers">
    <img src="https://img.shields.io/github/stars/Zarestia-Dev/rclone-manager?style=flat-square&color=3584e4" alt="Yıldızlar">
  </a>
  <a href="https://crowdin.com/project/rclone-manger">
    <img src="https://badges.crowdin.net/rclone-manger/localized.svg?style=flat-square" alt="Crowdin Durumu">
  </a>
</p>

---

## Genel Bakış

**RClone Manager**, uzak dosya yönetimini ve senkronizasyonunu basitleştirir. Rclone'u temel alarak, uzak dosyaları zahmetsizce aktarmak, bağlamak ve sunmak için yerleşik bir dosya yöneticisi (**Nautilus**) içeren bir masaüstü ortamı sunar.

- 📂 **Nautilus Dosya Yöneticisi:** Uzak dosyaları tarayın, düzenleyin, taşıyın, kopyalayın, yeniden adlandırın ve silin.
- 👁️ **Dosya Görüntüleyici:** Videolar, resimler, PDF'ler, ses ve metinler için yerleşik önizlemeler.
- ⚡ **Görsel İş Akışları (Workflows):** Etkileşimli düğüm tabanlı tuval, cron zamanlayıcılar, klasör izleyiciler ve anlık uyarı bildirimleriyle çok adımlı bulut hatlarını tasarlayın ve otomatikleştirin.
- 🚀 **Hızlı Görevler (Quick Runs):** Duruma duyarlı bir kart ızgarasından tek tıklamayla bulut işlemlerini ve özel CLI bayrak ön ayarlarını tetikleyin.
- ⚙️ **Bağlama ve Sunma:** Kolay bağlama kontrolleri ve sunma yönetimi (WebDAV, SFTP, HTTP, FTP).
- 🔄 **Görev İzleyici:** Gerçek zamanlı aktarım izleme ve bant genişliği kontrolü.
- 📱 **Android SAF & DocumentsProvider:** Root veya FUSE gerektirmeden Depolama Erişim Çerçevesi (SAF) ve yerleşik VFS bağlama köprüsüyle bulut remotes'larına sistem dosya seçicilerinden doğrudan erişin.
- 🌐 **Sunucu Modu:** Docker veya sunucu paketleriyle bir sunucuda, NAS'ta ya da VPS'te çalıştırın ve tarayıcınızdan kullanın. Bkz. [Sunucu ve Docker](#sunucu-ve-docker).

---

## Ekran Görüntüleri

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dark-ui.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/desktop-ui.png">
    <img alt="RClone Manager - Kontrol Paneli" src="assets/desktop-ui.png" width="90%">
  </picture>
  <br>
  <sub>Kontrol Paneli - Hızlı Görevler, Bağlantılar ve uzak depolama genel görünümü</sub>
</p>

<p align="center">
  <img alt="RClone Manager - İş Akışı Tasarımcısı" src="assets/workflow-builder.png" width="90%">
  <br>
  <sub>İş Akışı Tasarımcısı - Etkileşimli düğüm tabanlı tuval üzerinde çok adımlı bulut hatları tasarlayın ve otomatikleştirin</sub>
</p>

<p align="center">
  <img alt="RClone Manager - Nautilus Dosya Yöneticisi" src="assets/nautilus.png" width="90%">
  <br>
  <sub>Nautilus - Tüm uzak depolarınız arasında dosyalarınızı görüntüleyin, aktarın ve yönetin</sub>
</p>

<p align="center">
  <i>📖 Daha fazla görmek ister misiniz? Tüm özellikler için <b><a href="https://hakanismail.info/zarestia/rclone-manager/docs/gallery">Wiki Galeri</a></b> sayfasına göz atın.</i>
</p>

---

## Kurulum ve İndirmeler

RClone Manager'ı tercih ettiğiniz paket yöneticisini kullanarak yükleyin veya doğrudan [Sürümler](https://github.com/Zarestia-Dev/rclone-manager/releases) sayfasından indirin.

### Linux

| Kaynak               | Sürüm                                                                                                                                                                               | Kurulum Komutu / İndirme                                                                                                              |
| :------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| **AUR**              | [![AUR Sürümü](https://img.shields.io/aur/version/rclone-manager?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager)                                | `yay -S rclone-manager`                                                                                                               |
| **AUR (Git)**        | [![AUR Sürümü](https://img.shields.io/aur/version/rclone-manager-git?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-git)                        | `yay -S rclone-manager-git`                                                                                                           |
| **Flathub**          | [![Flathub](https://img.shields.io/flathub/v/io.github.zarestia_dev.rclone-manager?style=flat&label=&color=2ec27e)](https://flathub.org/apps/io.github.zarestia_dev.rclone-manager) | `flatpak install io.github.zarestia_dev.rclone-manager`                                                                               |
| **Doğrudan İndirme** | [![Son Sürüm](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)  | [Son Sürümler (.deb, .rpm, .pkg.tar.zst, .AppImage, Taşınabilir ZIP)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Kılavuz:** [Wiki: Kurulum - Linux](https://hakanismail.info/zarestia/rclone-manager/docs/installation-linux) (Flatpak sorun giderme vb.)

### macOS

| Kaynak               | Sürüm                                                                                                                                                                                                         | Kurulum Komutu / İndirme                                                                                   |
| :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------- |
| **Homebrew**         | [![Homebrew Sürümü](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/homebrew-zarestia/blob/main/Casks/rclone-manager.rb) | `brew tap Zarestia-Dev/zarestia && brew trust Zarestia-Dev/zarestia && brew install --cask rclone-manager` |
| **Doğrudan İndirme** | [![Son Sürüm](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                            | [DMG, Taşınabilir uygulama ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)            |

> 📚 **Kılavuz:** [Wiki: Kurulum - macOS](https://hakanismail.info/zarestia/rclone-manager/docs/installation-macos) (macFUSE & Gatekeeper düzeltmeleri)

### Windows

| Kaynak               | Sürüm                                                                                                                                                                                                            | Kurulum Komutu / İndirme                                                                            |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **Winget**           | [![Winget Sürümü](https://img.shields.io/winget/v/RClone-Manager.rclone-manager?style=flat&label=&color=2ec27e)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/r/RClone-Manager/rclone-manager) | `winget install RClone-Manager.rclone-manager`                                                      |
| **Chocolatey**       | [![Chocolatey Sürümü](https://img.shields.io/chocolatey/v/rclone-manager?style=flat&label=&color=2ec27e)](https://community.chocolatey.org/packages/rclone-manager)                                              | `choco install rclone-manager`                                                                      |
| **Scoop**            | [![Scoop Sürümü](https://img.shields.io/scoop/v/rclone-manager?bucket=extras&style=flat&label=&color=2ec27e)](https://github.com/ScoopInstaller/Extras/blob/master/bucket/rclone-manager.json)                   | `scoop bucket add extras && scoop install rclone-manager`                                           |
| **Doğrudan İndirme** | [![Son Sürüm](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest)                               | [Kurulum EXE, MSI, Taşınabilir ZIP](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📚 **Kılavuz:** [Wiki: Kurulum - Windows](https://hakanismail.info/zarestia/rclone-manager/docs/installation-windows) (WinFsp bağlama gereksinimleri & SmartScreen)

### Android (Beta)

| Kaynak               | Sürüm                                                                                                                                                                              | Kurulum Komutu / İndirme                                                                                                |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| **Doğrudan İndirme** | [![Son Sürüm](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) | [APK İndirmeleri (arm64-v8a, armeabi-v7a, x86_64, x86)](https://github.com/Zarestia-Dev/rclone-manager/releases/latest) |

> 📱 **Depolama Erişim Çerçevesi (SAF):** Yerel `DocumentsProvider` (`RcloneDocumentsProvider`) entegrasyonu ve dahili VFS bağlama köprüsü içerir; root veya `/dev/fuse` gerektirmeden bulut bağlantılarını doğrudan Android sistem dosya seçicilerine ve harici dosya yöneticilerine sunar.
>
> 📚 **Kılavuz:** [Wiki: Android Desteği (Beta)](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android) (Go motoru / librclone detayları, SAF sağlayıcısı & kurulum)

### Sunucu ve Docker

Bir sunucuda, NAS'ta veya başka bir bilgisayarda çalışır ve tarayıcıdan kullanılır. Başlamanın en kolay yolu Docker'dır; sunucu paketleri Linux ve Windows masaüstlerinde sistem tepsisinde bir simge gösterir.

| Kaynak               | Sürüm                                                                                                                                                                                                                  | Kurulum Komutu / İndirme                                                                                                                                              |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker**           | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager) | [docker-compose.yml](docker-compose.yml) ile `docker compose up -d` veya bkz. [Docker ile hızlı başlangıç](backend/server/README.md#quick-start-with-docker)          |
| **AUR**              | [![AUR Version](https://img.shields.io/aur/version/rclone-manager-server?style=flat&label=&color=2ec27e)](https://aur.archlinux.org/packages/rclone-manager-server)                                                    | `yay -S rclone-manager-server`                                                                                                                                        |
| **Doğrudan İndirme** | [![Server Release](https://img.shields.io/github/v/release/Zarestia-Dev/rclone-manager?filter=server-v*&style=flat&label=&color=2ec27e)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v)           | [Sunucu Sürümleri (.deb, .rpm, .pkg.tar.zst, Kurulum EXE, MSI, Linux, Windows ve macOS için ZIP)](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) |

> 📚 **Kılavuz:** [RClone Manager Server](backend/server/README.md) (Docker birimleri, kimlik doğrulama, HTTPS, systemd hizmeti, ters proxy) · [Wiki: Kurulum - Sunucu](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server)

> 🛠️ **Sistem Gereksinimleri:** Sürücüleri bağlamak WinFsp (Windows), macFUSE (macOS) veya FUSE3 (Linux) gerektirir. Rclone eksikse otomatik olarak indirilir; Android uygulamasında zaten yerleşiktir. Bkz. [Wiki: Sistem Gereksinimleri](https://hakanismail.info/zarestia/rclone-manager/docs/Installation#%EF%B8%8F-dependencies).

---

## Geliştirme ve Destek

- **Kaynaktan Derleme:** [Derleme Kılavuzu](https://hakanismail.info/zarestia/rclone-manager/docs/building) sayfasına bakın.
- **Kod Kalitesi:** Tarz kuralları için [LINTING.md](LINTING.md) dosyasına bakın.
- **Sorun Giderme:** [Sorun Giderme Wiki](https://hakanismail.info/zarestia/rclone-manager/docs/troubleshooting) sayfamızı ziyaret edin.

---

## Katkıda Bulunma

Her türlü katkıyı memnuniyetle karşılıyoruz!

- 🌍 **Çeviriler:** [Crowdin Projesi](https://crowdin.com/project/rclone-manger)'ne katılın veya [Çeviri Kılavuzu](CONTRIBUTING.md#adding-translations)'nu okuyun.
- 🐛 **Hatalar & Özellikler:** Bir [Sorun (Issue)](https://github.com/Zarestia-Dev/rclone-manager/issues) açın veya [Proje Panosu](https://github.com/users/Zarestia-Dev/projects/2)'nu kontrol edin.
- 🔧 **Kod Değişiklikleri:** Pull Request göndermeden önce lütfen [CONTRIBUTING.md](CONTRIBUTING.md) dosyasını okuyun.
- 👥 **Katkıda Bulunanlar:** RClone Manager'a katkıda bulunan herkesi görmek için [CONTRIBUTORS.md](CONTRIBUTORS.md) dosyasına göz atın.

---

## Lisans ve Destek

- **Lisans:** [GNU GPLv3](LICENSE) altında lisanslanmıştır – kullanmak, değiştirmek ve dağıtmak serbesttir.
- **Destek:** Bu projeyi beğendiyseniz, lütfen GitHub üzerinde bir ⭐ bırakmayı düşünün!

<p align="center">
  Zarestia Dev Ekibi tarafından ❤️ ile yapıldı<br>
  <sub>Rclone ile Desteklenmektedir | Angular & Tauri ile Yapılmıştır</sub>
</p>
