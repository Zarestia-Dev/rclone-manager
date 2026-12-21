# After 0.3.7: from Headless to Server

0.3.7 is the release that moves RClone Manager Headless (0.3.6 and older) to
RClone Manager Server. Once it is published, the transition scaffolding goes and
the server's releases get their own tag.

**Before 0.3.7 ships**

- [x] Let the server also recognise `server-v` tags (`release_prefixes` in
      `server/src/lib.rs`, matched in `core/src/services/updates/mod.rs`). Without it a
      0.3.7 server would never see a `server-v` release. The 0.3.7 release itself stays
      `headless-v`: the Headless app 0.3.6 and the 0.3.7 betas only look for that.

**After 0.3.7 is published**

- [x] Tag the server's releases `server-v<version>` (`release-server.yml`,
      `validateTag`, `publish-to-aur.sh`, `PKGBUILD-server`, the website's
      `isHeadlessRelease` and docs, AGENTS.md Rule 17). Deploy the website change before
      the first `server-v` release is published, or the desktop page lists it.
- [x] The server's `release_prefix` is `server-v` only; 0.3.7 accepts both and finds
      `server-v` releases.
- [x] Server releases no longer get a `latest.json` (`tauriUpdateJson` removed).
- [x] The 0.3.7-only Headless-named DEB and RPM copies are no longer built.
- [ ] Keep the `headless-v0.3.7` release published: it is the last one the Headless
      app 0.3.6 and the 0.3.7 betas look for, and its `latest.json` moves those installs
      to the server. Delete the older `headless-v` releases that are no longer needed.
- [x] Once the first `server-v` release is published, drop the skip rule for the
      Headless-named 0.3.7 copies in the website's `downloads.utils.ts` and its spec,
      and its mention in AGENTS.md Rule 17: until then `headless-v0.3.7` is the newest
      server release the downloads page shows.

**Stays after the cleanup** (installed versions or existing installs depend on it):
the data folder `com.rclone.manager.headless`, the product's
`integration_key`, the `/usr/bin/rclone-manager-headless[-bin]`
launcher links, the start-at-login and Send To migration (`LEGACY_NAME`), the MSI
UpgradeCode, the packages' conflicts/replaces of the Headless package, the
manifest's `asset` field (versions before `url` download by it) and the legacy
supervisor receipt in `binary.rs` (versions before 0.3.7-beta.3).

# Server platform support

`release-server.yml` builds `rclone-manager-server` archives for Linux, Windows,
and macOS on x86_64 and aarch64, and the same server as DEB, RPM, Arch, Windows
setup and MSI packages for Linux and Windows. Confirm the builds and their runtime
dependencies on CI before publishing the draft release.

Only add targets supported by both Rclone and this application's dependencies.
Rclone's `bin/cross-compile.go` (`osarches` and `archFlags`) is the reference for
upstream release targets; a Rust target alone is not evidence of application support.

- [x] Rclone download mapping in `core/src/rclone/binaries/util.rs` (`get_arch`):
      `x86` → `386`, and 32-bit ARM → `arm-v7` / `arm-v6` / `arm` from the target
      features (Rust reports every one as `arm`).
- [x] The Linux x86, ARMv7 and ARMv6 jobs build on CI (Release Server run 49281624519,
      2026-12-14): the ZIP, DEB, RPM and Arch package of each, signed under `linux-i686`,
      `linux-armv7` and `linux-armv6` (DEB `armhf`, RPM `armv6hl`/`armv7hl`, Arch `armv6h`/
      `armv7h`; the ARMv6 binary is `Tag_CPU_arch: v6`). Still open: the downloads page with
      real release files, and installing the packages on a device.
- [x] Linux ARMv7 build job in `release-server.yml` (`armv7-unknown-linux-gnueabihf`,
      cross-built on the x86_64 runner with `gcc-arm-linux-gnueabihf`, nfpm architecture
      `arm7`, file name `armv7`, update target `linux-armv7`); AGENTS.md Rule 17, UPDATER.md
      and the website parser and docs know the name. Checked locally with `cargo zigbuild
      --target armv7-unknown-linux-gnueabihf.2.35` (zig needs a writable `ZIG_LIB_DIR` copy)
      and run under `qemu-arm` with Debian's armhf glibc: `--version`, startup, HTTP, SSE and
      the rclone engine work. Not tried: the CI job itself (the gcc cross toolchain), the
      a real ARMv7 device (mounting,
      transfers, signals).
- [x] `aws-lc-sys` (rustls' default provider through `reqwest`, `axum-server` and
      `rumqttc`) stays next to `ring`: it built for x86 and ARMv7 without trouble, and
      `reqwest`'s `rustls-no-provider` needs a provider installed before every client
      and loses the post-quantum key exchange. MQTT builds its own `ring` config
      because rustls cannot pick a process default with both compiled in.
