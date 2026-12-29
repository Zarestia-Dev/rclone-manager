# VSS snapshot helper

Desktop and server builds on Windows offer **Read from Windows snapshot (VSS)** for Sync
and Copy profiles when using the local rclone engine. The Windows host running RClone Manager
determines availability. If an enabled profile cannot obtain a snapshot, the job stops before
submitting a transfer to rclone.

### Set up the helper

In an administrator-controlled installation under Program Files, click **Enable VSS helper** and confirm Windows elevation.
Opening a profile or saving an unrelated setting never installs it.

For Windows server, use a regular local or domain Windows account for the server process.
While signed in as that account, obtain its SID with `whoami /user`. On the server, open
PowerShell as an administrator in the directory containing a trusted server executable under
Program Files. Keep the executable and its parent directories writable only by trusted Windows
administrative identities. Run the following with the SID of the account that runs the server:

```powershell
$serverAccountSid = '<SID from whoami /user>'
$result = Start-Process -FilePath '.\rclone-manager-server.exe' -ArgumentList '--install-vss-helper', $serverAccountSid -Wait -PassThru
$result.ExitCode
```

Exit code 0 means setup completed. The server checks its process identity at runtime and
uses only the helper for that account. The profile editor shows the helper status. The
server's HTTP interface cannot install the helper.

### Remove the helper

The helper is shared by desktop, portable and server instances that run under the same Windows
account. Turning off VSS for one profile leaves the helper available to other profiles. Before
uninstalling the last instance that uses it, finish any snapshot backups and run the following
from an elevated PowerShell. Use that instance's executable and the SID of its Windows account.

```powershell
$serverAccountSid = '<SID from whoami /user>'
# Use a unique file in the administrator-controlled working directory.
$outputFile = Join-Path (Get-Location).Path ('vss-removal-' + [guid]::NewGuid().ToString('N') + '.json')
$result = Start-Process -FilePath '.\rclone-manager-server.exe' -ArgumentList '--remove-vss-helper', $serverAccountSid -RedirectStandardOutput $outputFile -Wait -PassThru
$result.ExitCode
Get-Content -LiteralPath $outputFile
```

Exit code 0 confirms removal of the helper task and scripts and cleanup of confirmed
session records. Release executables open without a console. The example redirects
their output to a file so the administrator can read the review count and path. The
protected review directory and lock file may remain.
After removing the task and scripts, the command tries to remove the protected compiler
temporary directory. If this cleanup cannot finish, it reports the directory in
`compilerTempReviewPath` for administrator review and still exits successfully.
Exit code 20 indicates that setup or administrator verification failed. Exit code 21
indicates an unexpected helper registration or directory. Exit code 22 indicates a busy
or locked helper. Exit code 23 indicates an unexpected session record or an unconfirmed
owned-snapshot cleanup. Exit code 24 indicates that removal did not finish. Exit code 101
indicates that the executable was outside an administrator-controlled Program Files path.
The application uninstallers leave the shared helper available to other instances.

### Recover after uninstall or interruption

If the last app copy has already been removed, extract a trusted current Windows server
package to an administrator-controlled staging directory under Program Files. Run the
removal command with the original Windows account SID. It can recover recorded snapshots
when the scheduled task has already been removed. Keep the review records and remove the
staging copy after the command completes.

At app or server startup, an already-enabled helper checks past sessions even when every
profile has VSS turned off. It retries the check before each VSS job and before removal.
It verifies the exact snapshot ID and volume before deleting an owned snapshot, including
after Windows reassigns its device path. It verifies the recorded target before removing
an exposure link. Confirmed cleanup receipts are pruned on the next maintenance pass
after 24 hours. Unverified records remain available for administrator review.

An interruption can leave a well-formed record without a snapshot ID. The helper moves its
protected record to `%ProgramData%/RCloneManagerVss/<account SID>/review` and leaves all
unverified snapshots in place. The helper can then accept a new job or be removed. The
warning in the application or server log points to the records. The before/after inventory
in a review record helps the administrator inspect Windows VSS. From an elevated PowerShell, run `vssadmin list shadows` and compare
the volume and exact IDs with the protected `receipt.json` (or `receipt.json.new`) and
`review.json`. Check with the Windows administrator or backup product that owns
the snapshot before taking any action. Creation time, volume and inventory differences
alone cannot establish ownership. An administrator may archive the entire protected
review entry once the investigation is documented. Invalid, foreign, or
unexpected records still stop the helper and require investigation.

### Snapshot behavior

The elevated executable installs only these embedded resources beneath
`CommonApplicationData/RCloneManagerVss/<user SID>` and an on-demand SYSTEM task.
The task has **no triggers** and never receives rclone configuration, credentials, destinations
or commands to execute. It creates/exposes/removes only its owned snapshots. The app keeps
running as the user and transfers files through its existing rclone jobs. The snapshot
retains NTFS file permissions, and the helper does not read or relay file contents.

