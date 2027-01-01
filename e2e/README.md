# Browser accessibility tests

Playwright tests that load the whole app in Chromium, against the real `rclone-manager-server`. They catch what the unit tests (jsdom, one component at a time) can't: focus moving between dialogs and menus, keys inside CDK overlays, and a shared component change that renames controls across a screen.

## Run them

```bash
npm run build:server   # builds the UI and embeds it in the server
npm run test:e2e
```

rclone 1.76.0 or newer must be on `PATH`. `start-server.cjs` starts the server on port 18080 with throwaway folders: a fixed Home (`Documents/`, `Pictures/`, `notes.txt`), two remotes (`demo-local`, `demo-alias`) and onboarding already done. Your own settings and `rclone.conf` aren't touched.

To test UI changes without rebuilding the server, run `npm run dev:server` and point the tests at it:

```bash
E2E_BASE_URL=http://127.0.0.1:1420 npm run test:e2e
```

That server uses your own settings, so start it with an empty profile when the snapshots must match.

## What they check

- **`screens.e2e.ts`**: an accessibility snapshot of the main view, Preferences, Keyboard Shortcuts, Add New Remote and the file browser. Snapshots are in `__snapshots__/` as YAML: roles, names and states.
- **`keyboard.e2e.ts`**: what has focus after every key in four flows: opening and closing Preferences (from the app menu and with Ctrl+,), moving between the app menu's pages, and going through onboarding with Next and Back.

## The serve template

`serve-template.e2e.ts` covers the page rclone shows for HTTP and WebDAV serves and its rc listing (`backend/core/resources/serve-template.html`): changes reach the storage, each serve type and backend offers only what it allows, and previews work and never run what a file contains. It starts rclone itself and doesn't need the app, so it runs without building the server, as its own CI job (**Serve template (browser)**):

```bash
npm run test:template
```

## When a snapshot fails

The failure shows a diff of the tree. If the change was intended, accept it and commit the updated `.aria.yml` with your change:

```bash
npm run test:e2e -- --update-snapshots
```

Snapshots match by containment: a control that was renamed, removed or given another role fails the test, but a new control doesn't. Lines whose content changes from run to run are left out of the files on purpose (for example Add New Remote's provider suggestions, which depend on the rclone version); keep them out when you update a snapshot.

Playwright's snapshot doesn't skip `inert` content, which browsers hide from screen readers. That's why the onboarding test snapshots the active slide only.
