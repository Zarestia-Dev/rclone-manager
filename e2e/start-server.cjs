#!/usr/bin/env node
// Starts a real rclone-manager-server for the Playwright tests, with throwaway folders.
// Playwright runs this as its webServer and stops it when the tests finish.
//
// RCLONE_MANAGER_SERVER  server binary (default: backend/target/release/rclone-manager-server,
//                        built with the UI embedded: `npm run build:server`)
// E2E_PORT               port to listen on (default 18080)
// rclone must be on PATH (1.76.0 or newer).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const binary =
  process.env.RCLONE_MANAGER_SERVER ??
  path.join(root, 'backend', 'target', 'release', 'rclone-manager-server');
const port = process.env.E2E_PORT ?? '18080';

if (!fs.existsSync(binary)) {
  console.error(`Server binary not found: ${binary}. Run \`npm run build:server\` first.`);
  process.exit(1);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rclone-manager-e2e-'));
const dir = name => {
  const p = path.join(home, name);
  fs.mkdirSync(p, { recursive: true });
  return p;
};
const data = dir('data');
const config = dir('config');
// The file browser opens in Home, so give it the same few files on every run.
const userHome = dir('home');
for (const folder of ['Documents', 'Pictures']) dir(path.join('home', folder));
fs.writeFileSync(path.join(userHome, 'notes.txt'), 'rclone-manager e2e\n');
fs.writeFileSync(path.join(userHome, 'Documents', 'report.txt'), 'quarterly\n');

// Two remotes so the main view and the file browser have something to show.
fs.writeFileSync(
  path.join(config, 'rclone.conf'),
  `[demo-local]\ntype = local\n\n[demo-alias]\ntype = alias\nremote = ${path.join(userHome, 'Documents')}\n`
);
// Start past onboarding; the onboarding test turns it back on through the API. Tia's tips come up by
// themselves, so they are off except in the test about them.
fs.writeFileSync(
  path.join(data, 'settings.json'),
  JSON.stringify({ core: { completed_onboarding: true }, general: { mascot_talk: 'problems' } })
);

const server = spawn(binary, ['--port', port], {
  stdio: 'inherit',
  env: {
    ...process.env,
    HOME: userHome,
    XDG_CONFIG_HOME: dir('xdg-config'),
    XDG_DATA_HOME: dir('xdg-data'),
    RCLONE_CONFIG: path.join(config, 'rclone.conf'),
    RCLONE_MANAGER_HOST: '127.0.0.1',
    RCLONE_MANAGER_DATA_DIR: data,
    RCLONE_MANAGER_CACHE_DIR: dir('cache'),
    RCLONE_MANAGER_LOG_DIR: dir('logs'),
  },
});

const cleanup = () => fs.rmSync(home, { recursive: true, force: true });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal));
}
server.on('exit', code => {
  cleanup();
  process.exit(code ?? 0);
});