The task registration, ownership, permissions and installed resources are verified
before use. The installer records hashes in an administrator-protected manifest for the
supported protocol. The helper can stay installed across app builds using that protocol.
The first upgrade from the earlier helper requires administrator approval. The SYSTEM
broker has a protected compiler temporary directory and starts with Windows-only module
lookup. If someone pre-created a helper directory with unsafe permissions or an unexpected
owner, an administrator must inspect it. Setup leaves it in place.

Only the intended user can run and read the task. A local-only, first-instance named pipe
limits messages and checks that user's identity after reading the first message. The client
verifies the pipe owner before sending source paths. It uses identification-level security
and verifies the requested ID in a protected receipt before accepting a snapshot.

Sources must be ordinary local paths on one fixed NTFS volume. Multiple files and folders
on that volume are supported. A source path containing a reparse point is rejected,
including junctions and some cloud placeholder folders such as OneDrive. Link following
is disabled in the snapshot filesystem, so the profile's `--copy-links` option does
not apply to VSS reads.
VSS uses ClientAccessible without application-writer coordination. It captures the on-disk
state and does not guarantee database consistency. Keep Windows fully patched and use
standard NTFS permissions on the source volume. In particular, apply the Windows ACL
fixes for [CVE-2021-36934](https://msrc.microsoft.com/update-guide/vulnerability/CVE-2021-36934)
on affected systems. Windows can discard older restore points or previous versions when
shadow storage fills. If VSS reports insufficient shadow
storage, review Windows VSS configuration as an administrator. The helper does not resize
shadow storage or delete unrelated snapshots to make room.

### Review a destination

Local destinations must be absolute paths on fixed drives. The app resolves junctions
and the deepest existing directory before comparing every destination to every live source.
It uses the resolved path for the transfer. Mapped drives and UNC paths remain unavailable.

A saved Windows Sync or Copy profile may also use a folder on a named SFTP remote.
Use a version of rclone with SFTP `host_keys` support, its built-in SSH client,
an explicit user and an absolute path to a trusted `known_hosts_file` on a fixed drive.
Use plain host entries, including the port for nonstandard ports.
Hashed names, patterns and certificate authorities are unsupported.
Runtime overrides for the destination are limited to host, port, user and known_hosts_file.
Wrappers, cloud remotes, scoped transfers, separate backup directories and suffixes
are outside this feature.

1. Save the profile, then reopen its settings with VSS enabled.
2. Check the displayed account, host, port and destination against the intended storage.
   Approve only independent storage. If the destination maps back to the live source,
   **both Sync and Copy can overwrite newer files** with the snapshot version.
3. Choose **Review and approve destination**. This writes and removes a unique test file.
   The app checks for that file in the live source, its subfolders and its parents.
   This check cannot rule out delayed replication. If cleanup fails, check the exact
   path shown in the error before removing the test file.

Approval is local to the Windows account, backend, profile and operation. It is stored
under `%LOCALAPPDATA%/RCloneManager/vss-approvals` outside profile exports. The record
contains a digest of the source paths and routing identity, including the selected server
keys. The probe and the transfer use those exact keys, even if the trust file changes
during snapshot creation. A later run reads the file again and requires another review
if the matching keys changed. Opening settings and dry runs do not write a test file.
Real transfers repeat the probe. A loop or uncertain cleanup revokes the approval.
After correcting the destination, review it again before the next scheduled run.
A missing or mismatched approval stops scheduled jobs without prompting or falling
back to live reads.

VSS Sync delays deletions until after transfers and keeps the rclone I/O-error guard enabled.
Profiles with VSS disabled retain their existing destination and deletion settings.

### Snapshot lifetime

The helper expects the first request within 15 seconds of connecting. During a transfer,
the app sends a heartbeat every 15 seconds and the helper acknowledges it. After 60 seconds
of awake Windows time without a complete message, or when the connection closes, the
helper releases the lease and cleans up its snapshot. Windows sleep and hibernation do
not count toward the awake deadline. Pausing an entire VM is a hypervisor operation and
can behave differently. Byte transfer must stop if the lease is lost. A successful job
requires a protected cleanup receipt. Start the profile again to request a fresh snapshot.
The helper holds one snapshot lease per Windows account. Manual starts report a busy
helper immediately. Scheduled starts wait up to two minutes for the in-app slot and up
to two minutes for a busy scheduled task. They fail with a busy message if either wait
expires. Schedule profiles at different times with enough time for the previous backup
to finish.

Run `Test-VssPolicy.ps1` with PowerShell 5.1 or later. It uses synthetic state and fake CIM
inventory; on Windows it also tests a private native named pipe without creating snapshots
or scheduled tasks. Real Windows UAC, snapshot reading as the ordinary user, and GUI acceptance
remain end-to-end checks. The Windows CI job runs the policy tests.

References: [Microsoft VSS requester security](https://learn.microsoft.com/en-us/windows/win32/vss/security-considerations-for-requestors),
[client identification after a pipe read](https://learn.microsoft.com/en-us/windows/win32/api/namedpipeapi/nf-namedpipeapi-impersonatenamedpipeclient).
