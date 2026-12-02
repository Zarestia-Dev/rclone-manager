const { statSync } = require('node:fs');
const path = require('node:path');

const libdir = path.join(process.argv[2], 'usr', 'lib');
const missing = [
  'libayatana-appindicator3.so.1',
  'libayatana-ido3-0.4.so.0',
  'libayatana-indicator3.so.7',
].filter(library => !statSync(path.join(libdir, library), { throwIfNoEntry: false })?.isFile());

if (missing.length) {
  console.error(`AppImage is missing bundled tray libraries: ${missing.join(', ')}`);
  process.exitCode = 1;
}
