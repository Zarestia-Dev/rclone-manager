# VSS snapshot helper

Desktop and server builds on Windows offer **Read from Windows snapshot (VSS)** for Sync
and Copy profiles when using the local rclone engine. The Windows host running RClone Manager
determines availability. If an enabled profile cannot obtain a snapshot, the job stops before
submitting a transfer to rclone.

### Set up the helper

In the Windows desktop app, click **Enable VSS helper** and confirm Windows elevation.
Opening a profile or saving an unrelated setting never installs it.

For Windows server, use a regular local or domain Windows account for the server process.
While signed in as that account, obtain its SID with `whoami /user`. On the server, open
PowerShell as an administrator in the directory containing the server executable. Run the
following with the SID of the account that runs the server:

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
$result = Start-Process -FilePath '.\rclone-manager-server.exe' -ArgumentList '--remove-vss-helper', $serverAccountSid -Wait -PassThru
$result.ExitCode
```

Exit code 0 confirms removal of the helper task and scripts. The protected records of past
runs are kept. Exit code 20 indicates that setup or administrator verification failed.
Exit code 21 indicates an unexpected helper registration or directory. Exit code 22 indicates
a busy or locked helper. Exit code 23 means snapshot recovery or validation requires review.
Exit code 24 indicates that removal did not finish. An enabled VSS profile requires helper
setup again before it can run. The application uninstallers leave the shared helper in place.

### Recover after uninstall or interruption

If the last app copy has already been removed, extract a trusted Windows server package
with the same helper version into a temporary directory. From an elevated PowerShell in
that directory, run the removal command above with the original Windows account SID.
The command checks the exact task registration and looks for snapshots with validated
ownership records before removing the task and helper scripts. It can also recover recorded
snapshots when the task itself is already missing. After exit code 0, delete the temporary
app copy. The protected records are kept for review.

After an unexpected restart, the next request or the removal command tries to recover
previous snapshots before continuing. The helper uses the recorded snapshot ID and volume to
recover the snapshot even if Windows reassigns its device path. It verifies the original
recorded target before removing an exposure link. A restart can interrupt snapshot creation before Windows
returns an ID or before the helper records it. When a record is missing or cannot establish
ownership, the helper reports that Windows administrator review is required. Removal returns
exit code 23. Inspect the records in
`%ProgramData%/RCloneManagerVss/<account SID>/sessions` and the Windows VSS inventory.
Do not identify a snapshot solely by its creation time or volume. Preserve any snapshot whose
ownership cannot be established.

### Snapshot behavior

The elevated executable installs only these embedded resources beneath
`CommonApplicationData/RCloneManagerVss/<user SID>` and an on-demand SYSTEM task.
The task has **no triggers** and never receives rclone configuration, credentials, destinations
or commands to execute. It creates/exposes/removes only its owned snapshots. The app keeps
running as the user and transfers files through its existing rclone jobs. The snapshot
retains NTFS file permissions, and the helper does not read or relay file contents.

The task action and files are verified before use. Code files are owned by Administrators,
protected from user writes, and byte-matched to the current executable. Re-enable the helper
with administrator approval when upgrading from a build with older helper files. Only the intended
user can run/read the task. A local-only, first-instance named pipe limits messages and checks
that user's identity after reading the first message. The client verifies that the connected
pipe is owned by SYSTEM before sending source paths. It uses identification-level security
and verifies the job ID in a protected receipt before accepting a snapshot.

Sources must be ordinary local paths on one fixed NTFS volume. Multiple files/folders on that
volume are supported. Link following is explicitly disabled on the snapshot filesystem;
there is no fallback to a live source. VSS uses ClientAccessible without application-writer
coordination. It captures the on-disk state and does not guarantee database consistency.

Local destinations must be absolute drive paths. The app resolves junctions and the deepest
existing directory before comparing every destination to every live source. It uses the
resolved path for the transfer. Directly configured network backends such as SFTP, SMB and
S3 are supported. Alias and composite remotes, inline remote definitions, and unrecognized
backend types are rejected because their final destination cannot be verified.

The helper expects the first request within 15 seconds of connecting. During a transfer,
the app sends a heartbeat every 15 seconds. If the connection closes or a full message
fails to arrive within 60 seconds, the helper releases the lease and cleans up its snapshot.
A successful transfer must confirm that its snapshot was removed. Protected receipts allow
recovery of the specific snapshot after an interruption. Ambiguous ownership stops recovery
for review.

Run `Test-VssPolicy.ps1` with PowerShell 5.1 or later. It uses synthetic state and fake CIM
inventory; on Windows it also tests a private native named pipe without creating snapshots
or scheduled tasks. Real Windows UAC, snapshot reading as the ordinary user, and GUI acceptance
remain end-to-end checks. The Windows CI job runs the policy tests.

References: [Microsoft VSS requester security](https://learn.microsoft.com/en-us/windows/win32/vss/security-considerations-for-requestors),
[client identification after a pipe read](https://learn.microsoft.com/en-us/windows/win32/api/namedpipeapi/nf-namedpipeapi-impersonatenamedpipeclient).
