# Sync before signing in to Windows

The option applies to saved one-way Sync profiles on a Windows x64 host using the local rclone executable. Start on Startup and Start early at sign-in still control the desktop application. Use a regular read-only SFTP Mount profile with auto-start for a drive letter that should appear after you sign in.

## Set up a profile

1. Sign in under the standard Windows account that will run the Sync. Give that account access to the intended source and destination. Use an account with the **Log on as a batch job** right.
2. Save the Sync profile. Create a separate encrypted rclone configuration for its remotes. Give its credentials only the access the profile needs. The copy used by the task will be accessible without unlocking the RClone Manager vault.
3. Open the saved Sync profile, choose **Set up boot Sync**, and provide the path and password for the separate configuration. Server setup requires HTTPS and server authentication. The app writes a task XML file for this profile when you select **Approve and prepare task**.
4. Open Windows Task Scheduler as an administrator. Import the generated file using its filename as the task name, and verify that the action launches the installed RClone Manager executable. Keep the listed standard account, the **At startup** trigger, and **Run whether user is logged on or not** with the Windows password. Leave **Run with highest privileges** and **Do not store password** cleared.
5. After a cold boot, refresh the status in the Sync profile. Windows can reject the logon before RClone Manager runs and leave **Last Run Result** unchanged. The status checks Task Scheduler history when Windows makes it available. If an expected run is missing, check the batch-logon right and the stored Windows password in Task Scheduler.

New boot Sync tasks for the same Windows account are spaced 30 seconds apart. Preserve the generated delay when importing each task. If other password-based tasks run at startup, give them a separate delay in Task Scheduler.

Review the Sync on disposable folders with dry-run enabled before approving it for live data. The runner supports a single source, named remotes, and the Sync and inline filter options accepted at approval. It refuses VSS, inline credentials, external filter files, run-time macros, application-wide rclone overrides, and options it cannot translate faithfully. A boot-approved profile is skipped by app auto-start at sign-in to keep the two automatic launches from overlapping. Manual runs remain available.

## Changes and removal

The approval records the saved profile and rclone executable hashes. Changes to the saved remote settings, or changing the contents of the approved rclone executable during an update, require reapproval. If the RClone Manager executable moves, import a new task for the new path. Refresh the dedicated config through the same reapproval process if its credentials change.

To reapprove a profile or remove the feature before uninstalling RClone Manager, finish any running sync and delete its task in Task Scheduler as an administrator. Then choose **Clear approval** in the profile to remove the encrypted configuration copy, encrypted credential, XML and approval. The original source, destination and dedicated config file stay in their existing locations.

## Windows validation

- With a new account or profile and boot Sync off, open the editor and start the application. Check that the existing sign-in settings retain their values, and that no boot Sync directories, tasks or credential artifacts were created.
- Under a standard account, approve a test source and destination containing spaces. Use a protected, independently encrypted config and include a filter, a pre-existing destination file, and a separate backup directory. Cold boot with the application vault locked. Check the Task Scheduler event for the actual account and confirm that interactive sign-in happened after the job. Verify the destination, the archived version and the exclusion. Repeat with dry-run and verify all three directories stay unchanged.
- For a slow Sync, sign in while the job runs. Confirm that the profile does not start twice and that the configured read-only SFTP drive appears in the intended desktop session.
- Try setup with VSS selected, a remote engine, and an administrator account. Confirm that all three are rejected before creating a task or approval. Edit the remote settings and, separately, replace the approved rclone executable with another official test version. Each change should prevent the worker from touching the destination.
- Test from a separate standard account and verify that it cannot read the approval, config copy or encrypted credential. Deny batch logon for the disposable task account, cold boot, and check that the application shows the Task Scheduler failure with the remediation even though the runner never starts.
- End the task, remove it in Task Scheduler, and clear the approval. Verify the task and its generated files are gone, and sign in again to check that the profile's usual app auto-start can run.

## Security boundaries

Windows holds the batch-logon password. The app stores the separate rclone configuration password with user-scoped Windows DPAPI, Windows' per-user data protection API. It passes that password only in the environment of the one-shot rclone process. No RC listener or vault unlock is used in the task. Approval hashes detect accidental changes. A task user can edit their own files, so hash checks do not protect the user from themselves. The task runs with that standard account’s permissions. The app does not elevate or register a task from user-writable instructions.
