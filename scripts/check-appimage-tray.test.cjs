const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

function checkAppImage(t, libraries) {
  const appdir = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-tray-'));
  t.after(() => fs.rmSync(appdir, { recursive: true, force: true }));
  const libdir = path.join(appdir, 'usr', 'lib');
  fs.mkdirSync(libdir, { recursive: true });
  for (const library of libraries) {
    fs.writeFileSync(path.join(libdir, library), '');
  }
  return spawnSync(process.execPath, [path.join(__dirname, 'check-appimage-tray.cjs'), appdir], {
    encoding: 'utf8',
  });
}

test('accepts an AppImage with the Ayatana tray library and both dependencies', t => {
  const result = checkAppImage(t, [
    'libayatana-appindicator3.so.1',
    'libayatana-ido3-0.4.so.0',
    'libayatana-indicator3.so.7',
  ]);
  assert.equal(result.status, 0, result.stderr);
});

test('rejects an AppImage that would load AppIndicator from the host', t => {
  const result = checkAppImage(t, []);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /libayatana-appindicator3\.so\.1/);
});

test('rejects an AppImage that would load an Ayatana dependency from the host', t => {
  const result = checkAppImage(t, ['libayatana-appindicator3.so.1', 'libayatana-indicator3.so.7']);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /libayatana-ido3-0\.4\.so\.0/);
});
