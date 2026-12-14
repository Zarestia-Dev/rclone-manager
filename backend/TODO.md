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
- [ ] Once the first `server-v` release is published, drop the skip rule for the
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
- [ ] Confirm the Linux x86 job (`i686`, built with `gcc-multilib`) on CI, then check
      the downloads page parses its files.
- [ ] Add a Linux ARMv7 build job: a cross C toolchain (`gcc-arm-linux-gnueabihf`), nfpm
      architecture `arm7` and the file name `armv7` (AGENTS.md Rule 17 and the website
      parser only know `x86` so far). Locally, `cargo zigbuild --target
      armv7-unknown-linux-gnueabihf.2.31` builds the server (zig needs a writable
      `ZIG_LIB_DIR` copy); the binary is untested, it needs an ARMv7 device or VM.
- [x] `aws-lc-sys` (rustls' default provider through `reqwest`, `axum-server` and
      `rumqttc`) stays next to `ring`: it built for x86 and ARMv7 without trouble, and
      `reqwest`'s `rustls-no-provider` needs a provider installed before every client
      and loses the post-quantum key exchange. MQTT builds its own `ring` config
      because rustls cannot pick a process default with both compiled in.
- [ ] Evaluate Linux ARMv5/ARMv6 and MIPS/MIPSLE from Rclone's matrix. Windows x86 is
      dropped: Windows 11 is 64-bit only and Windows 10 is out of support.
      Check Rust target availability, TLS dependencies, C toolchains, minimum OS/libc,
      and native credential storage before adding a build job.
- [ ] Evaluate FreeBSD, NetBSD, OpenBSD, Solaris, AIX, and Plan 9 individually.
      `core/src/rclone/binaries/provision.rs` currently accepts Linux/macOS/Windows only;
      `netstat2` and other platform integrations also limit support. Replace or gate
      unsupported integrations and document unavailable features before advertising
      these platforms. Some may remain unsupported by Rust or required dependencies.
- [ ] For every added target, verify build/linking, Rclone provisioning and
      startup, HTTP/SSE, transfers, credential storage, signals/service shutdown,
      and mounting where supported on a real machine or suitable VM.
- [ ] Extend archive naming, website download parsing, and installation docs
      together when a target is ready. Keep unsupported targets out of the download
      list; document exact runtime requirements for each released archive.

Android stays in the mobile release workflow. WebAssembly is not a standalone
server target and is disabled in the inspected Rclone release matrix.

# Application updater

- [ ] Stream update downloads to disk. `download.rs` buffers the whole package in
      memory (up to `MAX_ARTIFACT_SIZE`), and extraction, the staged payload and the
      apply step each hold another copy. Hash and verify while streaming and pass file
      paths through `AppUpdate` instead of `Vec<u8>`.
- [ ] Clean the update cache after a committed update. `app-updates/*.payload` and the
      Android `update.apk` are only overwritten by the next update, never removed.
- [ ] Back up the configuration before the first launch of a new version. Rollback
      restores only the executable, so a version that migrates settings and then fails
      to start can leave data an older build cannot read.
- [ ] Split `UpdaterError` and the shared state types between the application and the
      Rclone engine updaters, and move `updater_running` out of `RcloneState`.
- [ ] Give `update_found` and `download_progress` typed constants and payloads in
      `utils/types/events.rs` instead of ad-hoc `APP_EVENT` JSON.
- [ ] Consider dropping the consecutive-update handoff (`next.json`) from the
      supervisor: it carries much of its complexity for a rare case.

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
