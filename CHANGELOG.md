# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Search With Tia** — Press `Ctrl + K`, choose **Search with Tia** in the app menu or click Tia, the mascot, to search the whole app: remotes and their settings, profiles, Quick Runs, workflows, preferences, Rclone flags, backends, templates, the providers you can add and commands. Choose a result to go there; it opens the window or page at the right place. What belongs to the place you are in comes first, and what you are already looking at is left out. Profiles, Quick Runs and workflows also have a button that starts or stops them, and a remote has one that opens its files. The arrow keys move through the results and **Enter** opens the first one.
- **Find a File in a Remote** — In **Search with Tia**, choose **Search files in** a remote to find files and folders by name anywhere in it, for example `report 2026` or `*.pdf`. Open what was found, show it in its folder, download it or, where the remote supports it, copy a public link. rclone reads the whole remote for a search, so it starts only when you ask for it and you can stop it. The first 200 matches are shown, with the words you typed marked in their names. When a search in a folder of the file browser finds nothing, a button goes on with the same words in the whole remote.
- **Tips From Tia** — Tia, the mascot, now sits in the corner of the main view and of **Quick Run** by default and tells you about something you have not set up yet and that fits the page you are on, for example a public link, an automation, alerts by Telegram, your cloud as a drive or on the TV, a folder kept the same on several devices, two clouds side by side, templates or encrypted files. The button in its balloon takes you there, in the setup wizard straight to that goal, and **Next tip** shows another one. A new tip comes up at most once a day, and in **Preferences** one about a setting you have not used. To see one at any time, search for **Show a tip** with `Ctrl + K`. The menu of the balloon, or a right click on Tia, makes Tia tell you only about problems, or nothing at all, and hides it. **Preferences › General** has the same choices in the card **Tia and the wizard**, together with the settings of the setup wizard, which had a tab of their own.
- **Tia Tells You What Went Wrong** — When a profile, Quick Run, workflow or automation fails or cannot start, Tia says so from its corner, with the reason when the app knows it and a button to what helps: sign in to the remote again, open the settings, or run it again. Once it works, the message goes away by itself. A message you close does not come back for the same reason until it has worked again. **Search with Tia** lists everything that failed under **Needs attention**, and what runs now with a button to stop it. When a job you started finishes well, Tia claps its ears.
- **Tia Shows You Where** — When Tia leads you somewhere, it comes along, marks what it is about and says what to do there: the path that does not exist, the port that is not allowed, the schedule to turn on, the button that runs what the wizard just set up. **Show me around** in **Search with Tia** goes through the main view, the file browser or the workflow editor one thing at a time. Whoever is new to the file browser or the workflow editor sees that once by itself, unless tips are off. **Escape** or using what is marked closes it.
- **While You Were Away** — When you come back after ten minutes or more, Tia tells you in one sentence what finished in the meantime. Runs of the same profile, Quick Run or workflow count as one, and **Search with Tia** lists them all, each leading to its details. This follows the setting for tips.
- **Missed Schedules** — A schedule runs only while the app does. When the app was closed at the planned time, for example because the computer was off at night, Tia now says which profile, Quick Run or workflow did not run and when it was due, with a **Run now** button. Schedules that run again within the hour or that also start with the app are left out.
- **Sign in Again Where It Is Needed** — When the sign-in of a remote has expired, the file browser and the **Disk Usage** card have a **Sign in again** button, and the ⋮ menu of every remote that signs in with its provider has it at any time.
- **Search for What You Want to Do** — **Search with Tia** also finds the goals of the setup wizard, for example **Back up my files to the cloud** when you type `backup`, and opens the wizard for that goal. You can also say it in your own words: `something like the Google Drive app` offers to use that remote like a folder, or to add Google Drive first if you have none. This works offline, by words the app knows in each language.
- **Write to Tia What You Want** — Write a whole sentence in **Search with Tia**, for example `back up my photos to demo every evening`, and Tia shows what it understood: the folder, the remote, the time and what it does with them, each next to your own words. Choose a part that is wrong to change it. The setup wizard then opens filled in, asks only what you did not say and ends in its summary, so nothing starts before you confirm it. A sentence with several jobs, such as `first back up my documents, then my photos, and let me know when it's done`, becomes a workflow. **This folder** means the one open in the file browser, a cloud you do not have yet is added on the way, and a setup you already have is offered instead of a second one. What Tia did not understand it says and leaves out. Words without their accents and small typing mistakes are fine. This works offline, by words the app knows in each language. The first step of the wizard and an empty **Workflow** page have a **Write it to Tia** button.
- **Ask Tia** — **Search with Tia** understands simple questions in every language of the app: `how do I change the language`, `find report.pdf in demo`, `why did my backup fail`, `stop everything`. It answers from what the app knows: `when does my next backup run` lists what is scheduled, the next one first, `when did my last backup run` what ended lately, and `how much space is left` how full your remotes are. `show me the logs` opens the log of a remote, `empty the trash` lists the remotes that have one and asks before it deletes anything, and `restart rclone` leads to the button for it. `disconnect gdrive` and `stop backing up my photos` show what runs with its stop button, and `sign in again to gdrive` opens that remote's connection. `how long will it take` shows how much of a running job is done and the time left, `did holiday finish` how its last run ended, `my cloud is full` how full your remotes are and which trash can be emptied, and `share a link`, `encrypt my files` or `two clouds side by side` tell how it is done and lead there. `start holiday` finds the profile, Quick Run or workflow of that name with its start button, `add google drive` the cloud to add, and settings and windows are also found by what people call them, such as `speed`, `password` or `update`. The light, dark and system themes can be chosen there too, and every search of the app now finds words that are typed without their accents.
- **Paste an rclone Command** — Paste a command such as `rclone copy ~/photos gdrive:photos --transfers 8` into **Search with Tia**, and it opens a new Quick Run with the command read in **Import from CLI**.
- **More Tips From Tia** — Tia also tells that a sentence is enough to set something up, that a job that can delete files has a dry run, and that the transfer speed can be limited.
- **Workflows in the Setup Wizard** — The new goal **Run several jobs one after another** puts profiles and Quick Runs you already have into a workflow, in the order and at the times you choose. It can go on when a job fails and send a notification at the end. A job you do not have yet can be set up on the way with **Set up a new job**. The workflow then opens in its editor. An empty **Workflow** page leads to it too. A profile is copied with its settings as they are then.
- **The Setup Wizard Follows You** — The wizard now starts from where you open it: with the remote you are looking at, or with the folder you right-click in the file browser. In **Flow** it makes a Quick Run, elsewhere a profile, and over an open workflow it adds the job to that workflow. The last step shows which of these it will be, lets you change it and give it a name, and **Only save** keeps the setup without starting it. The job list of the workflow editor and a remote without Quick Runs lead to the wizard too.
- **A Welcome Without Remotes** — While there is no remote, the main view and **Quick Run** in Flow show Tia with the steps to begin: add a remote or import a backup. It also shows which backend is in use and whether its engine is connected.
- **Bring Your Own rclone Config** — If you already use rclone, the main view and **Quick Run** without remotes have a button to choose your `rclone.conf`. The app then works with that very file, with all its remotes, and does not copy it. **Search with Tia** finds it with `rclone.conf` or `use my own config`.
- **Rename Bookmarks and Drives** — A bookmark or a local drive in the sidebar of the file browser can have a name of its own, so two folders with the same name are easy to tell apart. Right-click it and choose **Rename**. Only the sidebar shows this name: the folder itself is not renamed, and an empty name brings its own name back. Pointing at a bookmark now shows its full path. (#477)
- **Bookmark a Folder From Its Menu** — Right-click a folder in the file browser and choose **Add to Bookmarks**, or **Remove Bookmark** when it is one. Before, this needed dragging the folder to the sidebar or opening it first.
- **Tia Looks Away From Your Config File** — In the editor of the rclone config file, Tia wears a blindfold, because the file holds tokens and passwords. It warns about what is in the file, for example that it is not encrypted, that a remote is in use or that the passwords of a crypt remote must stay as they are, and **Next tip** shows more. Once closed, it stays closed until you choose **Show a tip** at the top of the window.

### Changed

- **Android: The Back Button** — Back now leaves what is on the screen, one step at a time: a dialog, a search or selection, the folder, the open remote or Quick Run, then Flow or the file browser, and at last the app. Before, it went through every place you had visited, like a web browser.
- **Workflow Recipes** — **Presets & Recipes** is now **Recipes**, with short names, and each recipe opens laid out and fully in view, at the step that needs a folder first. Folders are left for you to choose instead of made-up ones, a recipe is stored only when you save or run it, so its schedule does not start before, and each one now also tells you when something fails. **Safe Sync with Failure Alert** did the same as the daily backup, and **Smart Drift Check** checked what a sync checks anyway; both are gone. Workflows you made from them stay as they are.
- **Clearer Menus for Remotes and Quick Runs** — The ⋮ menu of a remote is now the same in the main view and in **Quick Run**, with an icon for every entry. What deletes something is at the end and red: **Empty Trash**, **Reset Settings** and **Delete Remote**. The menu of a Quick Run holds only what is about that Quick Run; click the name of its remote for the rest.
- **Disk Usage Says Why** — The **Disk Usage** card now shows the reason when it cannot read a remote; it was only in a tooltip before.
- **Setup Wizard With Tia** — Tia goes through the setup wizard with you and says what each step is for, in place of the headings and notes that were spread over the steps.
- **Setup Wizard: Automatic Choice** — With **Automatic** as the place to save what the wizard makes, the choice now depends on where you open the wizard, no longer on the page the app starts on.
- **Setup Wizard: A Schedule Needs the App** — For a job on a schedule, or one that runs when a file changes, the wizard now says that it runs only while the app is open and offers to start the app with the computer or phone. The suggested daily time is 18:00 instead of 02:00, when most computers are off. A share can now start together with the app.
- **Setup Wizard: Copies Between Clouds on a Schedule** — A copy from one cloud to another can now run at a time you choose. Moving from one cloud to another still runs once.
- **Setup Wizard: The Folder of a Download** — The folder suggested for a download is named after the remote, no longer `<remote>-bisync`, and a folder that does not exist yet is said to be created without mentioning a new remote.
- **Rclone Flags Say What They Apply To** — The **Rclone Flags** window now says that its values apply to everything rclone runs and that a profile or Quick Run that sets the same flag uses its own value. This now also holds for rclone's default: with 8 transfers for everything, a profile set to 4 was saved without it and ran with 8. Saving a profile, Quick Run or template no longer copies the global values into it, so it goes on following them. **Search with Tia** lists these flags as **Rclone Flags (global)**.
- **Clearer Name for the Debounce Delay** — The delay of a job that runs when a file changes is now called **Wait after the last change**, with a note on what it does.
- **Setup Wizard: Escape Goes Back** — **Escape** now goes one step back instead of closing the wizard with everything you entered, and changing an answer keeps the folders you chose.
- **Setup Wizard: Settings in One Place** — The gear button of the wizard is gone. Its settings are in **Preferences › General**, in the card **Tia and the wizard**, and the last step of the wizard still lets you change where one setup is kept.
- **Clearer Reasons for a Failure** — An expired sign-in or a folder that does not exist is now named as such in the job details, in automations and in notifications, instead of rclone's raw text or a message about invalid flags. The raw text is still in the log.
- **Notification Actions Without a Rule** — The **Actions** tab in **Alerts & Notifications** points out an action that no rule uses, since it never sends anything, and has a button to the rules.

### Fixed

- **Repair Windows Did Not Open** — When rclone could not start, for example because its config file is locked with a password, the window that helps to fix it stayed away if the problem was found before the interface had loaded. It now opens as soon as the interface is ready, also for a locked config file chosen later.
- **Engine Problems: Reasons and Notices** — The window that helps to repair rclone showed the reason as raw data instead of a sentence, and the web interface said that every port was free without checking it. The notice about an engine that does not run now also shows when the problem was found before the interface had loaded, and stays until rclone runs again.
- **No Notification When rclone Cannot Start** — No notification came when rclone was missing or its config file was locked with a password. One now comes when the problem begins, and when a restart fails, the notification says why.
- **Changing the Config Password Could Leave the File Open** — When the new password was refused, the rclone config file stayed unencrypted. It is now encrypted with the old password again, and a blank password is refused before the file is touched. Encrypting the file while rclone does not run no longer reports an error after it worked.
- **The Stored Config Password Stays in the Backend** — The interface no longer reads the stored password of the rclone config file to unlock it, so it is not sent to the browser either.
- **Installing rclone Over a Running One** — On Linux, installing rclone into the folder of the rclone that runs failed. An install that fails now also leaves the old rclone whole, and one whose path cannot be saved is no longer reported as done.
- **rclone Left Running After Closing the App** — rclone could be started again while the app was closing, and then nothing stopped it.
- **Android 10: No Local Files** — On Android 10 every folder of the phone and its SD card looked empty, even with the storage permission granted. Without that permission, Android 10 and older now show the notice about file access too, its **Allow** button asks for the permission, and a job on a phone folder says that the access is missing instead of that the folder does not exist. (#478)
- **Android: SD Cards Missing in the File Browser** — SD cards and USB drives were not in the sidebar of the file browser. They now are, under the names Android gives them, and folders that do not exist on a phone, such as `/Desktop`, are gone. Android 10 and older let apps only read a card, not write to it, and do not show them USB drives. (#478)
- **Android 10 and Older: Asked for File Access at Every Start** — The system's question came at every start, even after the notice about it was closed for good. Only the **Allow** buttons ask for it now.
- **Android: Upload Did Nothing After the App Was Swiped Away** — When the app was swiped away while the system's file picker was open, choosing files to upload did nothing until the app was quit.
- **Metered Connection Notice for Screen Readers** — Screen readers could read the notice about a metered connection while it was hidden.
- **Closing a Dialog Moved What Was Behind It** — Closing a dialog could close the file browser or Flow behind it, or play its sliding animation again, for example when the app starts in the file browser or when the dialog was opened while the file browser was still loading.
- **A Second File Browser on Top of the First** — When the app starts in the file browser, `Ctrl + B` and the links to a folder opened another one over it. They now use the one that is there.
- **Forward With a Dialog Open** — The browser's Forward button opened the next place over an open dialog. Like Back, it now closes the dialog first.
- **A View Closed and Opened Again Quickly** — The window title stayed “RClone Manager” over the file browser, and on a phone the Back Button did not close the sidebar of the file browser, Flow or the main view. The title also kept the folder's name in Flow when the app starts in the file browser.
- **Changing the Default View While It Is Open** — When Flow, the file browser or the main view was open over another one and became the default view in Preferences, closing it showed the same view again.
- **Picking a Folder Changed the File Browser** — After a folder was picked in a dialog, or the picker was cancelled, the file browser behind it could jump to another folder.
- **Escape in the File Picker** — `Esc` closed the dialog under the picker together with it.
- **Why a Folder Was Refused** — On the desktop, the message about a folder that cannot be used, for example a mount folder that is not empty, showed a technical text instead of the reason.
- **Quick Run: Remotes From Environment Variables** — The ⋮ menu offered to clone, export and delete a remote that is set by environment variables, which the app cannot do.
- **Traditional Chinese: Unmount** — Several buttons and messages called unmounting a remote “uninstall”.
- **Empty Tab in the Quick Run Editor** — The list of tabs had a second, empty entry named `remote` above **Runtime Remote**. It is gone.
- **Long Names in Buttons** — Names too long for a button, for example of a profile, a folder in the file browser's sidebar or a file in the configuration editor, were cut off in the middle of a letter. They now end with an ellipsis.
- **Android: A Sync Without File Access Deleted the Copy** — Without **Allow access to all files**, Android shows the phone's folders as empty and reports no error. A sync from such a folder then deleted everything at the destination, and a copy or move said **Completed** without having copied the files. Transfers that read the phone's storage no longer start without this access. The message says what is missing, and Tia has an **Allow** button that opens the Android setting.
- **Two-Way Sync: Deleted Files Came Back** — **Resync** stayed on after the first run when the setup wizard was closed before that run ended, and whenever it was turned on by hand. Every later run then merged both sides again, so a file deleted on one side came back. It is now turned off in the profile or Quick Run once a run with it has succeeded.
- **Setup Wizard: A Failed First Sync Looked Finished** — The last step said **All set!** although the first two-way sync had failed. It now says so and has a **Retry** button.
- **Setup Wizard: Two Profiles for One Mount** — Mounting a new remote with the setup wizard left the empty **Default** profile the app adds to every remote next to the one the wizard made. The wizard's profile now takes its place and uses the **Default** VFS profile when it has the same options. A **Default** profile you have set up stays as it is.
- **Setup Wizard: A Copy for Every Attempt** — When what the wizard saved as a profile could not start, the profile stayed, and every further attempt added one more. It is now taken back, and **Remove this setup** also removes the VFS profile that came with it.
- **Setup Wizard: Look Through My Files Opened Nothing** — The first time after a start, the wizard closed and the file browser did not appear.
- **Setup Wizard: Size of a Folder** — When a cloud folder could not be measured, the summary gave the size of the whole cloud as the size of that folder.
- **File Watching: Wrong Reason** — A folder that exists but cannot be watched completely, for example because a folder in it may not be read, was reported as not existing yet, and the app tried again twice a second. It now gives the real reason and does not keep trying.
- **Setup Wizard: Open Led to the Main View** — When you already had the setup you asked for, **Open** closed the wizard but did not go to the Quick Run or profile.
- **File Browser: Search Without a Match** — A search that found nothing in a folder said that the folder was empty. It now says that there are no results.
- **File Browser: Error Codes Instead of Words** — A folder that could not be opened showed an internal code such as `backendErrors.remote.authExpired`. The file browser, the file viewer, **Properties**, **About Remote** and the comparison of two files now say what is wrong in your language.
- **Quick Run: Button Too Wide on a Phone** — The button that creates the first Quick Run of a remote ran over the edge of the screen when the remote had a long name.
- **File Browser: Search on a Phone** — The search button opened the search box behind the sidebar, and a tap beside the sidebar closed both. The sidebar now closes, and you can type at once.
- **Android: Sharing and the File Manager Shortcut on a Cold Start** — Sharing files to the app, or opening the file manager from the app icon's menu, while the app was closed only showed the main screen. The file browser now opens as soon as the app has started, or once the vault is unlocked.
- **Mounts, Serves and Jobs Refused by rclone 1.77** — rclone 1.77 refuses a call that sets an option it only reads process-wide, and new remotes were saved with one of them (`max_buffer_memory`). These options never had an effect on a single mount or job. They are now left out, also for profiles that already contain them.
- **Archives and Cryptcheck With rclone 1.77** — rclone 1.77 turns off the command these use unless it is enabled at start. The app now enables it for its own local engine. For a remote backend, start rclone with `--rc-enable-command`.
- **Saved Rclone Flags With rclone 1.77** — One saved flag that rclone refuses, such as `metadata_mapper`, no longer keeps the other saved flags from being applied at start.
- **Android: Quit Left the App Running** — If the app had been swiped away while it kept running in the background, **Quit** in its notification did not end it, and opening it again stayed on "Shutting Down". Quit now always ends the app.
- **Android: White Screen After Going Back** — With running in the background turned off, leaving the app with the Back button and opening it again could show an empty white screen.
- **Android: No Notification After the First Start** — The notification for running in the background stayed hidden until the app was started again if you allowed notifications after it had started. It now appears as soon as you allow them. If you refused notifications, turning the background setting on asks for them again.
- **Android: Theme Stuck After Reopening** — After the app was swiped away and opened again while it kept running, the **System** theme no longer followed the phone's light and dark mode. It now does, also for a change made while the app was closed.
- **White Flash at Start in Dark Mode** — The window now starts in the system's light or dark colours instead of always starting white.
- **Android: Shared Files Lost During an Upload** — Swiping the app away and opening it again deleted the copies of files shared to it, even while they were still uploading.
- **Android: Remotes in the Files App** — Copying, moving or renaming onto a name that already exists now keeps both items instead of replacing the old one. Moving or copying a folder keeps its empty subfolders, folders on remotes such as SFTP open at the right place, and a remote that is not mounted is refused for every action.
- **Active Automations** — The **Automations** panel counted a profile that starts with the app as inactive once it had started. Every automation that is turned on now counts as active, and its card says that it starts at every app start. (#479)
- **Where a Folder Opens** — The folder buttons of remotes, Quick Runs, automations, mounts and jobs now say whether a folder opens in the system file manager or in the app's file browser, and their icon matches. A button with several folders or profiles no longer shows a number, which looked like the number of mounts, and the folder menu shows the whole path. A mount on an automatic Windows drive no longer offers a folder named `*`. (#479)
- **Pale Text in Light Mode** — Descriptions, hints, section labels, form labels and the texts of empty lists were too pale to read easily in light mode. They are darker now; dark mode looks as before.
- **Reordering Lists** — While you drag an item in a list whose order you can change, the other items now slide aside instead of jumping.
- **RC Console on a Phone** — The **Restart engine** button no longer runs off the side of a narrow screen.
- **Untranslated Texts** — The question before an update and three update errors were in English in eight languages. The Turkish texts now call **Flow** by the name it has in the menu.
- **Links and Pictures in Markdown Files** — The preview of a Markdown file now shows pictures that have a title or whose name is written with `%20`, and leaves examples in code as they are. In Markdown and HTML files, a path that starts with `/` is now looked up from the root of the remote.
- **Web Server: Downloads From the Transfer List** — A file could not be downloaded from the list of transfers when the job's source or destination was a folder of a remote.

### Security

- **File Previews Read Only Your Remotes and Files** — The addresses that show, download or read the cover of a file now accept only a remote by its name or a full local path, in the web server and in the app. A remote with options of its own, which can run commands, is refused.
- **Commands From Other Web Pages (Web Server)** — The server accepts a command only as JSON, which a form on another web page cannot send.
- **Web Pages Posing as Your Server (Web Server)** — A server without a password no longer opens under a domain name together with a port, such as `http://files.example.com:8080`, because a web page could point its own domain at the server and run commands. IP addresses, local names such as `nas` or `nas.local`, and a reverse proxy on port 80 or 443 work as before. For any other name, set a password or list the name in `RCLONE_MANAGER_ALLOWED_HOSTS`.
- **Paths in File Previews Are Files** — A path such as `/api/…` in a previewed Markdown or HTML file now names a file of the remote, not an address of the server.
- **Covers and Opened Files Cannot Run Scripts** — The cover of an audio file is always sent as an image, whatever type the file names. The app, like the web server, no longer runs scripts in an HTML, SVG or XML file that is opened directly.

## [0.3.9] - 2026-12-21

### Added

- **Download Files and Folders as ZIP** — In the file browser, select one or more items, then right-click them or open **Path options**. **Download** saves a single file. **Download as ZIP** puts folders or several items into one ZIP, each under its own name and with its subfolders and empty folders. The ZIP is built as a job, which you can follow and stop in the job list. In the app, you choose where to save it. In the web UI, the browser download starts at once and the server sends the ZIP while it writes it, so nothing is stored on the server and the browser cannot show the total size. This works with server files and rclone remotes, including in Docker. In the app, files on this computer with the Local backend are left out; use **Compress** for them. ([#465](https://github.com/Zarestia-Dev/rclone-manager/issues/465))
- **Import a Single Remote** — In **Add New Remote**, choose **Import from rclone.conf**, paste one `[name]` section from a decrypted or plain-text config and click **Fill in the form**. Review the settings and choose another name if that remote already exists, then save. Thanks to [@repires](https://github.com/repires) ([#452](https://github.com/Zarestia-Dev/rclone-manager/pull/452)).
- **File Browser Columns and Captions** — In **View Options**, use **Visible Columns** to choose and reorder list columns or **Grid Captions** to show up to three lines under each name, depending on icon size. You can also sort by **Type**.
- **Move Tabs and Resize Panes Without Dragging** — Use **Move Tab Left** or **Move Tab Right** in the tab menu, or press `Ctrl + Shift + Left` or `Ctrl + Shift + Right`. In split view, focus the divider and press the arrow keys, or choose **Narrow left pane** or **Widen left pane** in **View Options**. Thanks to [@repires](https://github.com/repires) ([#426](https://github.com/Zarestia-Dev/rclone-manager/pull/426), [#425](https://github.com/Zarestia-Dev/rclone-manager/pull/425)).
- **Read From a Windows Snapshot (VSS)**: A Sync or Copy profile on Windows with the local rclone engine can read its local source from a Volume Shadow Copy (**Read from a Windows snapshot (VSS)** in the profile), so locked files are copied as they were at one point in time. If the snapshot cannot be created, the job stops before rclone starts; it never falls back to the live files. The destination must be on a fixed local drive. Turning it on needs a one-time **Enable VSS helper** with Windows administrator confirmation (the app keeps its normal permissions); on a Windows server the administrator sets the helper up for the account that runs the server (see `backend/core/resources/vss/README.md`). Thanks to [@Vaso73](https://github.com/Vaso73) ([#437](https://github.com/Zarestia-Dev/rclone-manager/pull/437)).
- **Remotes Defined by Environment Variables**: A remote that rclone gets from `RCLONE_CONFIG_<NAME>_*` variables now shows in the remote list. It is read-only, because it has no entry in the config file: it cannot be edited, cloned, exported or deleted, and a backup leaves it out.
- **File and Folder Picker for Path Options**: In the Rclone Flags window and the remote editor, you can browse for a key file, cache folder or other path, including each path in a list.
- **Search by Flag**: The search of Preferences and of the Rclone Flags window understands what you would type on the command line: `--transfers`, `--transfers=8`, `RCLONE_TRANSFERS`, and a name without the dashes or with other separators (`readonly`, `read-only`). The best match comes first, the matching words are marked, and when nothing matches the window suggests the closest flag.
- **Notice for rclone's Shared Client ID**: A Google Drive, Google Photos, Google Cloud Storage, OneDrive, Huawei Drive or Zoho remote that has no `client_id` of its own now shows a notice on the remote's page (General tab) and its card. rclone's shared ID is used by all rclone users and the provider limits its rate, so for Google Drive and Google Photos, where rclone is retiring it, the notice is a warning; for the others it only recommends your own. It links to rclone's guide for creating one, **Add client ID** opens the remote editor at that field, and the notice stays away for remotes that sign in without OAuth (a service account, `env_auth`) and for remotes defined by environment variables.
- **Delete Modes**: Delete profiles, Quick Runs and workflow steps now offer four modes. **Delete files** remains the default. **Delete files and empty folders** also removes empty subfolders. In both modes, filters apply only to files. Even an excluded subfolder is removed if it is empty and cleanup is enabled. **Remove empty folders** leaves all files in place. **Purge** deletes the selected folder and everything inside it. These last two modes ignore filters.
- **Docker: Choose the File Browser's Home**: The server README and `docker-compose.yml` show how to open your own files as **Home** with `HOME` set to a folder inside a mounted volume, instead of mounting them at `/home/rclone-manager`, where the container changes the owner of every file on start. The image now keeps Rclone's cache in `/data/cache` (`XDG_CACHE_HOME`), so nothing is written into that folder, and the bisync listings and mount caches survive a container update. On the first start, an existing cache in `/home/rclone-manager/.cache/rclone` is moved there. Thanks to [@repires](https://github.com/repires) ([#431](https://github.com/Zarestia-Dev/rclone-manager/pull/431)).
- **Edit the rclone Config File** — Press `Ctrl + Alt + C` or open the editor from **Backend Management** to edit the active backend's config. For a remote backend, its rclone reads and writes the file on that machine and preserves its permissions. The editor warns about duplicate names and remotes still in use. If the file changes on disk, your edits stay open and you can reload it. The app checks the new config with its own rclone before replacing the file and restores the previous version if the active backend cannot load it. Encrypted files require a password and stay encrypted on save. ([#442](https://github.com/Zarestia-Dev/rclone-manager/issues/442))
- **Copy and Paste Remote Sections** — Right-click a remote in the config editor or long-press it on a touch screen. **Copy as INI** copies the section including unsaved edits. **Copy remote name** copies just the name. **Paste from clipboard** appends one or more remote sections for review and leaves the file untouched if the clipboard contains invalid text.
- **Config File Safeguards** — The file browser asks for confirmation before deleting, renaming or moving the config file or a folder that contains it. The backend's security settings show whether the file is encrypted and whether the stored password opens it. For large config files, adjust **Largest Request (MiB)** in **Preferences › Core** on the server.
- **Sync Before Windows Sign-In**: A saved one-way Sync profile on Windows (x64, local rclone engine) can run at boot, before anyone signs in, through a Windows scheduled task (**Set up boot Sync** in the profile). It is opt-in and uses a separate, encrypted rclone config of its own, so it works while the app's vault is locked; the app prepares the task file and an administrator imports it in Task Scheduler. The profile shows the task's state, the last run and whether the approval is still valid, and the app skips the profile at sign-in while its boot task exists. Read the guide in `backend/core/resources/windows-boot-sync.md` first. Thanks to [@Vaso73](https://github.com/Vaso73) ([#445](https://github.com/Zarestia-Dev/rclone-manager/pull/445)).
- **Server for 32-bit Linux**: The server has packages (ZIP, DEB, RPM and Arch) for x86 (`x86`), ARMv7 (`armv7`) and ARMv6 (`armv6`, Raspberry Pi 1 and Zero), updated by the app like the other builds. The server also downloads the matching 32-bit rclone for them.

### Changed

- **Keyboard Navigation in the File Browser** — **Skip to files** jumps to the active pane. The file list is now a single `Tab` stop. Use the arrow keys to select an item, hold `Shift` to extend the selection, or press `Home` or `End` to jump to the first or last item. Screen readers identify the left and right panes separately. Thanks to [@repires](https://github.com/repires) ([#427](https://github.com/Zarestia-Dev/rclone-manager/pull/427), [#428](https://github.com/Zarestia-Dev/rclone-manager/pull/428)).
- **Fewer Requests When Browsing Remotes** — The file browser requests modification times and file types only when the view or sort order needs them. On storage that requires a separate request per file, **Hide Modified and Type** hides those details. **Properties** calculates file hashes and remote folder sizes on request. **About Remote** also waits for **Calculate size** before scanning the remote.
- **Folder Loading** — You can cancel a folder listing in one pane while the other keeps loading. The web server also compresses command responses, including folder listings, for browsers that support gzip.
- **Large Text Files** — A text file over 8 MiB opens with its first 1 MiB and loads more as you scroll, in both directions, so only a part of the file is in memory at a time. A slider above the text and `Ctrl + Home` or `Ctrl + End` jump to another place in the file. You can edit a file of any size: the viewer loads the whole file when you choose **Edit** and asks first if it is 32 MiB or larger. Saving sends the file in one request, so with the web UI a large file needs a higher **Largest Request (MiB)** under Preferences › Core. UTF-16 files are read in pages too. A saved file keeps its encoding, its byte order mark and, when all its line breaks are `\r\n`, those line breaks. The viewer asks before discarding unsaved changes when you close it or switch files.
- **Rename Multiple** — The preview checks for names already in use, including names kept by other selected items. When renaming a sequence of files, the app frees each name before reusing it and rejects swaps that would overwrite a file.
- **Translations** — Updated interface translations and Brazilian Portuguese help for rclone options and providers. Thanks to the Crowdin contributors ([#436](https://github.com/Zarestia-Dev/rclone-manager/pull/436), [#448](https://github.com/Zarestia-Dev/rclone-manager/pull/448)).
- **Settings Redesigned**: Preferences, the Rclone Flags window, the remote editor and the profile options show each setting as a row in a group: title, a short description and the control, which moves below the text on a narrow window. **Details** opens the full help, the flag and its default; the reset button appears only on a setting that was changed; numbers have `-` and `+` buttons inside the field and only save a value that changed; a list option has an **Add** row; a three-state option is a segmented control. Settings that need an engine restart collect in a bar above the bottom tabs (**Discard** / **Restart**) instead of a card and a floating button. A setting that an environment variable overrides says so and cannot be changed in the window, instead of saving a value that had no effect.
- **Options That Do Nothing Are Left Out**: The backend options page no longer lists options rclone only reads from its global options (set on a profile they had no effect), and the global options page leaves out `bwlimit`, `tpslimit` and `tpslimit_burst`, which rclone reads once at start; use the bandwidth setting instead of `bwlimit`. Options that run a program on the machine (`Exec`) say so in their details.
- **One Dialog to Add a Remote** — **Add New Remote** combines the quick and detailed setup dialogs. Open it from the home screen, the add menu or `Ctrl + N`. The old `Ctrl + R` shortcut is retired. Search by service or protocol, or open **Other connections**. If the service requires sign-in, choose **Use a web browser** to sign in on another device. **Create and continue** takes you to the new remote's profiles. The dialog asks before discarding unsaved changes.
- **Rclone Config File on Android**: The built-in rclone of the Android app can use another config file again (**Backend Management** › edit the Local backend). A file rclone cannot open is refused when you save it, a restored backup keeps this device's choice, and switching files releases the Files app's old mounts.
- **Code Editors Remember Their View Settings**: **Wrap lines**, **Line numbers** and **Font size** in an editor's **View** menu are kept and shared by all editors (the rclone config file, file previews, JSON and template editors), instead of starting again each time one opens. A setting you never changed still follows the screen: wrapping and larger text start on a small or touch screen.

### Removed

- **Updates for 0.3.6 and Older Through Tauri**: Releases no longer carry `latest.json` and the `.app.tar.gz` bundles that the desktop app 0.3.6 and older used to update itself. Those versions now update by hand: download and install the latest release. From 0.3.7 on the app updates itself as before.

### Fixed

- **Existing Delete Profiles** — Profiles saved in 0.3.8 or earlier with **Remove Empty Dirs** enabled (`rmdirs: true`) now use **Delete files and empty folders**. An explicitly saved delete mode takes precedence. Thanks to [@repires](https://github.com/repires) ([#463](https://github.com/Zarestia-Dev/rclone-manager/pull/463)).
- **Installing rclone During Setup** — If GitHub refuses the version lookup, for example after a rate limit, the installer now checks `downloads.rclone.org` and verifies the download as usual. Thanks to [@repires](https://github.com/repires) ([#451](https://github.com/Zarestia-Dev/rclone-manager/pull/451)).
- **File Browser Error Messages** — Failed operations such as renaming files, creating an archive or downloading from a URL now show the translated reason for the failure. Previously, the notification could show `undefined` or a translation key. Thanks to [@repires](https://github.com/repires) ([#453](https://github.com/Zarestia-Dev/rclone-manager/pull/453)).
- **Path Macros on Unix** — When `USER` and `USERNAME` are unset, the `user` and `whoami` macros now use the account running the app. This also works in Docker and system services. Thanks to [@repires](https://github.com/repires) ([#454](https://github.com/Zarestia-Dev/rclone-manager/pull/454)).
- **Reloading the Config in the RC Console** — The console no longer marks `path` as required for `config/usefile`. With `reload: true`, rclone rereads the current file. Thanks to [@repires](https://github.com/repires) ([#461](https://github.com/Zarestia-Dev/rclone-manager/pull/461)).
- **Windows Boot Sync** — If **Clear approval** fails, the panel reports the error and leaves the current approval details in place. Thanks to [@repires](https://github.com/repires) ([#460](https://github.com/Zarestia-Dev/rclone-manager/pull/460)).
- **Power Action Errors** — The power menu and workflow steps now show translated errors. The web menu also drops the extra `Error:` prefix. Thanks to [@repires](https://github.com/repires) ([#464](https://github.com/Zarestia-Dev/rclone-manager/pull/464)).
- **Screen Reader Announcements** — During setup, screen readers identify **I won't use mount** and announce installation progress by stage. Switching files in the viewer announces only the file name and position, so a long preview is no longer read aloud. Thanks to [@repires](https://github.com/repires) ([#418](https://github.com/Zarestia-Dev/rclone-manager/pull/418), [#424](https://github.com/Zarestia-Dev/rclone-manager/pull/424)).
- **File Browser Contrast** — Sidebar headings, the empty bookmarks hint and list column headings are easier to read in light mode. Thanks to [@repires](https://github.com/repires) ([#429](https://github.com/Zarestia-Dev/rclone-manager/pull/429)).
- **Linux Packages No Longer Install rclone**: The DEB and RPM packages (desktop and server) listed rclone as a recommended package, so `apt install` pulled in the distribution's rclone, which can be far older than the version the app needs (Ubuntu 22.04 has 1.53.3) and was then rejected in a loop. The packages, and the Arch and AUR packages, no longer mention rclone: the app downloads its own on first start. ([#466](https://github.com/Zarestia-Dev/rclone-manager/issues/466))
- **Text Showed Through the Line Numbers**: Scrolling a code editor sideways let long lines (a token in the rclone config file) show through the line-number column. The column is now solid. A code editor also shows the keyboard focus ring around the whole editor instead of around the scrolling text.
- **Select Several Files in the Android File Browser**: A long press on a file or folder now starts a selection instead of opening a menu for that one item. While something is selected, a tap adds or removes an item instead of opening it, and a long press on another item selects everything from the last one to it. The top bar shows what is selected with **Select All** and a close button, and the bottom bar offers Copy, Cut, Delete and **More Actions**, the item menu. Copy and Cut end the selection, and so does Back. In a picker that allows several items, taps now accumulate too. The menu for the empty space of a folder, with Paste and New Folder, is in the path options button at the top. ([#440](https://github.com/Zarestia-Dev/rclone-manager/issues/440))
- **Edit or Clone Could Save an Old OAuth Token**: Rclone rewrites a remote's token when it refreshes it, and the app's copy did not hear of it, so editing or cloning a remote (Drive, OneDrive, Dropbox and others) could save the token rclone had already replaced. The remote is read from rclone again before an edit or a clone.
- **Unmounted Remote Came Back in the Files App (Android)**: A remote you had unmounted was mounted again after a few seconds when the Files app, which still held its old entry, asked for its content. The documents provider now answers only for remotes that are mounted.
- **Several Remotes Opened at Once Lost Mounts (Android)**: When the Files app opened several remotes at the same time, some of them could be missing from the mount list. The app now tracks each mount separately and updates its status when the Files app restores it after a restart. Thanks to [@smad2005](https://github.com/smad2005) ([#444](https://github.com/Zarestia-Dev/rclone-manager/pull/444)).
- **Mount Started Through the Files App Could Not Be Stopped (Android)**: A mount that no profile had started (one that came back through the Files app) had an **Unmount** button that did nothing. It now unmounts that remote.
- **Config Password Visible to Scripts and Other Users**: The rclone config password was inherited by every program the app started, so a workflow script step or an alert script could print it (`echo $RCLONE_CONFIG_PASS`). Only rclone gets it now. Setting or removing the config encryption also no longer puts the password on rclone's command line, where every user of the machine could read it. ([#446](https://github.com/Zarestia-Dev/rclone-manager/issues/446))
- **Link in an Option's Help Linked Twice**: The address of a Markdown link in an option's help was turned into a second link inside the first. It is now one link.
- **Server Tray Missing After Sign-In (Linux)**: A server started at sign-in before the panel that shows tray icons (Fedora, GNOME with the AppIndicator extension, Plasma) never showed its icon until restarted. It now tries again every 5 seconds for 2 minutes.
- **Server Tray Gone After an Update (GNOME)**: After updating itself, the server's tray icon could disappear until the next start, because GNOME's AppIndicator extension mixed it up with the icon of the version before. The server now removes its icon and waits a second before it restarts. This applies to updates from this version on.
- **Server Tray Still Listed When Turned Off (Plasma)**: Turning the tray off moved the server's icon to Plasma's hidden icons instead of removing it.
- **Outdated Tray Menu After Turning the Tray Back On**: A tray that was turned off and on again showed the mounts and jobs of the moment it was turned off until something changed.
- **Tray Job Count**: A remote's "active / total" count in the tray now counts its running profiles, so a Quick Run on the remote no longer shows more running jobs than profiles.
- **Stop All in the Tray Without Remotes**: **Unmount All**, **Stop All Jobs** and **Stop All Serves** were missing when no remote was shown in the tray. They are now always there and dimmed when there is nothing to stop.
- **Sliding Menus Shifted Sideways (Linux)**: In the desktop app on Linux, opening a page of the app menu or a file browser menu (**Advanced Settings**, **Open**) or going back could leave the page shifted sideways, with its labels cut off and the rest of the menu empty.
- **MQTT Alerts Over TLS**: An MQTT alert with TLS turned on failed in the server, where rustls had no crypto provider to use. It now brings its own.
- **Remote Window Refreshed Too Early**: The app refreshed a remote's caches after every step of its setup, before rclone had the credentials, so a remote waiting for a sign-in was probed too soon. It now refreshes after the last step, and cancelling a sign-in reaches the backend the remote was created on, also after you switch backends.
- **Update Package Kept in Memory and in the Cache**: A downloaded update was held in memory until you restarted, and the update cache kept older versions' files forever. The package is read back from the verified cache when you apply the update, and the cache keeps only versions this build would still install.

## [0.3.8] - 2026-12-07

### Added

- **`--version`**: `rclone-manager --version` (or `-V`) and `rclone-manager-server --version` print the version with the system (OS, kernel, architecture), the build (Rust version, target, Cargo features) and, for the desktop app, the web view version, in the shape of `rclone --version`, for bug reports.
- **`--print-paths`**: `rclone-manager --print-paths` and `rclone-manager-server --print-paths` print the data, cache and logs folders in use (after `--data-dir`, the environment and the portable layout) and exit, without creating them and also while the app is running.
- **Any Setting From the Environment**: A variable named `RCLONE_MANAGER_<CATEGORY>_<KEY>` (for example `RCLONE_MANAGER_DEVELOPER_LOG_LEVEL=debug` or `RCLONE_MANAGER_CORE_RCLONE_BINARY=/usr/bin/rclone`) overrides that setting for the run without changing the settings file. A value the setting does not accept is ignored and logged.
- **Notification When Rclone Stops Responding**: If the running rclone engine stops answering, a notification says so once, with the error, while the app starts it again. A crash of the app itself is written to the log with its backtrace.
- **Arch Linux Package for the Desktop App**: Each release has an Arch Linux package (`rclone-manager-<version>-linux-<x64|arm64>.pkg.tar.zst`) next to the DEB and RPM, with the same files as the DEB. The app updates it with `pacman -U`, and the AUR package `rclone-manager` now repackages the same file, so an AUR installation updates in the app too.
- **Sign In From Another Device**: When a remote needs you to sign in (Google Drive, Dropbox, OneDrive and others), a card over the remote window now shows the provider's own sign-in page, which opens in any browser, with **Open Link** and **Copy Link**. If that browser is not on the machine rclone runs on (the server, Docker or a phone), the provider then sends it to an address that cannot load: paste that address under **Signing in on another device?** and the app hands it to rclone. This also works with a remote rclone on another machine, and in Docker it needs neither host networking nor a published port 53682. The panel starts open in the server and closed in the desktop app: with a remote rclone, the desktop app listens for the provider's redirect itself, hands it to rclone and shows the sign-in result page, so nothing needs to be pasted. When the sign-in ends while the app is in the background, the app comes back to the front. An address from an earlier sign-in attempt is refused, so it cannot end the one rclone is waiting for.
- **Start Early at Sign-In (Windows)**: **Start early at sign-in** (Preferences › General, available while Start on Startup is on) uses Windows Task Scheduler to open the app in the system tray as soon as you sign in, before the desktop has finished loading. Windows only. Turning the setting off, or uninstalling (setup and MSI), removes the task. Thanks to [@Vaso73](https://github.com/Vaso73) ([#408](https://github.com/Zarestia-Dev/rclone-manager/pull/408)).
- **Template Manager Shortcut**: The Template Manager opens from the application menu and with `Ctrl + Alt + M`.
- **Hints on Keyboard Focus**: The hint of an icon button (title bar, home) now also shows when you reach the button with the keyboard, not only under the mouse. Thanks to [@repires](https://github.com/repires) ([#402](https://github.com/Zarestia-Dev/rclone-manager/pull/402)).

### Changed

- **Fewer Pop-Up Messages**: The message at the bottom of the window no longer repeats what the screen already shows (a mount or serve that changes its card, a setting that switches, a file operation that "started"). It stays for what you cannot see from where you are, such as copying to the clipboard, a backup, a reset or a password change. A copy, move, delete, sync or similar job you started now tells you when it has finished, wherever you are in the app. Success and info messages close by themselves without an OK button, the same message is not shown twice, and a short message no longer replaces an error before you could read it.
- **Fewer, More Useful Notifications**: System notifications no longer show for every event. What changes for you:
  - **Two default rules**: **Problems and Updates** (failures, engine errors and a new version) and **Finished Work** (a job, mount or serve you started from the dashboard, the file browser or a Quick Run that has finished). They replace the old **Default Rule**, which took every event; a default rule you changed stays as it was.
  - **While you use the app**, only failures and other important events show a system notification; the rest go to the alert history only. The server has no window to use, so this does not apply there.
  - **Stage Filter**: A rule can take only the events of some stages (Started, Succeeded, Failed, Stopped, Notice) in **Alerts & Notifications › Rules**, and the rules list shows each rule's filters, origins included.
  - **Enable Notifications** (Preferences › General) now switches system notifications on and off for every rule, the workflow notification step included, instead of only the default rule as it was when the app first started.
  - **"New Version Available"** is shown once per version while the app runs, instead of again at every background check.
  - **A workflow is announced once**: A workflow you start by hand counts as started from the dashboard, so its result reaches **Finished Work**. The jobs, mounts and serves it starts are left to the workflow's own notification, and a failed workflow names the step that failed and rclone's error.
  - **Severity follows the result**: A failure is High, a stop a Warning, everything else Info; a failed update is now High and **All Jobs Stopped** a Warning. Unmount and serve-stop notifications name the profile.
- **One Start-at-Login Code for the App and the Server**: Both write the entry with the same code now. The app writes it again at every start, as the server did, so an entry that names an old path or is gone runs this version again; a Flatpak keeps asking the Background portal, and a development build leaves the entry alone at start. The server on macOS has the setting too (untested there).
- **One Updater for Every Installation**: The desktop app now installs its own updates on every system, from the same signed catalog as the portable, server and AppImage builds; Tauri's updater is gone. Versions up to 0.3.7 still update once through Tauri. What changes for you:
  - **Linux (DEB, RPM, Arch)**: The package is installed as root. The system asks for the password (`pkexec`, or `sudo` with a zenity or kdialog dialog where no polkit agent runs) and the app never sees it. The RPM now goes back from a beta to the latest stable release when you switch channels, like the DEB. Where neither can ask, the app shows the command to install the downloaded package.
  - **Windows (setup and MSI)**: The installer runs once the app has exited, then the app starts again with the arguments it had. The setup keeps your shortcuts and the start-at-login entry.
  - **macOS**: The whole app is replaced. If your user cannot write to its folder (for example `/Applications` for a user who is not an administrator), macOS asks for an administrator password in its own dialog; the app never sees it, and the old app is put back if the copy fails.
  - **Dismissing the password dialog** (Linux and macOS) now says that the update was not installed because administrator permission was not given, instead of showing an empty error.
- **Update Channel Explained**: The App Update Channel setting and the channel list in the About window now say what each channel offers: Stable only stable releases, Beta the newest release, whether it is stable or a beta. A stable release newer than every beta therefore reaches the Beta channel too. For Rclone, Beta stays the latest beta build from beta.rclone.org, and the list says so.
- **Server Releases Are Tagged `server-v`**: Server releases on GitHub are now tagged `server-v<version>` instead of `headless-v<version>`. The server finds them by itself from 0.3.7 on, and the AUR `rclone-manager-server` package follows them. Scripts that download a server release by its tag need the new name. Installations of the RClone Manager Headless app (0.3.6 and older) still move to the server through the `headless-v0.3.7` release.
- **Clearer Download Names**: Every file of a release is now named `rclone-manager-<version>-<system>-<processor>`, with `portable` or `server` after `rclone-manager` for those builds, for example `rclone-manager-0.3.8-windows-x64-setup.exe`, `rclone-manager-0.3.8-linux-arm64.deb` or `rclone-manager-server-0.3.8-linux-x64.zip`. The processor is always `x64` or `arm64` (Android also `armv7` and `x86`). The updater finds its file through the release's catalog, so updating from 0.3.7 works as before.
- **Docker Image: Rclone Comes With the Image**: The image holds the latest rclone release, checked against its published checksums when the image is built, instead of downloading it, without a checksum, every time a container starts with an empty `/data`. It works without internet access from the first start, and updating rclone in the app still works: the update goes to `/data`. The image also builds the frontend and the server in separate stages, runs from a smaller runtime (without `gosu`, `openssl` and `unzip`) and a stripped binary, and builds with the stable Rust release, as CI does, instead of nightly.
- **Docker Image: Faster and Safer Restarts**: A restart only changes the owner of `/data`, `/config` and the home folder when it differs from `PUID` and `PGID`, instead of walking every file. `docker-compose.yml` runs with an init process and waits 30 seconds on `docker stop`, so the server can unmount its remotes. Add `--init --stop-timeout 30` to `docker run` too.
- **Docker Image: Credentials From Files**: `RCLONE_MANAGER_USER_FILE` and `RCLONE_MANAGER_PASS_FILE` read the Basic authentication login from a file, such as a Docker secret, so `docker inspect` does not show it.
- **Template Manager Redesigned**: A template opens in its own editor with the options grouped as in the remote editor (Operations, Shared options, Remote), a list of what is configured, **Edit a copy**, and a question before unsaved changes are discarded. The built-in templates a new remote starts with (**Recommended settings**, **Object storage**, **WebDAV**, **Nextcloud / ownCloud**) are listed with their descriptions, apart from **Your templates**, and a template carries the remote type it was made for.
- **CLI Import Shows What It Understood**: Pasting an `rclone` command shows the operation, the source and destination (a connection string such as `:s3,provider=AWS:bucket` is split into its remote and parameters), the flags it recognised (each can be left out) and the ones it did not. You choose whether the command makes a new profile, replaces one or adds to one (patch), and whether its paths are imported. A flag given twice is one option, as in rclone: a list option (`--include` and the like) collects both values, any other keeps the last one. An enum is accepted in any case (`--log-level info`).
- **Settings That Need Another Setting Are Disabled**: In Preferences a setting is dimmed while the switch it depends on is off: **Start early at sign-in** (Start on Startup), the tray icon theme and the number of tray items (tray icon).
- **Windows Tray Icon Opens With One Click**: A left click on the tray icon on Windows opens the main window, as other Windows apps do; the right button opens the menu. Double click stays on Linux and macOS. Thanks to [@Vaso73](https://github.com/Vaso73) ([#408](https://github.com/Zarestia-Dev/rclone-manager/pull/408)).
- **The Tray Starts Before the Engine**: The tray icon and menu appear first and fill in while rclone and the caches load, so an app started in the tray (at sign-in, for example) does not look absent for the seconds the start takes. A Send To transfer no longer starts automations, auto-starts or update checks.
- **Startup Notifications**: Mounts, serves and jobs set to start with the app now wait for the rclone engine for as long as it takes (no network for a remote rclone yet, a slow disk). After 10 seconds a notification, **Waiting for the rclone engine**, says so once; if the start itself fails, **Startup failed** shows the error and says to restart the app. This replaces **Startup mounts skipped**.

### Fixed

- **Workflow Filter of Alert Rules Never Matched**: A rule limited to some workflows saved their names while the events carried their IDs, so it never fired. Rules now save the workflow IDs; edit such a rule once and choose its workflows again.
- **MQTT Alerts Lost After a Quiet Moment**: The connection to the broker was kept open and died after its keep-alive time, so an alert sent after a pause never arrived (QoS 0 and 1). Each alert now opens its own connection.
- **No Alert Rules After Unlocking the Vault**: After the encrypted configuration was unlocked at startup, the Alerts & Notifications window showed no rules or actions until the interface was reloaded. It loads them as soon as they are ready.
- **Docker Compose Health Check With TLS or Another Port**: `docker-compose.yml` checked `http://localhost:8080` whatever the setup, so a container with TLS or another `RCLONE_MANAGER_PORT` always showed as unhealthy. The check built into the image, which knows both, is used now.
- **Start on Startup Tells You When It Fails**: If the app cannot add or remove its start-at-login entry (a locked registry key, a read-only folder), the setting stays as it was and a message says why, instead of showing the setting as on while nothing starts. The setting window puts the switch back.
- **Start at Login with a Space in the Path**: The start-at-login entry is now written with the path in quotes, so the app or the server in a folder with a space in its name (a ZIP unpacked to `My Apps`) starts at login.
- **Folder Watcher Stopped After Its Folder Was Deleted (Windows)**: When a watched folder was deleted and created again, for example by removing and re-adding a folder or by a tool that rebuilds it, the watcher stayed running but no longer saw any change in it, because Windows tells only the parent folder about the deletion. The watcher now also watches the parent of each watched folder (not its subfolders) and picks the folder up again when it returns, as it already did on Linux and macOS.
- **Mounts at Startup Were Skipped When Rclone Was Slow**: A mount set to start with the app tried once while the engine was still starting and failed. It now waits for the engine like the other auto-starts (see Startup Notifications). Thanks to [@Vaso73](https://github.com/Vaso73) ([#405](https://github.com/Zarestia-Dev/rclone-manager/pull/405)).
- **Blank Window After the WebView2 Process Exited (Windows)**: When WebView2's browser process exits (for example when the GPU is lost on resume from hibernation), the transparent frameless window turned invisible while the app kept running. The window is now built again, or the next time it is opened from the tray if it was hidden. Thanks to [@repires](https://github.com/repires) ([#401](https://github.com/Zarestia-Dev/rclone-manager/pull/401)).
- **Escape Closed a Dialog Over a Control That Used It**: Escape pressed in a control inside a dialog that already used the key for itself also closed the dialog. The dialog now stays open. Thanks to [@repires](https://github.com/repires) ([#403](https://github.com/Zarestia-Dev/rclone-manager/pull/403)).
- **Preferences Controls Without a Name for Screen Readers**: The switches and fields of Preferences are named by their setting's own translated label. Thanks to [@repires](https://github.com/repires) ([#403](https://github.com/Zarestia-Dev/rclone-manager/pull/403)).
- **Main Window Could Not Be Reopened After a Blocking Operation**: If a request to open the main window panicked or was left half done, no later request could open it again. Each request is now released when it ends.
- **Bisync Says How to Recover After an Abort**: rclone answers every critical bisync error with only "bisync aborted" and then stops every later run the same way until one runs with a resync. The notification now says to run a resync once, and to turn on Resilient and Recover to let later runs recover by themselves. Thanks to [@repires](https://github.com/repires) ([#412](https://github.com/Zarestia-Dev/rclone-manager/pull/412)).
- **Sidebar Cards Reachable by Keyboard**: The remote, Quick Run and workflow cards of the sidebar and the cards of the Backends window could not be selected with the keyboard. They are now buttons named after the item, and the selected one is announced as current. Status dots and Flow badges (schedule, watcher, auto-start, running) are named for screen readers, and selected controls (alert action kinds, installation locations, template strategies, schedule presets, the open workflow, the file browser's current place and path segment) tell screen readers they are selected. Thanks to [@repires](https://github.com/repires) ([#411](https://github.com/Zarestia-Dev/rclone-manager/pull/411)).
- **Selected Controls in Forced Colors**: In forced colors (Windows High Contrast) the selected view tab, Flow's filter pills and mode switch, the Preferences tabs and the file browser's current place looked like the others. They now use the system highlight colors. Thanks to [@repires](https://github.com/repires) ([#410](https://github.com/Zarestia-Dev/rclone-manager/pull/410)).
- **Menus Cut Off at Large Scales**: The app menu and the file browser menus had a fixed height, so in a window shorter than about 450 px (the default window at 150% interface scale) items such as Keyboard Shortcuts and About were off screen. Each menu page now scrolls. Long view tab names in other languages hyphenate instead of breaking mid-word. Thanks to [@repires](https://github.com/repires) ([#415](https://github.com/Zarestia-Dev/rclone-manager/pull/415)).
- **Backend Status Without Color**: The backend connection was shown only by a green or red dot. A disconnected backend is now a hollow ring, and screen readers read "Connected" or "Engine offline". Thanks to [@repires](https://github.com/repires) ([#415](https://github.com/Zarestia-Dev/rclone-manager/pull/415)).
- **Keyboard Focus in Sliding Menus**: In the app menu and the file browser menus the arrow keys moved onto the items of the page that was off screen, and opening a page from the keyboard left focus on the hidden button. Only the visible page takes focus now, it moves to the first item of the new page (and back to the opener on return), and Right and Left arrows switch pages. Thanks to [@repires](https://github.com/repires) ([#416](https://github.com/Zarestia-Dev/rclone-manager/pull/416)).
- **Onboarding Announces Its Steps**: Moving between onboarding steps now announces "Step N of M" and the title to screen readers, and focus stays on a button when the Back button goes away or while rclone installs. Thanks to [@repires](https://github.com/repires) ([#417](https://github.com/Zarestia-Dev/rclone-manager/pull/417)).
- **Repair Sheet Names for Screen Readers**: The repair sheet is announced with its title and message, its mount switch has a label, and its button is read with the text it shows (Install Plugin, Change Port) instead of "Start repair". Thanks to [@repires](https://github.com/repires) ([#419](https://github.com/Zarestia-Dev/rclone-manager/pull/419)).
- **Keyboard Shortcuts Table and Path Bar**: The Keyboard Shortcuts table has Shortcut and Action column headers for screen readers (hidden visually). The path bar of the file browser is no longer an empty Tab stop; `Ctrl + L` still edits the path. Thanks to [@repires](https://github.com/repires) ([#414](https://github.com/Zarestia-Dev/rclone-manager/pull/414)).
- **Scrollbars Hidden on Narrow Windows**: Scrollbars were hidden in every window up to 768 px wide, which at 125% interface scale includes the default window, so mouse users had none. They are hidden on touch screens only. Thanks to [@repires](https://github.com/repires) ([#421](https://github.com/Zarestia-Dev/rclone-manager/pull/421)).

## [0.3.7] - 2026-11-27

### Warning

- **RClone Manager Headless Is Now RClone Manager Server**: The headless app is replaced by the server, the same program as the server ZIP and Docker image. It no longer needs GTK, WebKit or a virtual display, and it shows a system tray on Linux and Windows whenever a desktop session is there to show it. Your settings, remotes and data stay where they are. Most installations move by themselves with the in-app update; the server then moves your start-at-login and file manager (Send To) entries to its new name the first time it starts. What to expect:
  - **DEB and RPM**: The update installs the `rclone-manager-server` package and removes `r-clone-manager-headless`. The old `rclone-manager-headless` command still starts the server.
  - **Windows setup**: The update removes the old installation, keeping its settings, installs RClone Manager Server and starts it.
  - **Windows MSI**: The update replaces the old MSI. Start **RClone Manager Server** once from the Start menu; until then, starting at login does not work.
  - **Arch Linux**: `rclone-manager-headless` is replaced by `rclone-manager-server`. Install the new Arch package from the release (`sudo pacman -U RClone.Manager.Server-*.pkg.tar.zst`) or run `yay -S rclone-manager-server` once, and let pacman remove the old package. The AUR `rclone-manager-server` package now also installs the menu entry.
  - **Server ZIP and Docker**: They update as before.
- **The Server Listens Only on This Computer by Default**: Started without `--host` (or `RCLONE_MANAGER_HOST`), the server now accepts connections from this computer only (`127.0.0.1`) instead of the whole network (`0.0.0.0`), so the Start menu entry and starting at login no longer open it to the network without a password. The Docker image and the systemd service still listen on every address. If you reach a server ZIP from another device, start it with `--host 0.0.0.0` and set `--user` and `--pass`.

### Added

- **Arch Linux Package for the Server**: Each server release has an Arch Linux package (`.pkg.tar.zst`) next to the DEB and RPM, with the menu entry, the systemd service and its user. The server updates it in the app, asking for the administrator password like the DEB and RPM, and it also updates an installation from the AUR `rclone-manager-server` package, which now repackages the same file.
- **Slovak Translation**: The interface is available in Slovak (`sk-SK`). Thanks to [@Vaso73](https://github.com/Vaso73) ([#345](https://github.com/Zarestia-Dev/rclone-manager/pull/345)).
- **"What do you want to do?" Wizard**: A step-by-step guide sets up a mount, a backup, a two-way copy, a download, a copy or move between clouds, a share (WebDAV, HTTP or DLNA) or a check from everyday questions, with a preview, an undo and a list of what is already set up. It opens from the add menu in the title bar (main UI and Flow) and, if you want, after adding a new cloud. Folder checks now say which profile or Quick Run already uses a folder, and a Quick Run's mount point or BiSync folder counts as taken.
- **Mounted Remotes Panel**: The dashboard and Quick Run overviews have a **Mounted Remotes** panel with open, copy-path and unmount actions. A mount or serve opens the Quick Run or workflow that started it, and a mount on a non-local backend opens in the app's file browser, since the path does not exist on this computer. Mount cards show when and how a remote was mounted, serve cards open their address in the browser, the jobs panel shows the elapsed time, and Quick Run cards can be used with the keyboard. The origin filters of the dashboard and Quick Run overviews list only the origins that have something to show, and the count on an action button has a soft shadow so it stays readable on a button of its own colour.
- **System Accent Color (Desktop)**: The app takes the accent colour of your system as its main colour and follows it when it changes: the desktop's accent colour on Linux (GNOME 47 and later, KDE Plasma 6), the Windows accent colour, and the macOS accent colour. Text in that colour keeps its hue but is lightened or darkened until it is easy to read on light and dark backgrounds, and text on a filled accent button is white unless the colour is too light for it. **Preferences › General › System Accent Color** turns it off; a system without an accent colour keeps the green. Thanks to [@repires](https://github.com/repires) ([#363](https://github.com/Zarestia-Dev/rclone-manager/pull/363), part of [#37](https://github.com/Zarestia-Dev/rclone-manager/issues/37)).
- **Interface Scale (Desktop)**: **Preferences › General › Interface Scale** sets the size of the interface from 50 to 200 %, applied at once, for example with fractional display scaling on KDE. Settings written before this change keep 100 %. Thanks to [@repires](https://github.com/repires) ([#362](https://github.com/Zarestia-Dev/rclone-manager/pull/362), part of [#37](https://github.com/Zarestia-Dev/rclone-manager/issues/37)).
- **Windows Mount Targets (Windows)**: The mount editor lets you pick a drive letter, take a free letter automatically or mount into a folder, with an optional name next to the drive type. An automatic letter is previewed before saving, skips letters that profiles with a fixed letter reserve (also while they wait for a delayed start), and is shown as `Automatic · X:` while mounted; several automatic mounts started at once get different letters. Choosing a parent folder suggests a subfolder you can edit, a pasted path loses its surrounding quotes, Mount and BiSync refuse to save a path that points to a file, and profiles saved with `X:/` mount without being saved again. A drive that rclone has mounted also shows in the file browser and the path pickers, even when Windows does not list it yet. The letters are those of the computer rclone runs on, so the picker also works in the server's web UI, from any device, and when the app is connected to rclone on another Windows computer; a drive Windows reports as not ready (an empty card reader, a disconnected network drive) is shown as free, and mounting on its letter fails with rclone's error. Thanks to [@Vaso73](https://github.com/Vaso73) ([#361](https://github.com/Zarestia-Dev/rclone-manager/pull/361), [#349](https://github.com/Zarestia-Dev/rclone-manager/issues/349)).
- **Name Conflicts in the File Browser**: When a copy, move, paste, drag or upload brings an item whose name the destination already holds, the file browser asks first: replace it, skip it or keep both as `name (2).ext`. A folder is merged into the one there, and you choose what happens to the files of the same name inside: keep the newer one (the default, rclone's `--update`), keep the one there, or replace it. Several conflicts are listed with one answer each and one for all. Names are compared the way the destination does, so on Dropbox, OneDrive and the local disk of Windows or macOS `Report.pdf` and `report.pdf` count as the same name. A copy into the folder it comes from keeps both without asking, which before did nothing.
- **Downloads Are Jobs**: Saving a file from a remote to this device, and opening or sharing one in another app, now runs as a job: it shows its progress with the other jobs, can be stopped, and on Android keeps the phone awake and shows in the notification. Opening a file adds nothing to the job history unless it fails. An upload to rclone on another computer now shows how far each file is while it is sent, instead of jumping when a file is done.
- **Transfer Progress in the Notification (Android)**: While jobs run, the background notification shows how much of how much is transferred, the speed and the time left with a progress bar, and the status bar chip shows the percentage. Uploads from the phone to rclone on another computer now count as running jobs too, so the phone stays awake for them and Android no longer stops them when the app is in the background. The notification is updated at most every two seconds and not at all while the screen is off.

### Changed

- **Smaller Job Lists**: The job lists no longer carry the file list of every finished job (up to 100 files, and every result of a check, for each of up to 1000 jobs); the job detail, the job monitor and the wizard preview fetch it for the job they show. The lists the app and the web UI load stay small however many jobs are kept.
- **Accessibility**: Icon buttons have names, menus and theme choices use the right ARIA roles, every page has a main landmark and a heading, and the UI behind the full-window main UI, Flow, file browser and file picker can no longer be reached with Tab or by screen readers, with focus moving into the overlay and back when it closes. Pills use text colours derived the way libadwaita does, so coloured text meets contrast requirements in both themes; filled green, orange and yellow buttons now have dark text, and dim text is stronger when the system asks for more contrast. Every dialog is named after its title, controls are named by their visible text, every control shows one keyboard focus ring, focus stays on the current onboarding step, and the **General**, **Core** and **Developer** tabs of Preferences can be reached with the arrow keys, Home and End. The CLI import and obscure panels of the remote editor no longer take Tab stops while they are collapsed. Thanks to [@repires](https://github.com/repires) ([#355](https://github.com/Zarestia-Dev/rclone-manager/pull/355), [#356](https://github.com/Zarestia-Dev/rclone-manager/pull/356), [#366](https://github.com/Zarestia-Dev/rclone-manager/pull/366), [#371](https://github.com/Zarestia-Dev/rclone-manager/pull/371), [#373](https://github.com/Zarestia-Dev/rclone-manager/pull/373), [#374](https://github.com/Zarestia-Dev/rclone-manager/pull/374), [#375](https://github.com/Zarestia-Dev/rclone-manager/pull/375), [#376](https://github.com/Zarestia-Dev/rclone-manager/pull/376), [#377](https://github.com/Zarestia-Dev/rclone-manager/pull/377), [#378](https://github.com/Zarestia-Dev/rclone-manager/pull/378), [#382](https://github.com/Zarestia-Dev/rclone-manager/pull/382), part of [#354](https://github.com/Zarestia-Dev/rclone-manager/issues/354)).
- **Faster Web UI Start**: The web UI downloads the main view while the app starts instead of afterwards, which makes it about 20 % faster to show the remotes over a slow network, and it makes five fewer calls on startup. Thanks to [@repires](https://github.com/repires) ([#370](https://github.com/Zarestia-Dev/rclone-manager/pull/370), closes [#368](https://github.com/Zarestia-Dev/rclone-manager/issues/368)).
- **Server on Windows Opens No Console Window**: The Windows server, including the ZIP, now runs without a console window, also when started at login. Quit it from its tray icon; its output is in the log files.
- **AppImage Updates (Linux)**: The app now updates an AppImage itself instead of through Tauri, from the same signed catalog as the portable and server builds. An AppImage is only replaced if your user owns it and can write to its folder, as before; no password is asked. Versions before this one still update once through Tauri. A build that was not bundled as an AppImage no longer trusts an `APPIMAGE` variable it inherited from another app.
- **Dates and Numbers Follow the Language**: Dates, times and numbers are formatted for the interface language everywhere.
- **Simpler Self-Updates (Portable, Server ZIP, AppImage)**: An update now replaces the file in place, as `rclone selfupdate` does, and the app restarts the usual way. No update process stays in the background any more, and an update is no longer undone when the new version does not start within 90 seconds: if a release does not start, install the previous one by hand. On Windows the replaced file is kept as `<name>.old.exe` until the next start. Updates from earlier versions are kept as before.
- **Update Announcements for Docker, Flatpak and AUR**: These installs announce the newest release of their update channel and show how to update, like other apps do; the image, Flathub or AUR package may follow a little later.
- **Leaving the Beta Channel (DEB, RPM, Arch, MSI)**: Switching to the stable channel moves a beta build installed from a package to the latest stable release at once, as it already did for the portable, server ZIP, AppImage and Windows and macOS builds, instead of waiting for the next stable version. The server's DEB, RPM (`rpm -U --oldpackage`), Arch package, Windows setup and MSI (built to allow it) and the desktop DEB do it; the desktop RPM, which Tauri installs, and Android still only move to newer versions. An MSI decides for itself: a beta MSI from before this release still refuses to be replaced by an older stable one.
- **Development**: Component unit tests check accessibility with axe-core, CI runs Clippy on test code, and a release fails if the AppImage forces X11 or bundles `libwayland-client`, which caused a blank window on arm64 ([#227](https://github.com/Zarestia-Dev/rclone-manager/issues/227)). Thanks to [@repires](https://github.com/repires) ([#351](https://github.com/Zarestia-Dev/rclone-manager/pull/351), [#357](https://github.com/Zarestia-Dev/rclone-manager/pull/357), [#365](https://github.com/Zarestia-Dev/rclone-manager/pull/365)).

- **Plural Forms in Translations**: Texts that count things now have one form per plural form of the language, so "1 job" and "3 jobs" read correctly and Slovak, Russian and Ukrainian get their own forms ("1 úloha", "3 úlohy", "5 úloh"). This replaces the English `{{s}}` suffix and `(s)` endings, which produced "5s" in Russian and Ukrainian and a stray `{{s}}` in Traditional Chinese. `npm run audit:i18n` reports a language that lacks a form it needs.

### Fixed

- **Several Sources Synced Into One Folder Deleted Each Other's Files**: A sync makes the destination an exact copy of its source and deletes whatever the source does not have. A profile that synced several sources into the same destination ran one sync per source, so each sync took the other sources' files for leftovers and deleted them.
  - **Example**: `A` holds `a1` and `a2`, `B` holds `b1` and `b2`, and both are synced to `Backup`. The first run, into an empty `Backup`, looked right (`a1 a2 b1 b2`), because neither sync had seen the other's files yet. The second run left `Backup` empty: the sync of `A` deleted `b1` and `b2`, and the sync of `B` deleted `a1` and `a2`. The run after that copied everything again.
  - **Now**: The sources are shown to rclone as one read-only folder (a `union` remote) and synced in one go, so it sees `a1 a2 b1 b2` and deletes none of them, however often it runs. A file that is in more than one source is taken from the first one listed. A destination inside one of the sources is refused.
  - **Not affected**: Sources that each go into a folder of their own (`Backup/A`, `Backup/B`) run as before.
  - Copies and moves of several sources into one destination now run one after another, so a file that is in more than one source ends up as the first source's copy, instead of whichever finished last.
  - **Note: the price of a correct result**: Such a sync is slower than before, because the files are no longer copied inside the cloud (server-side), even when the sources and the destination are on the same remote; they pass through this computer instead. rclone copies inside the cloud only between folders of the same remote, and the merged folder counts as a remote of its own. A folder watcher set to sync only changed folders now syncs all the sources whenever one of them changes, because a changed folder has to be compared with the same folder in every source. Before, these syncs were faster only because they deleted files.
- **Drives Left Mounted After Quitting (Windows)**: Quitting the app could stop the rclone engine before its drives were unmounted, so they stayed in File Explorer and their letters could not be used again. The app now waits until rclone no longer lists any mount, unmounts the rest again, and gives up after 30 seconds. Shutdown as a whole has one time limit, only the Local backend is cleaned up on exit, and the app stops only an engine it started itself, never another program that holds the local port. Thanks to [@Vaso73](https://github.com/Vaso73) ([#348](https://github.com/Zarestia-Dev/rclone-manager/pull/348), closes [#347](https://github.com/Zarestia-Dev/rclone-manager/issues/347)).
- **Undo After a Merge Deleted the Folder's Old Files**: Copying a folder into one of the same name and pressing Undo removed the whole destination folder, including the files that were there before; undoing such a move moved them away too. A copy or move that replaces or merges anything now has no Undo, and the conflict question says so.
- **Folder Copied Into Itself Without End**: Pasting or dropping a folder into itself, or into a folder inside it, made rclone copy it again and again, each pass into the folder the last one made. The file browser and the backend now refuse it and say why. A failed copy or move also shows rclone's reason instead of only the number of items.
- **Jobs of a Deleted Remote Stayed in the List**: Deleting a remote left the file browser's jobs on it in the job lists, and the delete dialog did not count those still running.
- **Wrong Total in "x of y Failed"**: The file browser's operations list counted only the files that arrived as the total, so 1 failed file of 3 read "1 of 2 failed". A file that failed and then arrived on a retry no longer counts as failed.
- **Quick Run Monitor Showed Another Job's Number**: On the dashboard, the job monitor of a Quick Run took its job number from the selected remote's profile instead of the Quick Run's own job.
- **Notifications Named Jobs by Their Internal Type**: Job notifications said `sync` or `archiveextract` in every language; they now name the operation in the app's language.
- **Mount Button Label**: In a remote's overview the button still said **Mount** while the remote was mounted, although it unmounts it. It now says **Unmount**. Thanks to [@Vaso73](https://github.com/Vaso73) ([#346](https://github.com/Zarestia-Dev/rclone-manager/pull/346)).
- **Window Opened on the Wrong View**: Opening another view (main UI, Flow or the file browser) replaced the default startup view, so the window could open on the wrong one until it was reloaded. The default view now stays underneath and the others open above it.
- **Mount Plugin Banner and App Exit During WinFsp Install (Windows)**: With "Don't check for the mount plugin" turned on, the mount page offered to install WinFsp even when it was already installed, because the check was skipped and the plugin was treated as missing. The state is now always read, and the banner shows only when the plugin is really missing. Installing it then closed the app and its rclone engine: Windows Restart Manager shut down every process holding WinFsp files while the installer ran. The installer now runs with `MSIRESTARTMANAGERCONTROL=Disable` and `REBOOT=ReallySuppress`.
- **System Bus Connection Leak While Preventing Sleep (Linux)**: Every time the app started preventing sleep (when a job, mount or serve began) it opened a new system D-Bus connection and a shutdown listener that were never closed, and a rapid stop and start could leave the sleep inhibitor held. The app now keeps one connection per bus and one listener while the inhibitor is held. Reading the metered-network state no longer starts a thread and a connection each time.
- **Window Controls and Theme on the Lock Screen (Linux)**: While the vault was locked, the lock screen could not read the desktop's button layout or follow changes to it and to the system theme. Those display settings, which carry no vault data, now reach it.
- **Window Buttons Follow the Desktop Layout (Linux)**: The title bar always showed minimize, maximize and close on the right, even on GNOME, whose default is a close button only. On Linux it now shows the buttons your desktop asks for, in its order and on its side (GTK's `gtk-decoration-layout`, which GNOME and KDE set), for example close only, or close, minimize and maximize on the left. Windows is unchanged. Thanks to [@repires](https://github.com/repires) ([#353](https://github.com/Zarestia-Dev/rclone-manager/pull/353), [#37](https://github.com/Zarestia-Dev/rclone-manager/issues/37)).
- **Interface Drawn Only Under the Mouse on Hybrid Laptops (Linux)**: On a Wayland session with KDE Plasma older than 6.8 or Hyprland, the app turned off WebKitGTK compositing whenever an NVIDIA driver was loaded, even when the Intel or AMD GPU draws the window. With WebKitGTK 2.54 this made buttons and text appear only while hovered. The workaround, which exists for an NVIDIA-specific explicit-sync crash, is now skipped when the boot GPU is not NVIDIA; if the boot GPU cannot be read it is applied as before. Setting `WEBKIT_DISABLE_COMPOSITING_MODE` yourself still takes precedence. Fixes [#344](https://github.com/Zarestia-Dev/rclone-manager/issues/344).
- **File Manager Entries Left Behind (Linux)**: Removing the DEB or RPM package did not delete the Nautilus Python extension (its name pattern never matched), and the headless package looked for the desktop product's names, so none of its context menu entries were removed. The desktop and server packages now remove their own entries, and the server packages also those of the RClone Manager Headless app.
- **Docker Password on the Command Line**: The container entrypoint turned `RCLONE_MANAGER_PASS` (and the other `RCLONE_MANAGER_*` variables) into command-line arguments, so the password was visible to every user on the host through `ps` and `/proc/<pid>/cmdline`. The server now reads the variables from its environment; empty values are still treated as unset.
- **Background Service Comes Back After Android Closes the App (Android)**: When Android closed the app while **Run in Background** was on, the restarted service only showed "Background service was stopped by Android. Tap to resume." Tapping did not resume anything: it opened the app, which started the backend again. The service now starts the backend itself, as after a boot, so auto-start profiles, Quick Runs, Workflows and schedules come back without opening the app. Jobs and servers that were running are lost, because rclone keeps them in memory; a notification says how many were interrupted, and none is shown when nothing was running. Android closes every app that uses the system WebView when Android System WebView is updated, even one with a foreground service, so this happens after WebView updates from the Play Store as well as when the system or the manufacturer's cleanup closes background apps.
- **Mounts Listed Again After a Restart (Android)**: After Android closed the app, file managers could still open its mounts, but the restarted app listed none, and the next mount it started replaced them in the file manager's list. The app now lists the stored mounts again when it starts. A mount started by a workflow is left to the workflow, which mounts it again with its own options when it runs.
- **Battery Drain With Run in Background (Android)**: The background service kept the phone awake (a wake lock and a high-performance Wi-Fi lock) for as long as it ran, even with nothing to do; on a test phone it used more battery than the screen. The phone now stays awake only while jobs or servers run, a folder watcher is about to start its run, or another app has files open or is still uploading files saved through the app. Schedules set an exact alarm that wakes the phone for their next run (`USE_EXACT_ALARM`, granted at install).
- **Locked Vault in the Background Notification (Android)**: When the app started in the background with a locked vault (after a boot, or after Android closed it), nothing ran until the vault was unlocked, but the notification said "Running in background". It now says the vault is locked and opens the app to unlock it. A vault that locks itself while the app runs stops nothing, and the notification keeps showing what runs.
- **Clearer Notification for Open Files (Android)**: While another app had files open through RClone Manager, the notification read "Rclone SAF Storage Service". It now says that files are open in another app, or that files saved there are uploading.
- **Beta Channel Offered an Older Stable Release**: A beta build whose own release was not on GitHub (a local build, or a withdrawn beta) was offered the latest stable release on the beta channel, although it is older. The beta channel now offers only newer releases; switching to the stable channel still moves a beta build to the latest stable release.
- **Tray Icon on a Dark Taskbar (Windows)**: With the **System** tray icon theme, the icon followed the app mode, so with a dark Windows mode and light apps (the Windows 11 default for **Custom**) it was dark on the dark taskbar. It now follows the Windows mode, as the taskbar does.
- **Running Mounts and Serves Showed Their Profile as Stopped**: After the app restarted, or when it connected to an rclone that was already running (the server, another computer), mounts and serves started before showed their profile as not running, and starting it failed because the mount point was in use. A running mount is now linked to the saved profile or Quick Run with the same source and mount point, and a serve to the one with the same source, type and address; when several match, the first profile (by remote, then by name) is used, then the first Quick Run.
- **Mounts of a Remote rclone Missing on Android**: Connected to rclone on another computer, the Android app did not see mounts started or stopped there until it switched backends or restarted. It now lists them like the desktop app; the phone's own mounts are unchanged, and the phone's own storage mount type is no longer offered for the other computer's rclone.
- **New Remotes Froze File Managers on Large Cloud Drives**: A new remote was set up with `--vfs-refresh`, which makes rclone list the whole remote in the background when it is mounted. That walk shares the API rate limit with the mount, so on a large Google Drive or OneDrive (especially with rclone's shared client ID) every lookup of a file manager waited behind it, and Nautilus stopped responding until the remote was unmounted. New remotes no longer get it; a remote that already has it keeps it, and you can turn it on or off per profile. Thanks to [@repires](https://github.com/repires) ([#381](https://github.com/Zarestia-Dev/rclone-manager/pull/381), fixes [#379](https://github.com/Zarestia-Dev/rclone-manager/issues/379)).
- **Restoring a Remote From a Backup Could Choose Another OneDrive Drive or Never Finish**: Restoring a remote let rclone answer its own setup questions again. For OneDrive that replaced the saved drive with the first drive of the account, and while the saved token was rejected the restore never returned. A restore now stores the remote exactly as the backup holds it and asks nothing.
- **Exporting One Remote Left rclone's Part Out of the Backup**: An export of a single remote, or of the remotes only, contained the app's settings but not the remote's rclone configuration, without any error. The archive now holds it.

### Security

- **RC Credentials No Longer on the Command Line (Linux)**: The local rclone engine received its generated RC username and password as `--rc-user` / `--rc-pass` arguments, which any local user can read through `/proc/<pid>/cmdline` or `ps`. They are now passed as `RCLONE_RC_USER` / `RCLONE_RC_PASS` in the engine's environment, which only its owner and root can read. Fixes [GHSA-5q5w-3j5f-v425](https://github.com/Zarestia-Dev/rclone-manager/security/advisories/GHSA-5q5w-3j5f-v425) and [#359](https://github.com/Zarestia-Dev/rclone-manager/issues/359). Thanks to [@repires](https://github.com/repires) ([#358](https://github.com/Zarestia-Dev/rclone-manager/pull/358)).

## [0.3.6] - 2026-11-13

### Added

- **RC Console**: A new console for running any rclone remote-control call, opened from the app menu or with `Ctrl + Alt + R`. It lists every call in a sidebar, suggests calls and parameters as you type, shows the help for a call, and follows jobs it starts. It starts in read-only mode, asks before dangerous calls, and masks secrets in the output. On a local desktop backend it shows the rclone version and process ID and has a **Restart engine** button that stops the process so the app starts it again from the same path, which picks up a rebuilt rclone; the call list is read again when the new process is up.
- **Start on Boot (Android)**: New setting that starts RClone Manager in the background when the phone boots, so auto-start profiles and schedules run without opening the app. Off by default. Some manufacturers also require allowing autostart for the app in their system settings.
- **Live Update Status Chip (Android)**: The keep-alive notification shows the number of running jobs, mounts, and serves in the status bar and summarizes them in its text.
- **Notification Actions (Android)**: The keep-alive notification has a **Quit** action, which asks for confirmation before shutting the app down, and a **Stop jobs** action that appears while jobs are running.
- **Onboarding Permissions (Android)**: The first-run wizard has an optional step to allow access to all files and to exempt the app from battery optimization. Both can be skipped and granted later.
- **AUR Update Instructions**: AUR installs (`rclone-manager`, `-headless`, `-server`) show the command that updates them (`paru -S` or `yay -S` when installed, otherwise the `makepkg` steps) and link to their own AUR page. An update is offered once the AUR publishes it, whatever the update channel; `-git` packages are not offered releases.
- **Update Status Survives Reloads**: The About page shows when updates were last checked and why a check failed, including scheduled checks and checks started in another window. Updates that were rolled back and the reminder to restart a remote rclone after it updated itself are shown too, so a reloaded web UI and headless servers without OS notifications see them.
- **Job Monitor**: One card replaces the separate job information, statistics and activity cards on the dashboard and in the job details. It shows the figures that matter for the kind of job: progress, speed with a live graph, time left or time taken, files and checks for transfers; compared, matched and different files for a check; and how many files a delete removed. A failed job shows its error above the figures, only while it failed or still counts errors. The layout follows the width of the card, so it works on a phone, a tablet and a wide window. A button on the card opens the job details.
- **Resolve Check Differences**: The Check results say what each difference is: new on the source, only on the destination, or different on both sides, with the direction a copy would go. A file that exists on one side is copied with one click. For a file that differs on both sides, a dialog shows both versions with their real paths, size, modified time and which is newer or larger, can compare checksums, and asks which version should win. Several differences can be selected at once: one-way copies apply together and the others are reviewed one after another in the same dialog. Implements [#329](https://github.com/Zarestia-Dev/rclone-manager/issues/329).
- **Resolve BiSync Conflicts**: A finished BiSync run with conflicts has a **Conflicts** tab listing the files that changed on both paths. Pick which version to keep, one file or a selection reviewed in one dialog; the kept version gets the original name on both paths and the other copies are removed. Conflicts are read from the rclone log, so it works with any rclone version. Conflicts that BiSync settled by itself, with `--conflict-resolve` or `--conflict-loser delete`, are not listed. Implements [#329](https://github.com/Zarestia-Dev/rclone-manager/issues/329).
- **File Report**: A finished sync, copy or move job keeps the lists rclone reports (new, different, missing, matching and failed files) and shows them as tabs with a status for every file.
- **Directory Listings**: Writes a browsable listing into every folder of a remote with rclone's `index` command, so a bucket or a folder can be served as a static website. Choose **Generate directory listings…** from the file manager's path menu or a remote's menu there, or from a remote's menu on the dashboard and in Quick Run. The dialog picks the formats (an HTML page, `index.json` as `lsjson` writes it, or a Caddy-style `caddy.json`), how deep to go, which folders to list or skip, the time shown for a folder, whether to show modification times or the upload time (which saves a request per object on S3), and whether links point to `dir/index.html`. Listings that did not change are not written again, and a file with the name of a listing is overwritten, which the dialog says. Directory listings are also an operation of a remote's profiles, like Copy URL, with a schedule, auto start and, for a local folder on a local backend, a folder watcher that writes the listings again when something in it changes, and a card on the dashboard. It is also in Quick Run and a node in workflows, so a workflow can write the listings after a sync.

### Changed
- Some UI/UX improvements.
- **Workflow RC Editor**: The RC call editor now has the same call list, suggestions, and parameter hints as the RC Console, and test runs only read until you allow writes.
- **Count Badges**: Counters in sidebars and panels have a minimum width and aligned digits, so one- and two-digit counts look the same.
- **Background Service Runs Without the Window (Android)**: The backend now starts and runs the keep-alive service on its own, so jobs, mounts, and schedules keep working while the app window is closed.
- **Start on Startup Description**: The desktop setting now notes that a locked configuration vault stays locked until the app is opened.
- **Updates on Slow Connections**: Update checks and downloads no longer have a total time limit. A request fails only when the connection stalls (30 seconds to connect, 120 seconds without data), and the native installer's check and download use the same limits.
- **Fewer Update Requests**: The release list is revalidated with its ETag, which GitHub does not count against the rate limit, the rclone changelog is downloaded once per version, and rclone beta builds no longer look up a GitHub release that does not exist.
- **Translated Updater Errors**: The updater's own errors, including rollback reasons and rclone update failures in notifications, are now translated in all ten languages; messages nested in another message are translated too.
- **Update Commands**: Flatpak shows the product's own app ID (the headless build had the desktop one), Docker shows `docker compose pull && docker compose up -d` instead of pulling `:latest`, and an AUR install is labelled AUR.
- **Updater Cleanup**: Removed the unused `can_auto_install` and `get_build_type` commands, support for per-target update manifests that no release ever published, a download URL rewrite that never matched, and unused fields of update results.
- **Activity Panel**: Files in the activity lists are cards with the folder above the name and their paths always shown. The tabs (Active, Recent, File Report, Conflicts) and the search, copy and delete buttons share one row; on a narrow card the buttons move to a second row. The status filters stay inside the Recent view, and the panel's title bar is left out while it would hold nothing but its title.
- **Job Details Order**: The monitor comes first, then the profile or Quick Run, then the paths and the counters.

### Fixed

- **Tray Missing After Session Start on KDE Plasma (Linux)**: When started by the desktop's autostart before the compositor was ready, the app crashed in GTK initialization (exit status 101) and never showed its tray icon. It now waits, for up to 60 seconds, for the Wayland or X display socket before starting; `--help`, `--version` and invalid arguments never wait, and neither does a session with no local socket to wait for, such as a remote `DISPLAY`. Thanks to [@nvandamme](https://github.com/nvandamme) for finding the cause and the fix! PR [#341](https://github.com/Zarestia-Dev/rclone-manager/pull/341)
- **DEB and RPM In-App Updates (Linux)**: Installations from the `.deb` or `.rpm` package update in the app again, through the system password prompt (pkexec, zenity or kdialog); 0.3.4 had treated them as externally managed. AUR packages, which repackage the `.deb`, stay with the AUR. DEB and RPM installs are only offered newer versions, since `rpm` refuses downgrades.
- **rclone Engine After a Failed Update**: When swapping in a downloaded rclone failed, the engine stayed stopped; the original binary now starts again. A failed check before the swap no longer reports a running engine as stopped.
- **Remote rclone Updates**: Updating a remote backend's rclone no longer leaves "Restart to apply" showing, which also blocked later checks until the app restarted.
- **Hidden rclone Update Errors**: Failed rclone update checks were never shown; the About page now shows them.
- **Update Notices**: A finished download says the update is ready to install instead of "installed", and the pre-release badge follows the release's pre-release flag instead of "beta" in its tag.
- **Updater Stuck After a Stalled Request**: A stalled update check could block installing, applying and cancelling until the app restarted.
- **Failed Restart After an Update**: If the app could not restart itself after installing an update, it now exits so the installed version starts next, instead of staying open with its services stopped.
- **Windows Update Helper**: Ending `updater.exe` after a successful update, for example from Task Manager, no longer closes the application.
- **Android Update Storage**: The downloaded APK is kept once instead of twice in the app cache.
- **Start on Startup Lost After Reinstall (Desktop)**: When "Start on startup" is on but the system autostart entry is missing, for example after an uninstall removed it during an upgrade, the app now re-creates the entry at startup instead of leaving the setting enabled with nothing to launch it. Development builds and Flatpak are not affected. See [#340](https://github.com/orgs/Zarestia-Dev/discussions/340).
- **Quick Run Jobs Shown as "Default"**: The job details said a Quick Run job ran the Default profile. They now show the Quick Run's name, which the job keeps even if the Quick Run is renamed or deleted later. Jobs started before this update have no name to show.

## [0.3.5] - 2026-10-29

### Added

- **Auto-Start Delay**: Profiles and Quick Runs with auto-start on can now wait a set number of seconds after the app starts, which helps when the network, a VPN, or another mount is not ready yet. Off by default.

### Changed

- **Faster Startup**: Removed repeated loading of caches and settings at startup. The wait for the rclone engine now starts at 25 ms and backs off instead of always sleeping 500 ms.
- **Per-Backend Quick Runs and Workflows**: Quick Runs and Workflows now belong to the selected backend, like its remotes and settings. Existing ones become the Local backend's; a new backend starts empty unless **Copy Quick Runs & Workflows** names a source in the Add Backend dialog.
- **Workflow Engine**: Split the 4,800-line workflow engine into modules with one handler per node kind, and reduced copying and polling while a workflow runs. Stored workflows are unchanged.

### Fixed

- **Startup Stopped by a Missing Watch Folder**: A file watcher that could not start, such as one on an unplugged drive, or a cron scheduler error no longer aborts the rest of app startup.
- **Android Background Crash**: The app no longer crashes after about six hours in the background. The background service now uses the special-use foreground type, which Android 15 does not limit.
- **Android Background Reliability**: Added a banner to exempt the app from battery optimization and a notification when Android ends the app while keep-alive was running. The wake lock is renewed every 30 minutes, and automatic cloud backup no longer uploads `rclone.conf`.
- **Android Background Service and Updates**: With "Run in Background" off, the service now stays up while jobs, mounts, or serves are running. In-app updates work again on Android 9, 10, and some Android 13 builds.
- **Android File Manager**: Saving shorter content over a file no longer leaves the old ending, and creating a name that already exists picks "name (1)". Folders that fail to load show an error, browsing remotes no longer blocks the system, and mounted remotes are no longer polled in the background. Shared text is saved as a file instead of being dropped.
- **Android Release Build**: Release shrinking removed methods Rust calls through JNI, so the file manager roots, metered-connection banner, `content://` downloads, and opening folders in the system file browser did not work in the shipped APK.
- **Lower Background Activity**: While the window is hidden, transfer statistics are requested every 11 seconds instead of every second.
- **Workflow Messages Are Translated**: Workflow run messages, step errors, and execution log lines now follow the language setting in all ten languages.
- **Workflow Run Reliability**: A workflow can only run once at a time on its backend, a crashing node fails its own step, and finishing a run no longer overwrites edits made meanwhile. Fixes #312.
- **Workflow Stop and Cancel**: A Stop node only ends scheduling, stopping interrupts waits immediately, and a stopped run is reported as stopped rather than failed.
- **Workflow Steps and Triggers**: Mount steps report a conflict when a different remote is mounted at the same point, unsupported nodes and unknown operators fail the step instead of passing, and only jobs of the selected backend start workflows. A running workflow keeps its Quick Runs across a backend switch.
- **Damaged Workflow or Quick Run Records**: One unreadable stored record is skipped and logged instead of hiding all the others.
- **Backend Names and Profile Collisions**: Adding a backend whose name differs from another only by case, or matches Local's `default` profile, is rejected, since removing one could delete the other's settings on Windows and macOS.
- **Legacy Default Profile References**: Operations no longer fail with `Invalid rclone flags detected: default` for remotes saved by 0.3.3 or earlier, and scheduled and workflow runs resolve the legacy `default` profile like manual runs. Fixes #330.

## [0.3.4] - 2026-10-26

### Added

- **Standalone Web Server**: Added `rclone-manager-server`, a dedicated server executable that runs without Tauri, GTK, WebKit, or a desktop session. Server archives are built independently from the tray-enabled headless installers, with Linux, Windows, and macOS builds for x86_64 and aarch64, plus a Linux systemd service template.
- **Configuration Vault**: Added master-password protection for application settings and sub-settings, with a lock screen, manual locking, password changes, and configurable inactivity auto-lock. Backup exports now explain that vault protection does not automatically encrypt exported files and offer separate backup encryption.
- **Empty Directory Uploads**: Nautilus uploads now preserve empty directories, including uploads through the web server.
- **Optional Mount Driver Checks**: Added an option to skip mount plugin checks and dismiss related setup warnings when mounting is not needed.

### Changed

- **Separate Rust Desktop, Server, and Shared Core**: Replaced the `src-tauri` layout with a Cargo workspace under `backend/`: `core` owns shared application logic, `desktop` owns Tauri and native integrations, and `server` owns HTTP and standalone server startup. Native packaging lives with desktop, while server deployment documentation and service files live with server. Build scripts and CI now use the workspace paths.
- **Embedded Release Resources**: Release server binaries embed the Angular interface. Desktop, portable, and server releases also embed backend translations and shared OAuth/serve templates, removing the need to distribute adjacent translation and template files. Templates are materialized in the application cache when Rclone needs a file path and recreated if missing. Debug builds continue to read source assets from disk; settings, logs, and the separately managed Rclone executable remain external.
- **Server Build and Distribution**: `npm run build:server` now builds Angular before compiling the standalone server. Docker uses the standalone executable, and server archives no longer ship a separate `browser/` directory. The tray-enabled server remains available as `rclone-manager-headless`, with its own release workflow.
- **Shared Runtime Boundaries**: Separated host-specific CLI options, product metadata, exit confirmation, and desktop event delivery from shared application logic. Backend events continue to reach desktop through Tauri and web clients through SSE.
- **Frontend Maintenance**: Consolidated form validators, remote-card components, operation filters, and shared styles. Expanded regression coverage for file browsing, navigation, updates, and workflow behavior.

### Fixed

- **Cryptcheck Task Options**: Cryptcheck Quick Runs now forward task-specific Include/Exclude filters and backend options, including retry settings, to the `core/command` invocation. Intentionally excluded files no longer cause missing-file failures. Fixes #323.
- **Quick Run Delete Filters**: Directory Delete operations now use `operations/delete` instead of `operations/purge`, respecting Include/Exclude filters and preserving nonmatching files and directories. Fixes #322.
- **Linux X11 Rendering**: Stop automatically disabling WebKitGTK compositing and DMABUF on NVIDIA X11 sessions, avoiding partial rendering after the WebKitGTK 2.54 upgrade. Respect explicit `GDK_BACKEND=x11` and retain existing Wayland workarounds and user environment overrides. Fixes #316.

- **Update Download State**: Improved application and Rclone update cancellation and concurrent request handling so update checks do not overwrite active downloads or staged updates.
- **Navigation and File Browser State**: Fixed duplicate history entries, Back/Forward restoration, and nested overlay closing. Improved Nautilus tab dragging and detachment, preserving tabs when opening a new window fails and closing the correct tab after asynchronous reordering.
- **Context-Aware Templates**: Applying a configuration template now respects the selected editing context; VFS profile links are only offered for operations that support them.
- **Upload Cleanup**: Rejected upload requests now clean up files already staged before validation fails.
- **Typed Server Errors**: Server port conflicts now use the operating system's error kind. Rclone HTTP status codes remain structured through the transport and poller, preventing unrelated error text from being mistaken for a 401/403 authentication failure.
- **Standalone Server Shutdown**: Added bounded HTTP connection draining and shared cleanup for server shutdown, including Unix SIGINT/SIGTERM handling.
- **macOS Packaging Metadata**: Consolidated the native entitlement and Info.plist configuration, fixed missing entitlement file references, and removed unused camera and microphone permissions.
- **Android Bisync Permission Denied on Workdir**: Fixed an issue where running `bisync` operations on Android failed immediately with `failed to create workdir: mkdir /data/local/tmp/rclone: permission denied`. In-process `librclone` now routes the default bisync working directory to the application's internal writable cache storage instead of defaulting to `/data/local/tmp`. Fixes #307

## [v0.3.3] - 2026-09-23

### Added
- **Workflow Engine & Visual Canvas UI**:
  - **Interactive Node-Based Canvas**: Introduced a full-featured visual workflow canvas (`WorkflowCanvasComponent`) with drag-and-drop node placement, dynamic Bezier curve connection wires (`WorkflowWireComponent`), minimap navigation with viewport panning (`WorkflowMinimapComponent`), and a contextual node inspector (`WorkflowInspectorComponent`).
  - **Native Rust Execution Engine**: Built an in-process, non-blocking workflow execution engine in Rust (`src-tauri/src/core/flow/workflow/engine.rs` & `executor.rs`) supporting conditional branching, parallel executions, loop iterations, configurable error recovery policies, and persistent execution state.
  - **Comprehensive Node Taxonomy**:
    - *Triggers*: Manual trigger, Cron Schedule (with dedicated visual `CronEditorModalComponent`), Webhook listeners, and File System Event monitoring.
    - *Tasks*: Direct execution of native Rclone operations (Sync, Copy, Move, Mount, Serve, Check, Bisync, Delete, Purge) with real-time parameter inspection and an RC command editor modal (`RcEditorModalComponent`).
    - *Logic*: Conditional branching (IF/ELSE conditions, step status checks), configurable delays and timers, concurrent branch execution, and loop iterators.
    - *Actions*: Native desktop/OS notifications, external webhooks, custom shell scripts, and system/application power controls.
  - **Pre-Built Workflow Recipes**: Integrated built-in workflow recipes for common synchronization, backup, and automation patterns (`workflow-recipes.ts`).
  - **Execution Logging & Real-Time Monitoring**: Live execution log drawer (`WorkflowExecutionLogComponent`) with per-node status badges, step duration tracking, and detailed payload inspection data.
- **Centralized Keyboard Shortcut Management System**:
  - **Centralized Shortcut Architecture**: Unified keyboard shortcut handling via `ShortcutHandlerDirective`, `keyboard-utils.ts`, and a centralized registry (`shortcut-definitions.ts`) to eliminate fragmented listeners.
  - **Visual Shortcut Viewer Modal**: Enhanced `KeyboardShortcutsModalComponent` with categorized shortcut groupings, platform-adaptive modifier glyphs (macOS Cmd vs Ctrl), and visual badge styling.
  - **Contextual Key Bindings**: Added key bindings for global navigation, tab switching, file browsing actions, search filtering, and modal dismissals.
- **Power Management & Fast Actions Modal**:
  - **Quick Power Menu & Gestures**: Added a quick power and lifecycle management modal accessible via long-press (hold) gesture on "About RClone Manager" in the app hamburger menu on mobile and desktop.
  - **Comprehensive Power Actions**: Supports safe application termination (`Shut Down App`), application relaunch (`Restart App`), immediate operation halt (`Emergency Stop` unmounting all remotes and stopping all serves), host power off (`Power Off System`), system suspend/sleep (`Suspend / Sleep`), and user session locking (`Lock Session`).
  - **Cross-Platform Gating & Mobile Compliance**: Native Android and iOS builds automatically filter out unsupported OS-level device power actions (phone shutdown/sleep/lock). iOS builds exclude the app exit action for Apple App Store compliance (Guideline 2.5.4), while Android preserves background service termination. Remote headless web server sessions preserve full server power management.
- **Rclone Port Collision Detection & Auto-Repair Flow**:
  - Added automatic detection for occupied TCP ports prior to spawning local Rclone engines.
  - Non-blocking startup error handling with instant child status reaping (`try_wait`) to eliminate startup timeout delays on port bind failures.
  - Integrated port collision repair sheet with automatic next-available port suggestion, real-time TCP port availability testing via `<app-alert-banner>`, and one-click apply & restart.
  - Added system error banner notification for port errors with dedicated translations across all 9 supported locales.
- **Smart Remote vs. Local Authentication Error Handling**:
  - Differentiated `rclone_auth` repair flow based on active backend type: local backends offer stale process termination and restart, while remote backends guide the user with a direct "Configure Backend" action opening the backend credentials settings modal.
- **URL Preview Component & Utilities**:
  - Added `UrlPreviewComponent` and accompanying `url.utils.ts` for real-time URL inspection, domain and protocol extraction, file name and extension inference, and destination path previewing across download and transfer dialogs.
- **Binary File Inspector & MIME Sniffing**:
  - Added `BinaryInspectorService` capable of inspecting binary file headers, parsing MIME signatures and magic numbers, and generating hex/byte dumps for unknown files in Nautilus file browser.
- **Missing Remote Detection & UI Alerts for Quick Runs**:
  - Added automated detection for unconfigured or missing remotes referenced by Quick Run configurations, showing visual warning badges and actionable alert banners to prevent failed job launches.
- **Rclone-Specific Form Validation Suite**:
  - Extended `ValidatorRegistryService` with rclone-specific validation rules: remote name validation, forbidden character filtering, port availability checking, and uniqueness guards.
- **System Theme Event Synchronization**:
  - Added real-time native OS theme change listeners in the Tauri backend, forwarding theme transition events to the frontend for instant dark/light mode switching without polling.
- **Extended Backup & Export Options**:
  - Extended `.rcman` backup format and export manager to include Workflows, Templates, and Quick Runs alongside Remotes, Automations, and Application Settings.
- **Android Background Keep-Alive Service & Battery Optimization Integration**:
  - **Dynamic Background Lifecycle Management**: Integrated `AndroidKeepAliveService` (`android-keep-alive.service.ts`) reacting to active mounts, background jobs, and serves to ensure uninterrupted background operations on Android devices.
  - **Real-Time Persistent Notification**: Added status notification updates displaying active mount, serve, and transfer job counts directly in the Android system notification drawer.
  - **Battery Optimization Exemption Request**: Added native battery optimization check (`isBatteryOptimizationIgnored`) and user prompt support (`requestIgnoreBatteryOptimizations`) to prevent Android OS Doze mode from killing active Rclone background processes.
  - **App Settings Persistence**: Added `general.keep_alive` preference setting across backend schema and frontend settings, allowing users to toggle persistent background execution on Android.
- **Linux NVIDIA WebKit Environment Auto-Configuration**: Automatically configures WebKitGTK rendering environment variables at startup when an NVIDIA GPU is detected on Linux desktop sessions, with session-aware and driver-version-aware logic: on **X11**, both `WEBKIT_DISABLE_DMABUF_RENDERER` and `WEBKIT_DISABLE_COMPOSITING_MODE` are applied to prevent blank windows and "Error 71" protocol errors; on **Wayland with NVIDIA 515+**, all quirks are skipped since modern drivers support DMABuf natively (previously, unconditionally disabling GPU compositing caused software-rendering fallback and severe animation lag); on **Wayland with NVIDIA < 515**, only `WEBKIT_DISABLE_DMABUF_RENDERER` is applied to guard against DMABuf instability without forcing software rendering. Thanks to [@nvandamme](https://github.com/nvandamme)! PR #300
- **Graceful Unix SIGTERM Shutdown Handling**: Added unified SIGTERM and SIGINT (Ctrl+C) signal listeners on Unix systems to trigger the complete graceful shutdown sequence (releasing power inhibitor locks, unmounting active remotes, stopping jobs and serves, and stopping the engine) before terminating. Thanks to [@nvandamme](https://github.com/nvandamme)! PR #298
- **New Traditional Chinese Translations**: Added support for Traditional Chinese language and translations. Thanks to [@DraftingDreamer](https://github.com/DraftingDreamer)!

### Changed
- **Decoupled Async Runtime from UI Framework**: Migrated to an application-owned Tokio runtime, eliminating dependency on Tauri's async task management. All background task spawning (`spawn`, `spawn_blocking`, `block_on`) now runs on a dedicated, framework-independent runtime, improving stability and removing edge-case "no reactor running" panics.
- **Contributor Credits in About Modal & Documentation**:
  - Added a dedicated Contributors section to the About modal under Credits, crediting all code, docs, and translation contributors with direct links to their GitHub profiles.
- **Export Modal UI Overhaul**:
  - Redesigned `ExportModalComponent` with a Libadwaita-inspired selection list, item counters, and category-level selection controls.
- **Multi-Rename Modal Enhancements**:
  - Upgraded `MultiRenameModalComponent` with multi-pattern search & replace, prefix/suffix additions, automatic sequence numbering, case transforms, and a real-time before-and-after preview table.
- **Jobs Overview & Core Modal UI Polish**:
  - Refactored `JobsOverviewPanelComponent` with cleaner layout hierarchy, responsive card formatting, and real-time execution status badges.
  - Polished responsive layouts and type safety across `AboutModalComponent`, `BackendModalComponent`, `LogsModalComponent`, `JobDetailModalComponent`, and `RepairSheetComponent`.

### Removed
- **Obsolete Path Validation Service**: Removed deprecated `PathValidationService` in favor of centralized path resolution utilities and backend validation. Fixes #288

### Fixed
- **Cross-Platform Power Inhibitor Architecture & Linux Shutdown Deadlock**: Redesigned power inhibitor handling across all platforms to prevent automatic idle sleep during active operations while ensuring clean system shutdown:
  - **Linux**: Switched to unprivileged idle-sleep inhibition (`what = "idle"`), allowing passwordless manual sleep and laptop lid-close sleep without Polkit prompts. Added a D-Bus `PrepareForShutdown` listener to cleanly unmount remotes and stop active jobs before power-off, resolving black-screen hangs on KDE Plasma 6 and systemd. Fixes #296
  - **Windows**: Prevents automatic idle sleep (`ES_SYSTEM_REQUIRED | ES_AWAYMODE_REQUIRED`) while preserving the native OS warning screen (`ShutdownBlockReasonCreate`) when shutting down with active operations.
  - **macOS**: Prevents automatic idle sleep (`IdleSystemSleepDisabled`) while respecting manual sleep and lid closure.
- **Tray Quit Action Window Restoration with Active Operations**: Fixed an issue where clicking "Quit" in the system tray while active transfers or mounts were running failed to exit and failed to restore or present the UI window when `destroy_window_on_close` was enabled. The application now recreates or reveals and focuses the main window, cleanly prompting the user with the active operations confirmation dialog.
- **Blank Page in Nautilus & UI Over Non-Secure HTTP Contexts**: Resolved `TypeError: crypto.randomUUID is not a function` when accessing the application over non-secure HTTP / remote IP addresses. Replaced direct `crypto.randomUUID()` calls across Nautilus, File System, Quick Run, and User Template services with a robust, zero-dependency `generatePrefixedId` utility featuring base36 monotonic timestamping, sequence counting, and context prefixes. Fixes #292
- **Canonical Rclone Preset Flag Mapping for macOS Mounts & S3 Backend**: Corrected preset flag definitions in `RemotePresetsService` to use upstream canonical Rclone flag names (`noappledouble`, `noapplexattr` instead of snake_case `no_apple_*` for macOS mounts, and `use_server_modtime` instead of `use_server_mod_time` for S3). Fixes #290
- **Docker FUSE Mount Failures with `--allow-other` and Non-Root `PUID`/`PGID`**: Fixed an issue where mounting cloud remotes using the `--allow-other` flag inside Docker failed with `failed to mount FUSE fs: fusermount: exit status 1` when running as a non-root user via `PUID`/`PGID`. The container entrypoint and runtime image now automatically enable `user_allow_other` in `/etc/fuse.conf` upon startup, enabling non-root FUSE mounts with multi-user access out of the box. Fixes #303
- Various bug fixes and stability improvements.


## [v0.3.2] - 2026-08-24

### Added
- **Flow Overlay & Automation Hub**: Added a dedicated Flow overlay system accessible from the sidebar navigation for streamlined automation, Quick Run execution, and template management. Workflow editor is planned to be added in a future release.
- **Quick Run Execution & Management System**:
  - **One-Click Operation Execution**: Launch predefined or custom Rclone operations (Sync, Copy, Move, Mount, Serve, Bisync, Check, etc.) with a single click.
  - **Real-Time Job Tracking & State Reflection**: Live progress indicators, execution status, and dynamic state updates on Quick Run cards with instant stop/cancellation controls.
  - **Comprehensive Quick Run Editor**: Easily configure source/destination paths, operation parameters, advanced Rclone flags, and execution preferences.
  - **CLI Command Import**: Import full CLI command strings (e.g. `rclone copy /src /dst --dry-run --bwlimit 10M`) directly into Quick Run configs and Remote configurations with automatic flag parsing and mapping.
  - **Card Organization & Tagging**: Organize, tag, search, reorder, duplicate, and manage Quick Runs across custom categories.
- **Modular Dashboard Overview Panels & Layout Management**: Refactored the dashboard overview into customizable modular panels (System Overview, Disk Usage, Remotes, Mounts, Serves, Operations) with sticky headers and centralized layout customization controls (drag-and-drop ordering and visibility toggles) directly in the header toolbar.
- **Dedicated Remote Deletion Confirmation Modal**: Added a safety-first confirmation dialog for deleting remotes with clear warnings and dependency awareness.
- **System Sleep/Shutdown Intercept**: Added OS-level power inhibitor integration on Linux (systemd logind), Windows (ShutdownBlockReasonCreate), and macOS (IOPMAssertionCreateWithName). The application now prevents the system from sleeping or shutting down while active file transfer operations are in progress.
- **Android Storage Access Framework (SAF) Integration**: Added comprehensive Storage Access Framework (SAF) support for Android devices. #273
  - **SAF Remote & Tree Picker**: Allows selecting and authorizing local directories, SD cards, and USB OTG drives via native Android SAF tree picker intents (`ACTION_OPEN_DOCUMENT_TREE`).
  - **Android DocumentsProvider**: Added `RcloneDocumentsProvider` to expose mounted Rclone remotes to external Android apps and system file pickers.
  - **SAF VFS Mount Bridge**: Integrated a SAF VFS mount bridge enabling in-process virtual filesystem access for Android storage providers.
  - **Android Background Keep-Alive & Boot Receiver**: Added `RcloneKeepAliveService` for persistent background mounts and `ResumeUploadsBootReceiver` for boot initialization on Android.
- **Template Management**: Added support for managing and using templates. Added in Quick run editor and Remote Config Modal. Releated #260.
- **Subdirectory-Scoped Real-time Monitoring & File Watcher**: Added an option to synchronize only modified subdirectories instead of scanning the full root tree when triggered by real-time file monitoring events.
  - **Scoped Sync Targets**: Computes scoped source and destination targets from detected filesystem changes and dispatches targeted batch operations.
- **Monochrome & Theme-Aware System Tray Icon Management**: Added configurable tray icon theme options (Color, System Auto Monochrome, Monochrome Light, Monochrome Dark) in Preferences -> General. Automatically adapts tray icons to desktop dark/light themes with real-time reactive updates. Closes #286.

### Changed
- **CLI Import & Flag Mapping Optimization**: Optimized the CLI command parser and import workflow across Quick Run Editor and Remote Config modals. Enhanced tokenizer with intelligent hyphenated argument recognition (e.g. `--suffix -bak`, `--min-age -1d`), multi-operation flag resolution (preserving shared copy/sync flags such as `--backup-dir`, `--track-renames`, `--checksum`), inline bash comment stripping, unified path parsing, and zero-allocation key normalizations in the backend.
- **Backend Command Bridge & Error Handling**: Migrated backend Tauri command invocations to a standardized bridge macro system with centralized error mapping and structured localization payloads.
- **Non-Blocking CLI Flags & Automatic Flat Option Mapping**: Updated JSON editor to treat CLI-style arguments (e.g. `--value-of-rclone`, `--bwlimit`) as non-blocking warnings instead of hard validation errors. The backend payload builder now automatically normalizes CLI flags into snake_case flat options (`value_of_rclone`, `bwlimit`) across all Quick Runs, Profiles, and operations.
- **Native Rclone OAuth Endpoint Integration**: Dropped external Rclone OAuth authorization management in favor of native Rclone OAuth endpoint support (`rclone v1.75+`). Also supports remote Rclone instances.
- **Minimum Supported Rclone Version**: Updated minimum supported Rclone version to `1.75.0`.

### Removed
- **Legacy Migrations & Legacy Config Support**: Removed legacy keyring credentials migration, legacy 7z/zip 1.0.0 backup format restore, legacy config conversion maps, legacy settings flattening migrators, legacy UI warning banners, and the `sevenz-rust2` crate dependency. Standard `.rcman` backup restore and preview remain fully supported.

### Fixed
- **File Browser Freeze & Missing Drives on Wakeup / Stale Mounts**: Fixed an issue where encountering hung or unresponsive drives (e.g. stale WinFsp mounts, disconnected network shares, sleeping HDDs on Windows) or waking up from sleep/systray caused the File Browser sidebar and sync settings drive selectors to freeze and drop both local and cloud remote lists. Disk enumeration in the Rust backend is now non-blocking with timeout protection and graceful root fallback, while frontend remote loading operates independently via `Promise.allSettled`. Fixes #263
- **Job Stats Group Retention on Finish / Stop**: Fixed an issue where stopping or completing an operation immediately deleted the accounting stats group in rclone memory, causing UI check results, transfer metrics, and error summaries to disappear prematurely. Stats groups are now preserved in rclone memory while the job remains in the job list and are only deleted when the job is actually deleted from the cache, with new operations pre-clearing their group stats before execution. Fixes #211
- **Docker Entrypoint Privilege Dropping & Supplementary Groups (`PGIDS`)**: Fixed permission denied errors (`EACCES`) when accessing ZFS datasets or directories formatted with NFSv4 ACLs in Docker by replacing `gosu` with `setpriv` in `entrypoint.sh`. Added support for the `PGIDS` environment variable to propagate supplementary group IDs to the daemon process. Fixes #282
- Fix dynamic reloading of remotes list on rclone configuration and backend settings changes.
- **Reactive System Theme Updates**: Fixed system theme detection and state synchronization by eliminating blocking CLI subprocess checks in favor of WebKit's native `matchMedia` color-scheme event listeners.

## [0.3.1] - 2026-07-27

### Added
- **Android Beta Release (APKs for arm64-v8a, armeabi-v7a, x86_64, x86)**: Introduced Android Beta support with architecture-separated APK builds (`arm64-v8a`, `armeabi-v7a`, `x86_64`, `x86`). Powered by an in-process Go engine (`librclone`) via FFI bindings. Tested on Samsung Galaxy S23 FE. iOS status is currently unverified due to lack of testing devices. For more details, see the [Android Documentation](https://hakanismail.info/zarestia/rclone-manager/docs/configuration-android).
- **Nautilus Sidebar Drives & Remotes Customization**: Added the ability to reorder and hide/show local disks and cloud remotes in the Nautilus sidebar via a dedicated sidebar configuration modal. #233
- **Nautilus Context Menu System Clipboard Integration**: Added support for pasting OS system clipboard file paths and URIs directly from the right-click context menu, with automatic paste button visibility based on clipboard contents.
- **New Russian Translations**: Added support for Russian language and translations. Thanks to @korsun009! PR #266
- **New Brazilian Portuguese Translations**: Added support for Brazilian Portuguese language and translations. Thanks to @eduardomozart! PR #269
- **New Japanese Translations**: Added support for Japanese language and translations. Thanks to @fuannanyo! PR #270
- **Nautilus File Viewer Open in System Default Viewer**: Added the ability to open files in the system default viewer. First download if its remote file.

### Changed
- **Change the mattoltip to title attribute**: Changed the mattooltip to title attribute for better performance and visuals.
- **Nautilus Detached Dialogs & Multi-Tasking Integration**: Wired Nautilus file browser window creation to the `general.standalone_dialogs` ("Detached Dialogs") setting. Opening a remote or path now displays as an in-app modal overlay when detached dialogs are disabled, while spawning standalone OS windows when enabled. Added a dedicated "Open in New Window" (pop-out) action to the overlay toolbar for seamless multitasking.
- **Generalized Item Order & Visibility Modal**: Renamed and refactored `ActionSelectionModalComponent` into a generic `ItemOrderVisibilityModalComponent` supporting both starred quick action button configuration and item visibility/ordering management across the application.
- **Universal Interactive Remote Configuration**: Enhanced `interactive-config-step` and the remote creation orchestrator to generically support all rclone interactive configuration steps across any remote type (OneDrive, Google Drive, SFTP, Box, S3, Crypt, Mega, etc.). #243
- UI improvements. #251 #252 #253 
- **Remote Disk Usage Loader Optimization**: Optimized remote disk usage checking by eliminating redundant pre-flight `getFeatures()` RPC requests. Disk usage (`rclone about`) is now requested directly, dynamically mapping unsupported responses (such as `"doesn't support about"`) directly to the unsupported state in the UI. #259
- **Uploaded files preserve the dates**: When uploading files to remote storages, the original file modification dates are now preserved. Only for local Rclone instances. #268
- **Rclone Providers**: Remove the uptobox translation. 

### Fixed
- **Remote Connection Payload Unmarshaling with Runtime Overrides**: Fixed an issue where operations (Mount, Sync, Copy, Serve, etc.) using boolean or numeric runtime remote overrides (e.g., `onedrive.av_override: true`) failed with a Go unmarshal error (`key "fs": Reshape failed to Unmarshal: json: cannot unmarshal bool into Go value of type string`). Boolean and numeric values in the `fs` connection payload are now automatically stringified before being sent to rclone. #265
- **Multi-Select Remote Configuration Options**: Fixed an issue where non-exclusive string options with predefined example lists (such as the `Scope` setting in Google Drive) were rendered as single-select dropdowns, preventing users from selecting multiple items. #262
- **Rclone Auth Error Detection**: Fixed an HTTP status code formatting bug where formatting the `StatusCode` display string (e.g., `"401 Unauthorized"`) prevented parsing the status code numerically in the error classifier. This resulted in auth failures (HTTP 401) being misclassified as generic startup/connection failures, preventing the engine from triggering the Auth Required repair sheet in the UI. #256
- **Linux Window Resize Handles**: Added custom HTML/CSS resize handle borders in the frontend shell layout to restore cursor and drag-to-resize functionality on undecorated Linux windows. #236
- **Remote Configuration Flags Loading**: Fixed a bug where flag configs sometimes failed to load and cached failed/empty results in the `MemoizedLoader` until a UI reload. Also resolved a race condition during modal initialization by sequencing metadata and dependent flag fields loading. #264
- **Detached Modal Backend Synchronization**: Fixed an issue where switching active backends (e.g., between Local and Remote) did not update path opening and file picker handlers in detached modal windows, causing system file manager or internal Nautilus actions to target the wrong backend until a UI reload.

## [v0.3.0] - 2026-07-14

### Added
- **Bot-less Telegram & WhatsApp Alerts**: Added support for bot-less Telegram notifications (via CallMeBot API) and a dedicated WhatsApp alert action channel to the Alert & Notification system.
  - **Telegram Bot-less Mode**: Allows sending Telegram alerts directly to your Telegram `@username` without needing to create a bot token via `@BotFather`.
  - **WhatsApp Notification Channel**: Added a new `whatsapp` alert action type supporting CallMeBot (`https://api.callmebot.com/whatsapp.php`) for personal WhatsApp push notifications, as well as custom HTTP gateway URLs.

### Fixed
- Linux zbus panics across the app.
- **Encryption Detection in Non-Librclone Mode**: Resolved an issue where non-librclone mode failed to correctly detect when an Rclone configuration file was encrypted.
- **Task State & Status Refreshing**: Fixed an issue where active tasks, automated file watchers, and scheduled jobs failed to update their statuses and progress properly in the UI.
- **Desktop Remote File Downloads**: Resolved a bug in desktop mode where downloading files or folders from remote storage directly to the local PC filesystem failed to execute.

## [v0.2.9] - 2026-07-11

### Added
- **Context Menu Integration**: Added native context menu file manager integration support across Windows, Linux, and macOS. Allows users to register paths from the File Browser to right-click files/folders in the system file manager and upload them directly to a remote. #80 (Check the wiki: https://hakanismail.info/zarestia/rclone-manager/docs/integrations)
  - **Windows**: Creates a cascading "RClone Manager" right-click submenu ("Upload to [Remote]") and Send To folder shortcuts.
  - **Linux**: Installs GNOME Nautilus Python extensions, Nautilus fallback shell scripts, KDE Dolphin service menus, and Nemo actions.
  - **macOS**: Registers Finder Quick Actions (automator workflow services).
  - **CLI Commands**: Added `--send-to-remote` and `--send-to-path` command line arguments to trigger uploads directly from system context menus and custom scripts. Added strict argument validation to require a destination remote when `--send-to-path` is used, and at least one source file/folder when `--send-to-remote` is specified.
  - **Cleanup**: Automatically cleans up all custom integrations, registry entries, extensions, and shortcuts upon application uninstallation or manual path unregistration.
- **Operations Support**: Expanded Rclone operations support by adding `check`, `delete`, `copyurl`, `archivecreate`, and `cryptcheck`.
  - Added a new Action Selection Modal to choose and trigger these operations directly from the UI.
  - Implemented a dedicated Check Results Table in the transfer activity panel to view detailed logs (differences, missing files, errors) for `check` and `cryptcheck` tasks.
  - Integrated `cryptcheck` output parsing in the Rust backend to extract differences, missing source/destination files, and check errors.
- **Manual Obscure Support**: Added a built-in Obscure Tool utility in the remote config wizard to securely encrypt sensitive fields (passwords, tokens, keys) using Rclone's native obscure functionality. #237
  - Added an interactive UI panel to enter cleartext credentials, generate obscured values, and automatically apply them to targeted form controls or copy them to the clipboard.
- New background for dmg installer.
- **Librclone Support**: Added support for `librclone` (Beta testing feature for Android/iOS mobile targets). When `librclone` is enabled, application/rclone updates and local process management are disabled, while remote rclone instances and local servers remain supported.
  - **Android Build & Cross-Compilation**: Added NDK target toolchain cross-compiler mappings for all architectures (`aarch64`, `armv7`, `x86_64`, `386`) and created a GitHub Actions build workflow.
  - **DNS-over-HTTPS (DoH) Resolver**: Overrode the default Go network resolver on Android to proxy DNS queries through HTTPS (port 443) to Cloudflare/Google, bypassing Android's port 53 raw socket restriction. (Refer to platform docs: `https://hakanismail.info/zarestia/rclone-manager/docs/platform/configuration-android.md`)
- **Deeplink support**: Added support for mobile custom URI scheme handler (`rclone-manager://oauth`) to automatically redirect and resume the application from web browsers during the OAuth process. (Needs Rclone 1.75 Beta and later.)

### Changed
- **Dependencies**: Upgraded frontend to **Angular v22**, **TypeScript v6.0**, and **ngx-translate v18**.
  - Migrated the translation system from `TranslateModule` to a standalone, signal-driven `TranslatePipe`.
- **Tauri Backend**: Updated Rust cargo crate constraints (`tower-http`, `notify`), while pinning `sysinfo` and `keyring` for compatibility.
- Static flags updated. #242

### Fixed
- **Strict ESLint Compliance**: Resolved all strict lint errors (enforced `@typescript-eslint/no-non-null-assertion` and `@typescript-eslint/explicit-function-return-type` as errors). Removed all unsafe `!` assertions using optional chaining (`?.`), type-narrowed local variables, and nullish guards, and added explicit return type annotations to all methods, local helper closures, and factory functions.
- Fix the overloaded time for DirCacheTime: '1000h' to default rclone value.
- Fix the Rclone Flags modals not saves the numbers. Example: Transfers... #240
- Fix for path inputs in remote config wizard. Windows paths handled correctly now. #238

## [v0.2.8] - 2026-06-17

### Added
- **Language**: Added Ukrainian language support. (Thanks to @maksam07!) PR #230
- **CI/CD Validation**: Added a multi-OS GitHub Actions workflow (`ci.yml`) to automatically validate lints, formatting, and compilation checks across Linux, Windows, and macOS on push and pull request triggers. Rust code validating all linux, windows and macos platforms, frontend code validating is only linux platform.
- **PowerShell**: Added PowerShell 7+ (pwsh) support for mount plugin installer. If pwsh is not available on Windows, default to Windows PowerShell (powershell.exe). #229

### Changed
- **Updater Feature**: Gate the application and Rclone update system behind "updater" feature.
- Sync tab renamed to Operations tab.

### Fixed
- Detached dialog and other dialog fixes. #228
- Fixed silent update crash for windows.
- Fixed restart problem after apply update the application.

## [v0.2.7] - 2026-06-13

### Added
- **Predefined Performance Presets**: Added smart, OS-aware performance configuration presets automatically applied during initial remote creation (not triggered on edit or clone).
  - Integrates optimized VFS defaults (`CacheMode: 'full'`, large cache limits, directory caching) and backend buffer properties for high-performance cross-platform remote usage.
  - Automatically matches storage protocol families (e.g. S3-compatible, WebDAV) and host OS configurations (such as `NetworkMode` on Windows or `NoAppleXattr` on macOS).
- Local filesystem watchers for sync, copy, move, and bisync automations. Sync, copy, and move require at least one local source path; bisync watches local paths from both sides.
- Net-change debounce: create/delete pairs on the same path within the debounce window cancel each other out, suppressing temp files and atomic saves without explicit exclude rules.
- Added support for detached windows for dialogs (like progress, logs etc.). If you close the main window, dialogs will stay open. Some helper dialogs not open as a new window.
- Added a cancel support for While updates downloading. 
- **Rclone Version Validation**: Enhanced rclone binary validation to support minimum version enforcement and version parsing (including pre-releases). 
- French language added from Crowdin (https://crowdin.com/project/rclone-manger).

### Security
- **Secure-by-Default Local Engine Credentials**: Implemented a secure-by-default credential generation policy for the local Rclone engine. If no username or password is configured for a local backend, transient credentials are randomly generated in-memory at runtime. These transient credentials are never written to keyring and connections JSON. Every engine restart generates a fresh set of random credentials. Remote backends are unaffected.

### Changed
- Scheduled task manager and related components are changed to Automation manager. Releated language changed to Automation too. 
- **macOS Dock Visibility Control**: Added functionality to control the macOS dock visibility based on the presence of visible windows. The dock icon will now hide when there are no visible windows and show when there is at least one visible window. This is the default behavior for macOS apps that don't have a dock icon. This is a macOS-specific change. #208
- Profile setting changed into the default rclone RC values instead of parsing them to different values and after parsing them again rclone RC values. Settings auto migrated for old profiles. But if you have any special settings, you may need to reconfigure them. **Backup your settings before upgrading**!
- **Client-Side Preference Storage**: Migrated transient view preferences and viewport states (Nautilus layout/sizes/sorting, split divider position, navigation sidebar state, dashboard accordion states, and selected profiles/operations per remote) from the backend settings database to client-side local storage. These keys only for frontend and no need the backend to access them. Reduced the I/O operations.
- Remove the snap package support for now. Maybe will add it back in the future.

### Fixed
- Fixed missing language values on some sections of the application and remove the non-used language keys.
- Fixed the issue on wrong mapped rclone flags on backend and sync types.
- **Serve VFS Options**: Fixed VFS options being silently ignored on serve startup by dynamically flattening and mapping PascalCase VFS option keys to flat, CLI-style snake_case keys (e.g. `vfs_cache_mode`). This is a temporary backend workaround until upstream [rclone/rclone#9492](https://github.com/rclone/rclone/issues/9492) is resolved.


## [v0.2.6] - 2026-05-19

### Added
- Dry run toggle on Operation Control Panel for sync, bisync, copy and move operations.
- Added new component to map to cli rclone commands to application values.

### Changed
- Allow users the show hidden window via application shortcut. Not only via tray.

### Fixed
- **Rclone Flags Case Alignment**: On json editor, changed the flags format from camel case to pascal case to match with rclone struct format.
- Fixed the issue on destination paths not load correctly on remote config modal.
- UI not load the ordered remote list Fixed.
- Fixed the issue on when tray menu updated in main thread, UI thread was freezed for a long time. Not anymore.
- Some update issues fixed.

## [v0.2.5] - 2026-05-16

### Added
- **Snapcraft Support**: Added Snap package configuration for Linux systems. The application is now available via the Snap Store with classic confinement for full filesystem access.
- **Unified Command Registry**: Implemented a master command registry macro that automatically synchronizes Tauri IPC commands and headless HTTP endpoints. This simplifies adding new features and ensures parity between desktop and web modes.
- **Alert & Actions**: Added a new tab to the Alerts section for managing alert actions. Users can now define custom actions (OS Toast, Webhook, Script) that can be triggered when an alert rule matches.
- Download URL support for nautilus file browser. You can directly download file from url on selected path. Access via right vertical ellipsis menu on path bar.
- Add option to upload files or folder to right click context menu in nautilus file browser. Separate buttons for files and folder.
- **UI**: Implemented a Layout Editor for arranging and hiding dashboard and remote cards. Users can now customize their view by dragging cards to reorder them and using toggle buttons to hide unwanted items.
- **Shell Command Interpolation (Secure Macros)**: Path and option fields now support dynamic macro substitution using both backticks (`` `date` ``) and POSIX shell-style syntax (`$(date)`). Instead of insecure shell execution, the app now uses a safe, internal engine to expand macros like `date`, `hostname`, `user`, and `os`. The `date` macro supports full `strftime` formatting (e.g., `$(date +%Y-%m-%d %H:%M:%S)`), providing flexible and secure path generation across all platforms. Arbitrary shell command execution has been removed for security.
- Jottacloud provider added into the non-interactive remotes. 
- Nautilus drag-and-drop lasso selection. Hold left mouse button and drag to select multiple items.
- **Local Disk Identification**: Improved local disk identification and labeling. Fetches volume labels (Linux) and intelligently identifies user folders (Home, Downloads, etc.) across all platforms. **Note**: This feature relies on the `core/disks` command (introduced in Rclone v1.74) and requires an updated Rclone binary to function correctly.
- **Rclone Archive Integration**: Full support for `rclone archive` operations within the Nautilus file browser.
  - **Archive Creation**: Dedicated modal for creating archives with support for all Rclone-compatible formats (`zip`, `tar`, `tar.gz`, `tar.bz2`, `tar.xz`, `tar.zst`, `tar.br`, `tar.sz`, `tar.mz`, `tar.lz`, `tar.lz4`).
  - **Archive Listing**: Structured tabular view of archive contents with size, date, and folder/file icons.
  - **Archive Extraction**: One-click extraction support for remote and local archives.
- **Rclone Cat Fallback**: Implemented a robust fallback mechanism for file viewing. If direct filesystem access fails (due to permissions or platform limitations), the app now uses `rclone cat` via the RC API to retrieve content. Supports both `local-asset://` and headless `/stream` endpoints.
- While exporing the settings If backup encryption is enabled, show toggle for incluse the secret keys like rclone config passwords, or other secrets you've added.
- Implemented a offline page and PWA support for headless mode.
- Serve web template added (Beta). Needs some tweeks and polish.

### Changed
- **Unified Monitoring System**: Replaced multiple independent background monitors with a single, smarter polling system. The app now uses significantly fewer resources while providing faster and more responsive status updates.
  - System status, mount state, serve state, and engine health are now all checked in a single request instead of four separate ones.
  - Static information like rclone version and process ID is cached once at startup instead of being re-fetched continuously.
  - Polling speed automatically adapts: faster updates when jobs are running, slower when idle, and pauses when the app is hidden.
  - Job progress monitoring is also batched into fewer requests for better performance during transfers.
- Allow update support for remote rclone instances. Manual restart needed on remote rclone instance.
- change rclone binary location to direct binary path.
- Remove the batch upload limit from the Nautilus drag-and-drop feature (Headless mode only). App now upload the files on the temp folder of the remote instance after starting to upload to final destination. After the upload finishes, it will remove the files from the temp folder.
- Fixed the background management on flatpak. It will now use the D-Bus Background portal instead of the manual method. Reported Tauri bug: https://github.com/tauri-apps/plugins-workspace/issues/3166

### Fixed
- **Audio Cover Support**: Enhanced audio cover extraction with support for FLAC and multiple other formats. Optimized image loading by moving to a native streaming architecture that allows browsers to decode images directly, improving both performance and memory usage across Desktop and Headless modes. Maybe future I can use this for tha thumbnail view of images and any other things too.
- **Detailed Error Reporting**: The file viewer now displays actual rclone error messages (e.g., "File is being used by another process") instead of a generic "Not Found" error, providing better diagnostic information to the user.
- **Drag and Drop**: Fix internal and external drag and drop problems in nautilus both windows and macOS.

## [v0.2.4] - 2026-04-14
### Added
- Detailed Remote Card variant added. Its can be enabled from layout editor.
- **Nautilus**: Added external OS drag-into-app file upload support. Users can now drag files and folders from their OS file manager directly into the Nautilus file browser. Folder structure is preserved with recursive directory creation. Supports both Tauri desktop and headless HTTP modes.
- **Tray**: Added "Open File Browser" menu item in tray. It will open the file browser in a new window.
- **Language**: Added Simplified Chinese language support. (Thanks to @why25!)
- **Nautilus**: Added "spring-loaded folder" behavior. Dragging an item and hovering over a folder, breadcrumb, tab, or sidebar item for 1sec will automatically open/navigate to it.
- Readd the Json Editor for rclone fields. (Now it is optional with toggle button. Not like before v0.1.5). This one more user friendly. Now you can add or edit the custom flags from there too.
- Legacy config directories for docker users.
- **Core**: Added support for generic Rclone Environment Variables. Users can now specify arbitrary environment variables (e.g., `RCLONE_NO_UPDATE_MODTIME=true`) directly in the UI. This provides a flexible solution for FUSE compatibility and other rclone-specific configurations.
 - **Remote Config**: Show direct OAuth URL in remote creation/editing flows with a compact copy button; preserve the OAuth helper URL during remote configuration so users can open or copy the link.
- **Security**: Added support for `RCLONE_MANAGER_SECRET`, `RCLONE_MANAGER_SECRET_PATH`, and `RCLONE_MANAGER_SECRET_FILE` environment variables for managing `rcman` encrypted credentials. These serve as fallbacks when the OS keyring is unavailable or malfunctioning. If no secret is provided via environment variables and the keyring is inaccessible, credentials will be stored in-memory and lost upon application restart.
- **Job Detail**: Introduced a job detail view modal, allowing users to inspect granular operation details directly by selecting a job from the list in the General tab.
- **Settings**: Added `max_upload_batch_size` setting to the General tab. This setting controls the maximum size of a batch of files uploaded from the local computer in a single request. Only available on headless mode.
- **Translation**: Added missing rclone provider translations.

### Changed
- **Nautilus**: Replaced Angular CDK drag-and-drop with native HTML5 Drag and Drop API for file and folder operations. This provides a more responsive, system-native feel. (Note: CDK remains active for tab reordering).
- **Nautilus**: Improved split view drag UX. The active pane now automatically switches when hovering over the other panel during a drag operation.
- Small design changes across the app.
- Package-manager builds (Flatpak, deb, rpm, Arch, portable, container) no longer hide the Updates tab. The app still checks for new versions and notifies you.
- **Nautilus**: Nautilus file browser now supports multiple windows. You can open multiple Nautilus windows for different remotes or paths. Each window is independent and has its own state but they share the same app instance and configuration. You can open a new Nautilus window from the tray menu, right-clicking a folder or remote to open on new window, or dragging a tab to the desktop to open it in a new window.

### Fixed
- **Nautilus**: Prevented invalid drag-and-drop operations, such as dropping a file into its current directory or dropping a folder onto itself.
- **Nautilus**: Prevented spring-opening a folder that is currently being dragged.
- **Tray**: Fully feature-gated tray implementation; `tray` code is excluded. Preventing tray-related imports/logic in Docker builds where tray is not needed.
- Buggy and non-performant AppImage release files are fixed. Now they works properly on all Linux distributions.
- **Mount**: Fixed a bug that prevented mounting multiple profiles or instances of the same remote at different mount points.
- **Serve**: Fixed a UI issue where the listening address appeared as "undefined" for default profiles.
- **Core**: Removed restrictive duplicate checks in mount and serve operations to allow running multiple instances with unique configurations (e.g., different profiles or ports).
- **File Viewer**: Fixed the download functionality in headless web mode by implementing browser-native downloads. Remote files can now be downloaded to the local computer in both desktop and web environments.
- **Core**: Bunch of scheduler tasks fixes.
- **Core**: Fixed the issue where the app was not able to update rclone and app on headless mode.
- **FileSystem**: Fixed a bug in headless mode where selecting a local directory or file would return a relative path instead of an absolute one.

### Know Issues
- Tauri asset protocols has a bug that causes media streaming to not work properly on linux webview2gtk. So this mean videos and music files not gonna work on linux systems. But it works on headless systems. Track https://github.com/tauri-apps/tauri/issues/3725 for updates on this issue. 


## [v0.2.3] - 2026-03-17

### Warning
- On v0.2.2 release we added the `obscure` argument to the rclone remote generation process. This means that the passwords and api keys will be encrypted in the rclone config file. If you have remotes like `crypt` or similar to required keys, you need to re-create or update them. Otherwise keys will not be encrypted. (#90)

### Added
- Windows version of headless builds now available.
- Homebrew tap for macOS added.
- Restrict the 'sensitive' datas which mapped by rclone.
- Runtime Remote profile settings added. Now you can set the remote specific settings on runtime instead of the change it from the config file. It will be applied to runtime and does not change the rclone config file. You can set it from the remote details view. Note THAT! These settings saved the normal remote settings. So these are not saved on the keyring or encrypted like rclone config passwords or auth password setting on the Backend Management Dialog. So be careful when you set these settings.

### Changed
- Custom date time picker replaced with the native date time picker on angular material.
- Dependencies updated due to security vulnerabilities.

### Fixed
- App UI now update properly after values changed.
- RPM dependencies fixed.
- CLI `tray` argument fixed.

## [v0.2.2] - 2026-03-11

### Warning
- While this in this release we added the `obscure` argument to the rclone remote generation process. This means that the passwords and api keys will be encrypted in the rclone config file. If you have remotes like `crypt` or similar to required keys, you need to re-create or update them. Otherwise keys will not be encrypted. (#90)

### Added
- **Language**: Added Spanish language support. (Thanks to @dikler!)
- **Tray**: Added visual task indicator to system tray icon when transfers are active. (Resolves #61).
- **CLI**: Added `--data-dir`, `--cache-dir`, and `--logs-dir` flags for custom directory overrides.
- **Docker**: Added `RCLONE_MANAGER_DATA_DIR`, `RCLONE_MANAGER_CACHE_DIR`, and `RCLONE_MANAGER_LOG_DIR` environment variables for native path overrides.
- **Paths**: Implemented platform-native log directory resolution (Cache directory on Linux/Windows, Logs directory on macOS).
- Nautilus Component: Allow the edit text based files. Using rclone rc operations/uploadfile to save.
- Nautilus Component: Added delete, move and copy operations support.
- Nautilus Component: Added vertical split mode support.
- Nautilus Component: Added cover image display support for audio files.
- Some cloud providers icons added to the app.

### Changed
- **Core**: Replaced Tauri's integrated protocols with custom OS-aware protocol schemas (`http://rclone.localhost` / `http://local-asset.localhost` for Windows WebView2, and `rclone://` / `local-asset://` for Unix WebKit) to fix media streaming display bugs.
- **CLI**: Structurally reorganized command-line arguments into `GeneralArgs` and `HeadlessArgs` for better maintainability and build-mode awareness.
- **Build**: Optimized headless build by strictly feature-gating desktop-only plugins (`dialog`, `shell`, `window-state`).
- **Tray**: Optimized performance of tray unmount and browse actions by eliminating global config lookups.
- **Docker**: Rclone binary no longer bundled in the image. Downloaded at first startup to a persistent volume.
- **Docker**: Added `PUID` and `PGID` environment variable support for user/group mapping.
- **Docker**: Entrypoint extracted to standalone `entrypoint.sh` with `gosu` privilege dropping.
- **Docker**: Simplified volume layout (`/data` and `/config`).
- **Environment**: Use Zoneless Change Detection and CodeMirror instead of Syntax Highlighting.

### Fixed
- Fixed bug where remotes requiring sensitive fields like passwords or API keys (e.g., Filen) failed to create via UI due to being sent in plain text instead of an obscured format to the rclone RC API. (Fixed #128)
- Sensitive fields are now accept the paste. (Fixed #129)
- Blury icons fixed. Icon provider change to Google Material Icons.
- Reorder tauri plugins (Cause of startup crash).
- Remove the global shortcut handler from tauri. (Fixed #117)
- Fixed directory size calculation in the File Viewer returning the disk root size instead of the selected subfolder size.
- Fixed shifted icons across the app.

## [v0.2.1] - 2026-02-05

### Added
- **Job Group Management**: Jobs are now automatically organized by remote name and profile name (e.g., all sync operations for "gdrive" with "default" profile are grouped together named "sync/Google Drive/default"). This makes it easier to:
  - View stats per remote instead of all mixed together  
  - Stop all running jobs for a specific remote at once
  - Track and manage operations on a per-remote basis
- rclone rc core/du added. When remote mounted its gonna show inside the `Mount Control` accordion. Its calculate the disk usage from local mount point.
- Added more notifications.
- Added new nautilus icons from Morewaita icon theme. Repo: https://github.com/somepaulo/MoreWaita

### Changed
- When memory optimization is enabled, app only reopen fron tray icon. Not from the desktop entry or shortcuts (Including command line).

### Fixed
- When update the rclone , app now checking the preconfigured path is writable or not. If not, app will use the default config path.
- Fixed the containerized version for path handling.
- Other small fixes and improvements.

## [v0.2.0] - 2026-02-02

### Added
- **Settings Management Library (rcman)**: Extracted and refactored the internal settings management system into a standalone, reusable Rust library called [rcman](https://github.com/Zarestia-Dev/rcman). This provides schema-based configuration, backup/restore, secret storage, and a derive macro for automatic schema generation. The app now uses rcman as an external dependency.
- Nautilus Component: Added dot and other text files preview support. Now you can preview the content of dot and other text files.
- Nautilus Component: Added markdown preview support. Now you can preview the content of markdown files.
- Nautilus Component: Added code highlight support. Now you can preview the content of code files with syntax highlighting.
- Nautilus Component: Added bulk hash calculation support. Now you can calculate the hash of multiple files inside a directory.
- Multiple backend support added. Now you can connect multiple and remote rclone instances via a single app. Remote config unlock supported (via rc config/unlock). Path change support added to (via rc config/setpath).
- Multiple profile support added for backends. Every backend has a own remote settings profile. Also supported the export and import.
- Multiple language support added. Now you can change the language of the app. Needs community help for translations.
- Log file support added (both app and rclone logs). You can manage the log settings from configuration modal (Log file location cannot be changed on rclone. I think rclone has problem on that. Rclone version 1.72.1 :/).
- Modals now transforms to bottom sheet on mobile devices. Like how it works on gnome. Basic SCSS trick but looks more native.
- Window state persistence support added. Now the app remembers the window size on close and restores it on next launch.
- Added support for additional rclone flags. Users can now configure and pass custom flags to rclone commands through the settings. Some rclone flags are reserved and cannot be used (App prevent these flags to use in the settings). 
- Rclone garbage collector added. You can run the garbage collector from the About Modal -> About Rclone -> Memory.
- Rclone cache cleaner added (Remote backend caches). You can run the cache cleaner from the About Modal -> About Rclone -> Backend Cache. App also automatically cleans the cache when remote updated or deleted.
 


### Changed
- Removed legacy integrated settings manager in favor of the new rcman library
- Mount plugin detector and installer improved. Dynamic checks for the latest plugin version for installation.
- Terminal remote support removed. App can handle the all remote operations.
- UI simplified and modernized.
- Allow tray icon on headless mode to.
- Headless mode improvements.

### Fixed
- Broken theme setting fixed. Now it correctly applies the theme.
- On headless mode cannot open the local files (Access denied error). Now it fixed.

## [v0.1.9] - 2025-12-20

### Warning
- Since multiple profiles support, the old profiles are automatically migrated to the new profile system. But before the update, please backup your old profiles. If there is a any problem with the new profile system, you can restore your old profiles from the backup and app try the re-migration to the new profile system.

### Added
- Multiple profiles support added for all operations (Sync, Copy, Move, Bisync, Mount, Serve). Now you can create multiple profiles for each operation and run them separately. Also operation UI has been changed to show profiles. User can configure it from the detailed remote setup modal. User also can select the shared settings and also add a multiple profiles for shared settings to. Quick Remote Access only works with default profile (When you start a action, it uses the default profile).
- Added special Flatpak autostart entry for Flatpak version. Now it creates a desktop entry for Flatpak version of the app. This entry is not handled by Tauri. (Fixed #63)
- Nautilus Component: Added hash calculation support for files. Now you can calculate the hash of a file and copy it to clipboard on the properties dialog.
- Nautilus Component: Added public link generation support for files and directories. If remote supports public link generation, it will be available in the properties dialog.
- Nautilus Component: Enabled download button for remote files. Now you can download remote files to your local machine.
- Debugging page added on `About Modal`. Click the app logo 5 times in 2 seconds to open the debugging page.

### Changed
- On linux remove the rclone to required dependencies when installing via deb or rpm packages. Because app handle the rclone binary installation and update itself correctly.  
- Encrypted export not required standalone 7zip binary anymore. Changed to sevenz-rust crate. Not break the old encrypted exports.
- On tray icon when remote not mounted, it shows the Browse (In App). Basically it opens the RClone Manager's `Nautilus` with that remote.
- Angular and Angular Material updated to v21 and other dependencies updated to latest stable versions.
- Small design changes on `Quick Remote Modal`.

### Fixed
- Remote configuration step provider selection fixed. Now it correctly filters the provider-specific fields when Provider selected. (issue #59 and #1)
- Broken reduce animations fixed. (issue #60)
- Links openning in the about modal fixed. Now it opens the links in the default browser.

## [v0.1.8] - 2025-11-06
### Added
- Developer Setting: Memory Optimization (Destroy Window on Close). Added a new experimental option in Developer Settings that destroys the main window instead of hiding it when closed. This significantly reduces background RAM usage. On Linux, this also actively cleans up lingering WebKit "zombie" processes to prevent memory leaks over long sessions. On MacOS, this not so effective because MacOS version dont use a lot of memory for background processes. But its useful linux and windows.
- Nautius file manager component added for file browsing. This new file manager component provides a more native and integrated file browsing experience within the app, leveraging Nautilus' capabilities. Currently, it is not supports all features like copy, move, delete, etc. They will be added in future updates. Also support the preview for images, text files and pdf files.
- `marked` dependency added for markdown rendering in the About modal. This allows us to display formatted release notes fetched from GitHub in a user-friendly manner.
- Support for local path navigation on the remote config. User can now navigate to local paths when configuring remotes that use local file systems.
- Added Flatpak detection and warning banner. If the app is running as a Flatpak, a warning banner will be displayed to inform the user about permission limitations. The banner can be dismissed and will not show again once dismissed.
- VFS Control Panel added to mount and serve pages. Now you can manage VFS instances directly from the app. You can view the status of VFS instances, control their behavior and monitor their queues.

### Changed
- Charts removed from sync, copy, move and bisync activity panels. Also chartjs dependency removed from the project to reduce the bundle size.
- Remote Logs Modal design and functionality improvements.
- Export Modal design and functionality improvements.
- Dashboard General Overview panel design and functionality improvements. Now it supports layout customization.
- App update now support the restart app. Also ask windows users to before updating the app because windows need to close the app to update it.

### Fixed
- Windows bad looking scrollbars fixed. Now it uses Fluent Overlay scrollbars on Windows for a better look and feel. Also not pushes the content when they appear.


## [v0.1.7] - 2025-11-14
### Added
- Added schedule support for sync, copy, move, and bisync operations. You can now schedule these operations to run at specific times or intervals using a cron-like syntax. You can find the scheduling options in the remote sync operation settings. (Supports detailed cron expressions. Example `15,45 8-18/2 * 1,11 1-5`: Every 2 hours at minutes 15 and 45 between 8 AM and 6 PM on Mondays and Fridays in January and November)
- New time picker module added for better clock time selection.
- Rclone Serve support added. You can now start and stop rclone serve commands. The serve status is displayed in the sidebar for easy access. You can find the serve options in the Serve Tab. Serve configurations (vfs, backend and filter) separated from the other configurations.

### Changed
- Backup and Restore system has been completely redesigned and rewritten for better reliability and performance. Old backup files are not compatible with the new system. Please create a new backup after updating to this version.
- A lot of Rust backend refactoring and optimizations have been made for better performance and maintainability.

### Fixed
- Critical fix for process management. Now the app correctly find own rclone processes via ports.

## [v0.1.6] - 2025-11-02
### Added
- Added `Whats New` to the About modal when a new version exists. It shows the new features and changes in the new version. It fetches the release notes from GitHub releases for app. For rclone, it shows the release notes from the rclone website.
### Changed
- Optimized the **Preferences Modal** with improved settings management, enhanced form handling, and a new reset-to-defaults function.
- Refactored the **Dashboard** and **Security Settings** components for improved code structure and readability, including minor UI enhancements.
- Enhanced the **Repair Sheet**: The password repair step now also allows you to change the `rclone.conf` file path, giving you more control during recovery.

### Fixed
- Fixed a critical bug where job-specific settings (like `mount` parameters or `bisync` filters) were not being saved or applied correctly.
- Resolved several issues in the remote editing modal, including bugs related to path parsing and cloning remotes.
- Fixed an issue where the `rclone.conf` file would remain locked after setting or changing the config password. The app now handles this automatically without requiring an engine restart.

## [v0.1.5] - 2025-10-30
### Added
- Added a Backend Settings modal. You can now set the backend options globally for all remotes. If you wants to override the backend options for a specific remote, you can do it in the remote settings. (e.g. mount options, vfs options, etc.). Also added the export and import feature for the backend settings on export modal.
- New Backend flag support for remotes. You can now set backend flags for remotes in the remote settings. This will be applied to all operations for that remote.
- Added Filter options support for mounts. You can now set filter options for mounts in the remote settings. This will be applied to the mount operation for that remote.
- Added system theme detection support. You can now set the theme to system in the settings. It will automatically change the theme based on the system theme.
- Interactive mode toggle added to Quick Add Remote modal to. Now you can enable or disable the interactive mode for remotes that require additional configuration steps (like iCloud, OneDrive, etc.). By default, it is enabled for those remotes.
- Quick Add Remote modal design has been improved for better user experience and usability.

### Changed
- Password Manager modal has been removed. Now the password manager is integrated into the Backend Settings modal. You can manage your passwords in the Backend Settings modal.
- Some npm and cargo dependencies have been updated to their latest versions.
- Detailed Remote Modal UI and behavior has been improved for better user experience and usability. Also its now filters the displayed fields based on the provider type of the remote (e.g., S3 specific fields for AWS or Alibaba Cloud providers not show the all provider fields anymore. Only relevant fields are displayed).
- Removed the json editor for remote adding and editing. Now only the form-based configuration is available for better user experience and usability.

### Fixed
- Fixed an issue where the RClone Manager Logo was not displayed correctly in the app.
- When one modal opens, disable the open other modals via shortcuts or other ways (Unlimited modal opening). This include the Onboard state too. (This not include the dialog modals like delete confirmation, etc.)
- Strip `RulesOpt.` prefix from rule fields before sending to rclone (e.g. `RulesOpt.ExcludeFrom` -> `ExcludeFrom`), which fixes issues where rclone ignored prefixed field names.
- Fixed an issue where the remotes not showing correctly in the tray menu.
- Fixed terminal window flash on Windows (brief terminal/console window appearing) when starting the app or running rclone operations.



## [0.1.4] - 2025-10-13
### Added
- Added a rclone beta update checker support. It will check for the latest beta version of rclone and notify the user if a new beta version is available. (Default Stable channel is selected. You can change it in the About modal > About Rclone section.)

### Changed
- Removed the rclone update modal and update badge. Now the update status is shown in the About modal > About Rclone section.

### Fixed
- Fixed a crash on Linux systems without NetworkManager by adding graceful error handling for metered network checks.


## [0.1.3-beta] - 2025-09-30
### Warning
- In this version, app identifier has been changed from `com.rclone-manager.app` to `com.rclone.manager` because of potential conflicts with MacOS application bundle extension. If you are updating from a previous version, please uninstall the old version first to avoid any conflicts. This change is necessary to ensure proper functionality and avoid issues with application recognition on MacOS. We apologize for any inconvenience this may cause and appreciate your understanding. You can export your configuration via the export feature before uninstalling the old version.

### Added
- **Auto-update support** using Tauri's built-in updater plugin. The application can now check for updates and install them with user permission. Additionally, users can install a previous version if it appears in the update section—this is typically offered as a fallback if a newer version has issues. Also with the new update system, bug fixes and improvements can be delivered more frequently (You're not waiting a 3 months anymore :D).

- Support for ARM architecture (Linux and Windows). The application can now run on ARM-based systems, such as Raspberry Pi and ARM-based Windows devices.

- Native console support for the native terminal. You can now open the remote configuration in the native terminal by clicking the "Remote Terminal" button in the top left add button. It will use the preferred terminal app from the settings. Also, you can set the preferred terminal app in the settings.

- **Encrypted configuration file support**: Added comprehensive support for rclone encrypted configuration files.
  - Automatic detection of encrypted config files
  - Secure password storage using system keyring/credential store
  - Encrypt/decrypt configuration operations

- Implemented the `bisync` and `move` operations for remotes.
  - Bisync: This operation synchronizes two remotes in both directions, ensuring that changes made in either remote are reflected in the other.
  - Move: This operation moves files from one remote to another, effectively transferring data without leaving duplicates.
- Added other configs for operations. (e.g. mountType, createEmptySrcDirs etc.)
- Added the `mountType` option for the mount type selection. It can be set to `mount`, `mount2`, or `NfsMount`. This types comes from the Rclone API. Default is `mount` (API handle this automatically).

- Added primary action selection - choose up to 3 preferred actions (mount/sync/copy/etc.) per remote for quick access and overview visibility. You can select and deselect actions in the remote general details view. This also affects the tray menu.

- Added interactive config support to Detailed Remote Modal. So we can make the post remote configuration. (Like Microsoft OneDrive)

### Changed
- Updated the Angular version to the latest stable version. Version 20.3.0

### Need Fix
- After engine restart, need the apply the startup settings again. (e.g. config file path, bw limit, etc.) (All Fixed)
- Remote updates not working properly. When you update a some settings to default, it does not update the remote. I know whats the problem. (Fixed)

## [beta-0.1.2] - 2025-07-15
### Added
- General tab added.
- Remote Clone feature added. Under the remote detail ellipsis button (Clones a remote with settings to new remote.).
- Rclone pid watcher feature added with instant stop Rclone process functionality. Also listens for changes in the rclone process state and updates the UI accordingly. You can find it in `About RClone Manager > About Rclone`  (I see the core/pid rcd command and I want to make something for it. IDK why but I did it.)
- Detecting the metered connection and showing a warning banner (Linux needed Network Manager. Its `nmcli` command is used to check for metered connections). Not supported on macOS because it does not support metered network detection (For now, it is only show the warning banner.).
- Watcher for mounted remotes added. It will automatically unmount the remote if it is not mounted anymore. It will also update the UI accordingly (5 seconds interval). You can also force check the mounted remotes by this Shortcut: Ctrl + Shift + M.
- Linting and formatting scripts added for the frontend and backend. It uses ESLint, Prettier, Clippy, and Rustfmt.
- Rclone update check feature added. It will check for the latest version of Rclone. Under the `About RClone Manager > About Rclone` section, you can find the update status and the update button.
- Rclone binary location selection feature added. You can select the Rclone binary location in the settings, onboard and the repair sheet. It will be used for the Rclone operations. If you don't select it, it will use the default location.

### Changed
- UI design has been improved.
- Mount path selection not forced to select a path from the file browser anymore. You can also type the path manually but it will be validated. Also added support for AllowNonEmpty option in the mount step. This allows you to mount a remote to a non-empty folder if its true.
- Onboarding process has been improved.
- Frontend and backend services have been refactored to use a more modular approach.


## [beta-0.1.1] - 2025-04-06
### Added
- MacOS support added
- Single instance support added
- MacOS mount plugin installer support implemented
- Remote root path selection added (That will be active after remote added)
- Remote Operations added: Sync and Copy  feature added (Syncs or copies remote with local folder, remote with remote or local with remote (if you want to copy local to local its working too. Idk why you would do that but it works))
- Bandwidth limit feature added (Limits the bandwidth for remote operations)
- Support for custom rclone config file location added
- Restrict visibility of the some tokens in the UI (like client secret, access token, etc.). It can be configured in the settings. (default is enabled)

### Fixed
- In the tray icon, the "Show App" option now correctly opens the app window. (Fixed)
- Rclone Configuration file is now correctly exported and imported.
- Fixed the issue where the application would not close when it could not find the rclone binary file.

### Changed
- Updated the cargo dependencies to the latest versions.
- Updated the npm dependencies to the latest versions.

## [beta-0.1.0] - 2024-12-05
### Added
- Added a new feature to manage remotes with a user-friendly interface.
- GTK-themed Angular frontend
- Tauri backend
- Basic remote management (add/edit/delete)
- Exporting and importing configurations
- Mounting and unmounting remotes
- File browser for mounted remotes
- OAuth support for OAuth2 providers
- VFS options
- Tray icon support
- Light/dark mode
- Cross-platform (Linux and Windows-ready, macOS coming soon)