- [x] Linux ARMv6 build job in `release-server.yml` (`arm-unknown-linux-gnueabihf`, nfpm
      `arm6`, file name `armv6`, update target `linux-armv6`; `target()` in `manifest.rs` tells
      it from ARMv7 by the target features). It is built with `cargo zigbuild` (pinned
      `cargo-zigbuild` and `ziglang` from pip, glibc 2.35), not with the cross gcc: the Ubuntu
      `gcc-arm-linux-gnueabihf` and the start-up files of its C library are ARMv7 Thumb-2
      code. Checked locally: `Tag_CPU_arch: v6`, and the server starts and answers HTTP under
      `qemu-arm -cpu arm1176` with Raspbian's ARMv6 glibc 2.36. Not tried: installing the
      packages and a real Raspberry Pi.
      The server catalog grows to 28 entries, about 48 KiB at the 1.7 KiB per entry of 0.3.8
      (27 KiB for 16 entries); versions up to 0.3.7 refuse more than 64 KiB, so one more
      target of four files still fits (about 54 KiB), two more come close (about 61 KiB).

**Not planned** (evaluated 2026-12-14 with `cargo zigbuild --release` of the server; keep
these out of the download list unless a real user and a test machine turn up):

- **Linux ARMv5 and MIPS/MIPSLE:** do not build. The CPUs have no 64-bit atomics and `ksni`,
  `tower-http` and `rcman` (`storage/mod.rs:145`, `NEXT_TEMP_ID`) use `AtomicU64`, so fixing
  rcman alone changes nothing. `ring` has no MIPS assembly, and MIPS devices are mostly
  OpenWrt routers on musl while the server is a glibc build.
- **FreeBSD, NetBSD:** `ring` and `aws-lc-sys` compile. `netstat2` (Linux, Android, macOS, iOS
  and Windows only; `find_pids_on_port`) fails first; with it gated, `rclone-manager-core`
  has no `monitor_network_changes` (`utils/io/network.rs`) and no `AutoLaunch` outside
  Linux, macOS, Windows and Android, and `provision.rs` rejects the OS. FreeBSD is the only
  realistic one (Rust tier 2, rclone builds it); it needs those three gates and a VM.
- **OpenBSD, AIX, Plan 9, Solaris:** Rust tier 3 or unsupported, and zig cannot cross-compile
  C for Solaris, so CI could not build them like the other targets.

Android stays in the mobile release workflow. WebAssembly is not a standalone
server target and is disabled in the inspected Rclone release matrix.

# Application updater

- [x] The downloaded package is no longer kept in memory until the user restarts: apply
      reads the verified cache back through `AppUpdate::download` (downloaded again if the
      cache is gone). Not done: streaming the download itself to disk, which changes
      `AppUpdate`, the verification and the package installers together.

# Android media range workaround

