# RClone Manager Server

Manage Rclone from your browser on a server, NAS, or another computer. The server
runs your transfers and automations; the browser provides the interface.

## Choose the right build

| Build                    | Use it when                                                    | Native desktop libraries     | Updating the application                  |
| ------------------------ | -------------------------------------------------------------- | ---------------------------- | ----------------------------------------- |
| **Docker / pure server** | You want a background service on a server or NAS               | None                         | In-app for the ZIP; pull the Docker image |
| **Server packages**      | You want the web interface on your desktop, with a system tray | None (no GTK, WebKit or X11) | In-app: installs the new package or setup |
| **Desktop app**          | You want the interface in a local application window           | Required by Tauri            | Native updater where supported            |

The desktop executable is `rclone-manager`. The server is `rclone-manager-server`
in the ZIPs and the packages; Windows adds `.exe`. On Linux and Windows it shows a
system tray whenever a desktop session is there to show it; macOS builds have no
tray. The server replaces the RClone Manager Headless app (0.3.6 and older); see
[Moving from RClone Manager Headless](#moving-from-rclone-manager-headless).

Each [`server-v<version>` release](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v) has these downloads:

- **Server:** `rclone-manager-server-<version>-<os>-<arch>.zip`. It contains the
  `rclone-manager-server` executable (`.exe` on Windows), `LICENSE`, a short
  `README.txt` and, on Linux, the systemd service template. The executable embeds
  the UI, translations, and HTML templates. The same ZIP is used for downloads and
  updates; the updater extracts only the executable.
- **Server packages:** `rclone-manager-server-<version>-linux-<arch>.deb`,
  `….rpm`, `….pkg.tar.zst` (Arch Linux, with the systemd service and its user, as
  the AUR package) and `rclone-manager-server-<version>-windows-<arch>-setup.exe`
  (per user, no administrator rights) or `rclone-manager-server-<version>-windows-<arch>.msi`
  (for all users; installing and every update ask for administrator approval).
  The tray shows over D-Bus on Linux and needs no other library; without a desktop
  session the server runs without it. The DEB, RPM and Arch package update through
  `pkexec`, which asks for the administrator password in the desktop session.

`<arch>` is `x64` or `arm64`; Linux also has `x86`, `armv7` and `armv6`. macOS has
the ZIP only; the packages are for Linux and Windows.
Download the ZIP for your operating system and processor, extract it, and run
`./rclone-manager-server` (`.\rclone-manager-server.exe` on Windows).
Linux executables require glibc 2.35+ and the D-Bus runtime library; mounting also
requires FUSE. They are not static binaries for Alpine/musl.
The Docker image runs the same server, for x64 and arm64.

## Quick start with Docker

```bash
docker run -d \
  --name rclone-manager \
  --restart=unless-stopped \
  --init \
  --stop-timeout 30 \
  -p 127.0.0.1:8080:8080 \
  -v rclone-config:/config \
  -v rclone-manager-data:/data \
  ghcr.io/zarestia-dev/rclone-manager:latest
```

Or download [`docker-compose.yml`](../../docker-compose.yml) and run `docker compose up -d`.

Open `http://localhost:8080` on the Docker host. For access from another computer,
use `-p 8080:8080` and configure authentication and HTTPS as described in the
[configuration guide](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-server).

Keep both volumes when replacing the container:

- `/data`: application settings, credentials storage, and the downloaded Rclone binary.
- `/config`: Rclone's `rclone.conf`.

### Choose the file browser's Home folder

The file browser opens `$HOME` as **Home**, which is the empty `/home/rclone-manager`
inside the container. To open your own files instead, mount them and set `HOME` to a
folder inside the mount:

```bash
docker run -d \
  ... \
  -v /srv/files:/srv/files \
  -e HOME=/srv/files \
  ghcr.io/zarestia-dev/rclone-manager:latest
```

Do not mount your files at `/home/rclone-manager`. On every start where that folder's
owner differs from `PUID:PGID`, the container changes the owner of everything in it,
which on a large share takes a long time and can break other apps' access to it.

Setting `HOME` does not put anything in that folder: the image keeps Rclone's cache in
`/data/cache` (`XDG_CACHE_HOME`) and the other settings in `/config` and `/data`.

### Folders with other mounts inside (ZFS datasets, disks, network shares)

A mounted folder includes what was mounted below it when the container started. A ZFS
dataset, disk or share mounted on the host later shows up as an empty folder. Restart the
container after mounting it, or add `rslave` so that new host mounts reach the running
container:

```bash
docker run -d \
  ... \
  -v /mnt/tank:/mnt/tank:rslave \
  ghcr.io/zarestia-dev/rclone-manager:latest
```

`rslave` works on Linux hosts, not with Docker Desktop, and needs a shared mount on the
host. If Docker answers `not a shared or slave mount`, run `sudo mount --make-rshared` on
the mount point that holds the folder. To also show remotes mounted in the container on
the host, use `rshared` instead. See Docker's
[bind propagation](https://docs.docker.com/engine/storage/bind-mounts/#configure-bind-propagation).

For a remote server, an SSH tunnel lets you keep the web port bound to localhost:

```bash
ssh -L 8080:127.0.0.1:8080 user@your-server
```

Then open `http://localhost:8080` on your computer.

Signing in to a cloud provider (Google Drive, OneDrive, Dropbox, …) needs no extra
port. When you create the remote, the app shows the provider's sign-in link; open it,
sign in, and the provider sends your browser to an address that cannot load
(for example `http://127.0.0.1:53682/?code=…`). Copy that page's whole address and paste it back
into the app. Publishing port 53682 would not help: Rclone's sign-in server listens on
the container's `127.0.0.1` only.

## Build and run the pure server

Run these commands from the application repository root after installing the
[build prerequisites](https://hakanismail.info/zarestia/rclone-manager/docs/building):

```bash
npm ci
npm run build:server
./backend/target/release/rclone-manager-server --host 127.0.0.1 --port 8080
```

`npm run build:server` builds Angular, then compiles the release server with the
frontend embedded in the executable. For a direct `cargo build --release`, run
`npm run build` first; compilation fails if the frontend is missing.

Builds with `debug_assertions` enabled serve files from disk; builds without it
embed the frontend.

For development:

```bash
npm run dev:server -- --host 127.0.0.1 --port 8080
```

This starts Angular's development server (open port 1420, it proxies `/api` to the server on
port 8080) and runs the server through Cargo. The UI reloads when `src/` changes, and the
server is built and started again when a Rust file under `backend/core` or `backend/server`, or a `main.json` translation,
changes. Arguments after `--` go to the server.

### Deploy outside the source checkout

The release executable includes the UI, translations, and HTML templates.
Copy the executable to the destination; no `browser/` or `i18n/` directory is needed.
Rclone requires filesystem paths for templates, so the application materializes
those templates in its cache directory when needed. Settings, credentials, logs,
and the separately managed Rclone binary remain outside the executable.

`core` is a shared Rust library, not another executable you need to launch.
For an explicit Cargo target, binaries are under
`backend/target/<target>/release/` instead of `backend/target/release/`.

### Server options

```bash
./rclone-manager-server \
  --host 127.0.0.1 \
  --port 8080 \
  --data-dir /path/to/app-data \
  --cache-dir /path/to/cache \
  --logs-dir /path/to/logs
```

Use `--user` and `--pass` together to enable authentication, and `--tls-cert` and
`--tls-key` together to enable HTTPS. Equivalent `RCLONE_MANAGER_*` environment
variables also work for standalone binaries. Run `--help` for the complete list.
Prefer `RCLONE_MANAGER_PASS` over `--pass`: command-line arguments are visible to
other users in the process list. Repeated wrong passwords are slowed down; the
correct password is never delayed.

A server without a password refuses to open under a domain name together with a port,
such as `http://files.example.com:8080`, because any web page could point its own domain
at your server and use it. IP addresses, `localhost`, single names such as `nas` and
names ending in `.local`, `.lan`, `.internal` or `.home.arpa` always work, and so does a
reverse proxy on port 80 or 443. For any other name, set a password, enable HTTPS or list the name in
`--allowed-hosts` (`RCLONE_MANAGER_ALLOWED_HOSTS`), separated by commas. The port is what
tells such a page from a proxy, so always set a password on a server that browsers reach
directly on port 80.

The server has no `--tray` option and no Tauri updater. It updates itself from
the signed release ZIP when its executable and directory belong to the user running it.

### Uploads and reverse proxies

Files uploaded from the browser are staged in `<cache-dir>/uploads` and removed
when the transfer ends, so the cache directory needs room for your largest upload.
The upload request stays open until the transfer to the remote has finished. Behind
a reverse proxy, raise the request-body limit and the read timeout (for nginx:
`client_max_body_size 0;`, `proxy_request_buffering off;` and a long
`proxy_read_timeout`), or large uploads fail in the browser while the transfer
carries on.

## Linux systemd service

A standalone server service template is provided in
[`linux/rclone-manager-server.service`](https://github.com/Zarestia-Dev/rclone-manager/blob/master/backend/server/linux/rclone-manager-server.service).
The commands at the top of the file create the `rclone-manager` service user and
install the executable under `/opt/rclone-manager`, owned by that user, so the
application can update itself. An executable owned by root (for example in
`/usr/bin`) disables in-app updates; replace it manually instead. Edit the
credentials before enabling the service. This template uses the pure server and
needs no desktop session or virtual display.

### Arch Linux (AUR)

```bash
yay -S rclone-manager-server
```

The package installs the server to `/usr/bin` with its menu entry, the systemd
unit, and the `rclone-manager` service user (home `/var/lib/rclone-manager`). It
depends only on `glibc`, `gcc-libs` and `dbus`. On a desktop, start it from the
menu. As a service, put `RCLONE_MANAGER_USER` and `RCLONE_MANAGER_PASS` in
`/etc/rclone-manager/server.env` (mode 600), then run
`sudo systemctl enable --now rclone-manager-server`. Pacman owns the executable, so
the application only announces new versions; update with `yay -Syu`.

## Moving from RClone Manager Headless

The server replaces the RClone Manager Headless app (0.3.6 and older). It keeps
its settings, remotes and data folder (`com.rclone.manager.headless`), and on its
first start it moves the app's start-at-login and file manager (Send To) entries
to its own name.

- **DEB and RPM:** the in-app update installs `rclone-manager-server`, which
  removes the `r-clone-manager-headless` package. The paths the old app ran from
  (`/usr/bin/rclone-manager-headless` and `rclone-manager-headless-bin`) start the
  server until the package is removed.
- **Windows setup:** the in-app update removes the old installation, keeping its
  settings, and starts the server.
- **Windows MSI:** the in-app update replaces the old MSI. Start
  **RClone Manager Server** once from the Start menu; until then, the old
  start-at-login entry points to the removed program.
- **Arch Linux:** `rclone-manager-headless` is replaced by `rclone-manager-server`.
  Install the Arch package from the release (`sudo pacman -U rclone-manager-server-*.pkg.tar.zst`)
  or `yay -S rclone-manager-server` once, and let pacman remove the old package.

## Server packages

The DEB, RPM, Arch
package, Windows setup and MSI are made from `backend/server/package/` by
`release-server.yml`.

## Downloads and updates

- [GitHub releases](https://github.com/Zarestia-Dev/rclone-manager/releases?q=server-v): check the server release description and its package requirements.
- [Container registry](https://github.com/Zarestia-Dev/rclone-manager/pkgs/container/rclone-manager): Docker images.
- [Installation guide](https://hakanismail.info/zarestia/rclone-manager/docs/installation-server): deployment and service setup.

For Docker Compose deployments:

```bash
docker compose pull
docker compose up -d
```

The ZIP and the server packages update themselves from the app; the AUR package
updates with `yay -Syu`. When a ZIP executable is owned by root, stop the service,
replace the binary, then restart it. Preserve your data, configuration, and
credential files. Rclone engine updates are separate from updates to RClone
Manager itself.
