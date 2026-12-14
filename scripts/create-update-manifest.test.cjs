const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  createManifest,
  validateManifest,
  mergeCatalogs,
  publish,
  MANIFEST_NAME,
} = require('./create-update-manifest.cjs');
const input = {
  kind: 'server',
  target: 'linux-x86_64',
  version: '1.2.3',
  asset: 'rclone-manager-server-1.2.3-linux-x64.zip',
  bytes: Buffer.from('abc'),
  signature: 'signature\n',
};

test('manifest binds the signed artifact to product, version, size and hash', () => {
  const manifest = createManifest(input);
  assert.equal(manifest.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(manifest.size, 3);
  assert.equal(manifest.signature, 'signature');
  assert.equal(manifest.kind, 'server');
  assert.equal(manifest.version, '1.2.3');
});

test('signs the 32-bit Linux server files under their own target', () => {
  for (const [target, file] of [
    ['linux-i686', 'x86'],
    ['linux-armv7', 'armv7'],
    ['linux-armv6', 'armv6'],
  ]) {
    for (const [kind, ending] of [
      ['deb', '.deb'],
      ['rpm', '.rpm'],
      ['pacman', '.pkg.tar.zst'],
    ]) {
      const asset = `rclone-manager-server-1.2.3-linux-${file}${ending}`;
      const manifest = createManifest({ ...input, kind, target, asset });
      assert.equal(manifest.target, target);
      assert.equal(manifest.asset, asset);
      // The same file under a Windows target is refused.
      assert.throws(() =>
        createManifest({ ...input, kind, target: target.replace('linux', 'windows'), asset })
      );
    }
  }
});

test('rejects unsafe names, unsupported platforms, empty payloads and missing signatures', () => {
  for (const override of [
    { asset: '../app' },
    { asset: 'a/b' },
    { asset: '.app' },
    { kind: '../portable' },
    { target: 'linux-other' },
    { version: '../1.2.3' },
    { bytes: Buffer.alloc(0) },
    { signature: '' },
  ]) {
    assert.throws(() => createManifest({ ...input, ...override }));
  }
  assert.equal(createManifest({ ...input, version: '1.2.3-beta.1' }).version, '1.2.3-beta.1');
});

test('validates real manifest fields without a synthetic payload', () => {
  const manifest = createManifest(input);
  assert.equal(validateManifest(manifest), manifest);
  for (const override of [
    { unexpected: true },
    { version: null },
    { target: null },
    { asset: null },
    { size: '3' },
    { size: 0 },
    { size: 1.5 },
    { size: 512 * 1024 * 1024 + 1 },
    { sha256: 'A'.repeat(64) },
    { sha256: null },
    { signature: 123 },
    { signature: ' ' },
    { archive: {} },
  ])
    assert.throws(() => validateManifest({ ...manifest, ...override }));
  for (const field of Object.keys(manifest)) {
    const missing = { ...manifest };
    delete missing[field];
    assert.throws(() => validateManifest(missing));
  }
  assert.throws(() => validateManifest(null));
  assert.throws(() => validateManifest([]));
});

test('accepts Rust fixtures and rejects unknown catalog, entry, and archive fields', () => {
  const fixtures = path.join(__dirname, '../backend/core/src/services/updates/fixtures');
  const source = JSON.parse(fs.readFileSync(path.join(fixtures, 'portable-catalog.json'), 'utf8'));
  assert.equal(Object.keys(mergeCatalogs(source.version, [source]).entries).length, 3);
  for (const change of [
    c => {
      c.unexpected = true;
    },
    c => {
      Object.values(c.entries)[0].unexpected = true;
    },
    c => {
      const entry = Object.values(c.entries)[0];
      const manifest = JSON.parse(Buffer.from(entry.manifest, 'base64'));
      manifest.unexpected = true;
      entry.manifest = Buffer.from(JSON.stringify(manifest)).toString('base64');
    },
    c => {
      const entry = Object.values(c.entries)[0];
      const manifest = JSON.parse(Buffer.from(entry.manifest, 'base64'));
      manifest.archive.unexpected = true;
      entry.manifest = Buffer.from(JSON.stringify(manifest)).toString('base64');
    },
  ]) {
    const catalog = structuredClone(source);
    change(catalog);
    assert.throws(() => mergeCatalogs(source.version, [catalog]));
  }
  const manifest = JSON.parse(
    Buffer.from(source.entries['portable-macos-aarch64'].manifest, 'base64')
  );
  for (const binaryPath of [
    '',
    '../binary',
    'a\\b',
    'a\u0085b',
    '.app/Contents/MacOS/rclone-manager',
  ]) {
    assert.throws(() =>
      validateManifest({ ...manifest, archive: { ...manifest.archive, binaryPath } })
    );
  }
});

test('catalogs keep exactly the fields versions up to 0.3.7-beta.1 accept', () => {
  // Those versions reject any field they do not know and never update again.
  const fixtures = path.join(__dirname, '../backend/core/src/services/updates/fixtures');
  for (const file of ['portable-catalog.json', 'server-catalog.json', 'appimage-catalog.json']) {
    const catalog = JSON.parse(fs.readFileSync(path.join(fixtures, file), 'utf8'));
    assert.deepEqual(Object.keys(catalog).sort(), ['entries', 'schemaVersion', 'version']);
    for (const entry of Object.values(catalog.entries)) {
      assert.deepEqual(Object.keys(entry).sort(), ['manifest', 'signature']);
      const manifest = JSON.parse(Buffer.from(entry.manifest, 'base64'));
      const { archive, ...fields } = manifest;
      assert.deepEqual(Object.keys(fields).sort(), [
        'asset',
        'kind',
        'sha256',
        'signature',
        'size',
        'target',
        'version',
      ]);
      if (archive)
        assert.deepEqual(Object.keys(archive).sort(), [
          'binaryPath',
          'sha256',
          'signature',
          'size',
        ]);
    }
  }
});

test('server ZIP metadata accepts the shared catalog format and rejects unsafe or non-ZIP archives', () => {
  const fixtures = path.join(__dirname, '../backend/core/src/services/updates/fixtures');
  const source = JSON.parse(fs.readFileSync(path.join(fixtures, 'server-catalog.json'), 'utf8'));
  assert.equal(Object.keys(mergeCatalogs(source.version, [source]).entries).length, 3);
  const manifest = JSON.parse(
    Buffer.from(source.entries['server-macos-aarch64'].manifest, 'base64')
  );
  // Only portable macOS packages are app bundles; a server executable has no .app wrapper.
  assert.equal(validateManifest(manifest), manifest);
  for (const binaryPath of ['', '../rclone-manager-server', 'a\\b', 'dir//server', 'dir/']) {
    assert.throws(() =>
      validateManifest({ ...manifest, archive: { ...manifest.archive, binaryPath } })
    );
  }
  for (const override of [
    { asset: 'server-macos-aarch64-99.0.0' },
    { asset: 'server-macos-aarch64-99.0.0.tar.gz' },
    { kind: 'android' },
    { target: 'android-aarch64' },
  ])
    assert.throws(() => validateManifest({ ...manifest, ...override }));
});

function catalog(overrides = {}) {
  const manifest = createManifest({ ...input, ...overrides });
  return {
    schemaVersion: 1,
    version: manifest.version,
    entries: {
      [`${manifest.kind}-${manifest.target}`]: {
        manifest: Buffer.from(JSON.stringify(manifest, null, 2) + '\n').toString('base64'),
        signature: 'manifest-signature',
      },
    },
  };
}

test('merges products and architectures without changing signed bytes, and supports target rebuilds', () => {
  const portable = catalog({ kind: 'portable' });
  const android = catalog({ kind: 'android', target: 'android-aarch64' });
  const rebuilt = catalog({ kind: 'portable', bytes: Buffer.from('rebuilt') });
  const merged = mergeCatalogs('1.2.3', [
    portable,
    android,
    catalog({ target: 'linux-aarch64' }),
    rebuilt,
  ]);
  assert.equal(Object.keys(merged.entries).length, 3);
  assert.deepEqual(
    merged.entries['android-android-aarch64'],
    android.entries['android-android-aarch64']
  );
  assert.deepEqual(
    merged.entries['portable-linux-x86_64'],
    rebuilt.entries['portable-linux-x86_64']
  );
});

test('rejects wrong versions, malformed entries, mismatched targets and oversized catalogs', () => {
  const mutate = fn => {
    const value = catalog();
    fn(value);
    return value;
  };
  for (const invalid of [
    null,
    { ...catalog(), schemaVersion: 2 },
    { ...catalog(), version: '2.0.0' },
    { ...catalog(), entries: [] },
    mutate(c => {
      c.entries['server-linux-x86_64'].signature = '';
    }),
    mutate(c => {
      c.entries['server-linux-x86_64'].manifest = '%%%';
    }),
    mutate(c => {
      c.entries['portable-linux-x86_64'] = c.entries['server-linux-x86_64'];
    }),
    mutate(c => {
      c.entries['server-linux-x86_64'].signature = 'x'.repeat(65536);
    }),
  ])
    assert.throws(() => mergeCatalogs('1.2.3', [invalid]));
  assert.throws(() => mergeCatalogs('../version', []));
});

test('publishes multiple signed targets into one catalog without signature sidecars', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rcman-publish-test-'));
  const previousKey = process.env.TAURI_SIGNING_PRIVATE_KEY;
  const previousPassword = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
  try {
    const key = path.join(directory, 'test.key');
    const generated = spawnSync(process.execPath, [
      path.join(__dirname, 'tauri.cjs'),
      'signer',
      'generate',
      '-p',
      '',
      '-w',
      key,
    ]);
    assert.equal(generated.status, 0, generated.stderr?.toString());
    process.env.TAURI_SIGNING_PRIVATE_KEY = fs.readFileSync(key, 'utf8');
    process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '';
    const inputFile = path.join(directory, 'payload');
    const output = path.join(directory, 'output');
    fs.writeFileSync(inputFile, 'abc');
    // Portable and server updates are only published as ZIP archives.
    assert.throws(() => publish('server', 'linux', 'x86_64', '1.2.3', inputFile, output));
    assert.throws(() => publish('portable', 'linux', 'x86_64', '1.2.3', inputFile, output));
    // A release file is published under the name the workflow gave it.
    const apk = path.join(directory, 'rclone-manager-1.2.3-android-arm64.apk');
    fs.writeFileSync(apk, 'abc');
    const android = publish('android', 'android', 'aarch64', '1.2.3', apk, output);
    assert.equal(android.asset, 'rclone-manager-1.2.3-android-arm64.apk');
    assert.deepEqual(
      fs.readdirSync(output).sort(),
      [MANIFEST_NAME, 'rclone-manager-1.2.3-android-arm64.apk'].sort()
    );
    const merged = mergeCatalogs('1.2.3', [
      JSON.parse(fs.readFileSync(path.join(output, MANIFEST_NAME), 'utf8')),
    ]);
    assert.deepEqual(Object.keys(merged.entries), ['android-android-aarch64']);
    for (const entry of Object.values(merged.entries)) {
      assert.ok(entry.signature.length > 100);
      const manifest = JSON.parse(Buffer.from(entry.manifest, 'base64'));
      assert.equal(manifest.sha256, createManifest(input).sha256);
      assert.equal(fs.readFileSync(path.join(output, manifest.asset), 'utf8'), 'abc');
    }
    // Portable releases expose only ZIP packages; each signed record also binds its binary.
    const fixtures = path.join(__dirname, '../backend/core/src/services/updates/fixtures');
    const zipOutput = path.join(directory, 'zip-output');
    const payload = fs.readFileSync(path.join(fixtures, 'payload.txt'));
    fs.writeFileSync(inputFile, payload);
    for (const [os, arch, fileArch, member] of [
      ['windows', 'x86_64', 'x64', 'RCloneManager/RCloneManager.exe'],
      ['linux', 'x86_64', 'x64', 'RCloneManager/RCloneManager'],
      ['macos', 'aarch64', 'arm64', 'RClone Manager.app/Contents/MacOS/rclone-manager'],
    ]) {
      const archive = path.join(directory, `rclone-manager-portable-1.2.3-${os}-${fileArch}.zip`);
      fs.copyFileSync(path.join(fixtures, `portable-${os}-${arch}-99.0.0.zip`), archive);
      const manifest = publish(
        'portable',
        os,
        arch,
        '1.2.3',
        inputFile,
        zipOutput,
        archive,
        member
      );
      assert.equal(manifest.asset, path.basename(archive));
      assert.equal(manifest.size, payload.length);
      assert.equal(manifest.archive.binaryPath, member);
      assert.equal(manifest.archive.size, fs.statSync(archive).size);
      assert.ok(manifest.archive.signature.length > 100);
      assert.notEqual(manifest.signature, manifest.archive.signature);
    }
    assert.deepEqual(
      fs.readdirSync(zipOutput).sort(),
      [
        MANIFEST_NAME,
        'rclone-manager-portable-1.2.3-linux-x64.zip',
        'rclone-manager-portable-1.2.3-macos-arm64.zip',
        'rclone-manager-portable-1.2.3-windows-x64.zip',
      ].sort()
    );
    // Server releases use the same ZIP packaging around their single executable.
    const serverOutput = path.join(directory, 'server-output');
    for (const [os, arch, fileArch, member] of [
      ['windows', 'x86_64', 'x64', 'rclone-manager-server/rclone-manager-server.exe'],
      ['linux', 'x86_64', 'x64', 'rclone-manager-server/rclone-manager-server'],
      ['macos', 'aarch64', 'arm64', 'rclone-manager-server/rclone-manager-server'],
    ]) {
      const archive = path.join(directory, `rclone-manager-server-1.2.3-${os}-${fileArch}.zip`);
      fs.copyFileSync(path.join(fixtures, `server-${os}-${arch}-99.0.0.zip`), archive);
      const manifest = publish(
        'server',
        os,
        arch,
        '1.2.3',
        inputFile,
        serverOutput,
        archive,
        member
      );
      assert.equal(manifest.asset, path.basename(archive));
      assert.equal(manifest.size, payload.length);
      assert.equal(manifest.archive.binaryPath, member);
      assert.equal(manifest.archive.size, fs.statSync(archive).size);
      assert.notEqual(manifest.signature, manifest.archive.signature);
    }
    assert.deepEqual(
      fs.readdirSync(serverOutput).sort(),
      [
        MANIFEST_NAME,
        'rclone-manager-server-1.2.3-linux-x64.zip',
        'rclone-manager-server-1.2.3-macos-arm64.zip',
        'rclone-manager-server-1.2.3-windows-x64.zip',
      ].sort()
    );
    // The desktop app's macOS bundle is a ZIP like a portable one, under its own kind
    // so that both can share one release's catalog.
    const appOutput = path.join(directory, 'app-output');
    const appMember = 'RClone Manager.app/Contents/MacOS/rclone-manager';
    const appArchive = path.join(directory, 'rclone-manager-1.2.3-macos-arm64.app.zip');
    fs.copyFileSync(path.join(fixtures, 'portable-macos-aarch64-99.0.0.zip'), appArchive);
    const app = publish(
      'app',
      'macos',
      'aarch64',
      '1.2.3',
      inputFile,
      appOutput,
      appArchive,
      appMember
    );
    assert.equal(app.asset, 'rclone-manager-1.2.3-macos-arm64.app.zip');
    assert.equal(app.archive.binaryPath, appMember);
    assert.throws(() =>
      publish(
        'app',
        'macos',
        'aarch64',
        '1.2.3',
        inputFile,
        appOutput,
        appArchive,
        'rclone-manager'
      )
    );
    assert.throws(() => publish('app', 'macos', 'aarch64', '1.2.3', inputFile, appOutput));
    // An AppImage is published as one file, never archived.
    const appimageOutput = path.join(directory, 'appimage-output');
    const bundle = path.join(directory, 'rclone-manager-1.2.3-linux-x64.AppImage');
    fs.writeFileSync(bundle, payload);
    const appimage = publish('appimage', 'linux', 'x86_64', '1.2.3', bundle, appimageOutput);
    assert.equal(appimage.asset, 'rclone-manager-1.2.3-linux-x64.AppImage');
    assert.equal(appimage.kind, 'appimage');
    assert.equal(appimage.archive, undefined);
    const catalog = JSON.parse(fs.readFileSync(path.join(appimageOutput, MANIFEST_NAME), 'utf8'));
    assert.deepEqual(Object.keys(mergeCatalogs('1.2.3', [catalog]).entries), [
      'appimage-linux-x86_64',
    ]);
    assert.throws(() =>
      publish('appimage', 'linux', 'x86_64', '1.2.3', bundle, appimageOutput, bundle, 'a')
    );
    assert.throws(() => publish('appimage', 'macos', 'aarch64', '1.2.3', bundle, appimageOutput));
    assert.throws(() => publish('appimage', 'linux', 'x86_64', '1.2.3', inputFile, appimageOutput));
    // The server packages are signed under their own file names too.
    const packageOutput = path.join(directory, 'package-output');
    for (const [kind, os, name] of [
      ['deb', 'linux', 'rclone-manager-server-1.2.3-linux-x64.deb'],
      ['rpm', 'linux', 'rclone-manager-server-1.2.3-linux-x64.rpm'],
      ['pacman', 'linux', 'rclone-manager-server-1.2.3-linux-x64.pkg.tar.zst'],
      ['nsis', 'windows', 'rclone-manager-server-1.2.3-windows-x64-setup.exe'],
      ['msi', 'windows', 'rclone-manager-server-1.2.3-windows-x64.msi'],
    ]) {
      const file = path.join(directory, name);
      fs.writeFileSync(file, payload);
      const manifest = publish(kind, os, 'x86_64', '1.2.3', file, packageOutput);
      assert.equal(manifest.asset, name);
      assert.equal(manifest.archive, undefined);
      assert.throws(() => publish(kind, os, 'x86_64', '1.2.3', file, packageOutput, file, 'a'));
    }
    assert.deepEqual(
      Object.keys(
        mergeCatalogs('1.2.3', [
          JSON.parse(fs.readFileSync(path.join(packageOutput, MANIFEST_NAME), 'utf8')),
        ]).entries
      ).sort(),
      [
        'deb-linux-x86_64',
        'msi-windows-x86_64',
        'nsis-windows-x86_64',
        'pacman-linux-x86_64',
        'rpm-linux-x86_64',
      ]
    );
    // A package for another platform, or of another format, is refused.
    assert.throws(() => publish('deb', 'windows', 'x86_64', '1.2.3', bundle, packageOutput));
    const msi = path.join(packageOutput, 'rclone-manager-server-1.2.3-windows-x64.msi');
    assert.throws(() => publish('nsis', 'windows', 'x86_64', '1.2.3', msi, packageOutput));
    assert.throws(() => publish('msi', 'linux', 'x86_64', '1.2.3', msi, packageOutput));
  } finally {
    if (previousKey === undefined) delete process.env.TAURI_SIGNING_PRIVATE_KEY;
    else process.env.TAURI_SIGNING_PRIVATE_KEY = previousKey;
    if (previousPassword === undefined) delete process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
    else process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = previousPassword;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