- [x] Removed the media range backport (`MediaRangeResponse.kt`, its unit tests and
      the Gradle hook): the locked Wry 0.57.1 ships the upstream fix
      ([wry#1865](https://github.com/tauri-apps/wry/pull/1865)) in `RustWebViewClient.kt`.
- [x] Verified local/remote audio and video playback and seeking on Android
      after the removal (2026-10-25).

# Multi-source sync: offer separate destination folders

A sync of several sources into one destination now runs as one `union` (correct, but no
server-side copy, and a changed-only watcher syncs every source; see CHANGELOG). Often the
user did not mean to merge the sources at all and wants `Backup/A`, `Backup/B`.

- [ ] In the profile editor (`app-operation-config`), when the operation is Sync, there are
      two or more sources and one destination, show an `app-alert-banner` (info) that says the
      sources are merged into one folder, with a button "Put each source in its own folder".
      Copy and Move get the same offer: they now run one after another for the same reason.
- [ ] Decide how the profile stores it. Today a profile has `srcFs` (several) and one
      `dstFs`, and `submit_transfer_batch` pairs every source with that destination. Either a
      flag that makes the backend use `<dest>/<source folder name>`, or one destination per
      source in the config. The flag keeps old profiles and the wizard unchanged.
- [ ] Names that clash: `drive:photos` and `box:photos` both end in `photos`, and a remote
      root (`drive:`) has no folder name (use the remote name). Refuse or suffix, and show the
      resulting paths before saving.
- [ ] Say what happens to files already in the destination: a sync into `Backup/A` leaves
      what the merged sync put in `Backup` itself where it is (nothing is deleted, but it stays
      there as a second copy).
- [ ] Optional "Why?" link in the banner opening a `MatBottomSheet` with a short animation of
      the user's own source and destination names: two syncs taking each other's files for
      leftovers versus one merged view. It plays once, with a replay button, and no idle loop.

# Recognise mounts, serves and jobs the app did not start in this session (done)

Mounts and serves already running when the app connects to an rclone (after a restart, the
server, another computer) are linked to their saved profile or Quick Run by their source and
target (`guess_mount_starter` / `guess_serve_starter` in `rclone/state/cache.rs`). Neither
carries a marker of ours (unlike a job's `_group`, see the jobs below), so the guess can be
wrong when two profiles share a source and target.

**Remember what the app started, per rclone process (exact, before any guess)**

`job/list` returns rclone's `executeId`, a UUID made once per rclone process
(`fs/rc/jobs/job.go:133`, returned at `:416`). The same value after a reconnect means the same
rclone process, so the serve ids and mount points the app saw are still the same
objects; a new value means rclone restarted and none of them exist any more.

- [x] A record per remote backend (`rclone/state/started.rs`, a file per backend in the cache
      folder): rclone's `executeId` and, for the serves and mounts that have a starter, origin or
      execute id, only those and the serve id or mount point with its `MountedOn`; never options,
      passwords or tokens (a serve's `params` can hold them). Written whenever the mounts or
      serves change. The local rclone ends with the app, so it has none.
- [x] The poller reads `job/list` first (`RemoteCache::attach_run`). The same `executeId` as in
      the record: a serve (same id) or mount (same point, same `MountedOn`) new to the cache gets
      its starter, origin, execute id and mount type from the record, exactly; any other
      `executeId` ignores the record, and the guess by source and target follows as before.
      Entries rclone no longer lists leave the record with the next write.
- [x] Android's documents provider keeps its own store (`saf_bridge`) on purpose: it serves its
      mounts while the process is dead and the Kotlin side reads it, so it cannot be this file.
      The local rclone has no record, so the two do not overlap.

**Jobs: done, the group is the record**

Every rc call is a job of rclone (`jobs.NewJob` in `fs/rc/rcserver/rcserver.go:346`, also each
input of a `job/batch`), so `job/list` shows the app's own polls and listings as running jobs,
and a synchronous call of another client looks exactly like an async job (`job/status` has no
call and no async flag). Jobs are therefore not recorded locally: the stats group is the only
thing of ours rclone keeps, and it works across restarts and across computers.

- [x] The group of every job the app lists is `rcm/<type>/<origin>/<remote>/<starter>/<execute
id>`, each part percent-encoded, `-` for none, `<starter>` one of `p:<profile>`,
      `q:<id>:<name>[:<workflow id>:<name>:<node>]`, `w:<workflow id>:<name>:<node>`
      (`JobMetadata::named_group` / `from_group`). Queries that are never listed are
      `rcm-query/...`. Explicit groups (uploads, a file browser's listing) stay as they are.
- [x] The poller adds `job/list` to its batch. A running id that no running job of the cache
      explains, and that was unexplained at the poll before as well, is read with `job/status`
      once; a running job with an `rcm` group is added to the cache (start time from rclone) and
      followed like any other (`adopt_unknown_jobs`). Everything else is left alone: other clients'
      jobs are not listed, as they cannot be told from calls.
- [x] The race with a job the app is starting (rclone knows the id before the cache does) is
      closed twice: an id needs two polls, and the insert re-checks the cache in the same step
      (`JobCache::adopt_job`: a running job of that id, or one of that group, wins). rclone numbers
      jobs from 1 after a restart, so only the same id _and_ group counts as the same job.
- [x] Adopted jobs announce nothing (no toast, alert or notification): a second app on the same
      rclone would send each one twice.
- Not carried: the source and destination (not in the group), the workflows that led to the
  job (a job taken over starts a lineage of its own), the request for a retry, and the rest of
  a chain of copies that the app ran in the background (it lives in the process).
- Profiles have no ids, so a renamed profile keeps its old name on a job that was already
  running.

# File viewer: large PDF and image on desktop and mobile

On the server a PDF or image streams to the browser. In the desktop and mobile app the
`rclone://` and `local-asset://` protocols (`desktop/src/native/protocol.rs`) can only answer
with a whole `Vec<u8>`, and a request without a `Range` header (PDF, image) asks for the whole
file, so a very large file is read into memory. On Android Wry also copies the body into a Java
`byte[]` (`wry-0.58.2/src/android/binding.rs`), so the heap can run out.

- [ ] Decide how a file above a size is shown: offer to open it in the default app instead of
      the viewer, give pdf.js a `Range` transport, or serve the files over a loopback HTTP
      server on desktop (that also fixes audio and video on WebKitGTK).
- [ ] Until then the 64 MiB `NATIVE_BODY_BUDGET_BYTES` only bounds how many bodies are in memory
      at once, not the size of one.
