const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { registerLinuxDesktopEntry } = require('../lib/linuxDesktopIntegration');

const RUNTIME_ICON = path.join(__dirname, '..', 'assets', 'icon-square.png');
const ENTRY_ID = 'io.github.ericmhunt.droppedneedle-desktop';

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-linux-entry-'));
  const executablePath = path.join(root, 'DroppedNeedle.AppImage');
  fs.writeFileSync(executablePath, '#!/bin/sh\n', { mode: 0o755 });
  fs.chmodSync(executablePath, 0o755);
  return { root, executablePath, dataHome: path.join(root, 'data') };
}

function register(sandbox, overrides = {}) {
  return registerLinuxDesktopEntry({
    executablePath: sandbox.executablePath,
    dataHome: sandbox.dataHome,
    iconSource: RUNTIME_ICON,
    desktopEntryId: ENTRY_ID,
    displayName: 'DroppedNeedle Desktop',
    description: 'DroppedNeedle desktop music client',
    ...overrides
  });
}

function pngSize(filePath) {
  const header = fs.readFileSync(filePath).subarray(0, 24);
  assert.equal(header.subarray(1, 4).toString('ascii'), 'PNG');
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

test('the runtime launcher icon is a standard 256 px square', () => {
  assert.deepEqual(pngSize(RUNTIME_ICON), { width: 256, height: 256 });
});

test('a new registration writes a managed entry and copies the icon', () => {
  const sandbox = makeSandbox();
  try {
    const result = register(sandbox);
    assert.equal(result.registered, true);

    const entry = fs.readFileSync(result.desktopFilePath, 'utf8');
    assert.match(entry, /^Name=DroppedNeedle Desktop$/m);
    assert.match(entry, /^X-DroppedNeedle-Managed=true$/m);
    assert.ok(entry.includes(`Icon=${result.iconPath}`));
    assert.ok(path.isAbsolute(result.iconPath));
    assert.deepEqual(
      fs.readFileSync(result.iconPath),
      fs.readFileSync(RUNTIME_ICON)
    );
  } finally {
    fs.rmSync(sandbox.root, { recursive: true, force: true });
  }
});

test('an existing managed entry is refreshed', () => {
  const sandbox = makeSandbox();
  try {
    assert.equal(register(sandbox).registered, true);
    assert.equal(register(sandbox, { displayName: 'Renamed' }).registered, true);
    const entry = fs.readFileSync(
      path.join(sandbox.dataHome, 'applications', `${ENTRY_ID}.desktop`),
      'utf8'
    );
    assert.match(entry, /^Name=Renamed$/m);
  } finally {
    fs.rmSync(sandbox.root, { recursive: true, force: true });
  }
});

test('an unmanaged launcher with the same ID is left untouched', () => {
  const sandbox = makeSandbox();
  try {
    const applications = path.join(sandbox.dataHome, 'applications');
    fs.mkdirSync(applications, { recursive: true });
    const userEntry = path.join(applications, `${ENTRY_ID}.desktop`);
    fs.writeFileSync(userEntry, '[Desktop Entry]\nName=User Launcher\n');

    assert.deepEqual(register(sandbox), {
      registered: false,
      reason: 'existing-entry-not-managed'
    });
    assert.equal(fs.readFileSync(userEntry, 'utf8'), '[Desktop Entry]\nName=User Launcher\n');
  } finally {
    fs.rmSync(sandbox.root, { recursive: true, force: true });
  }
});

test('a relative executable path is rejected', () => {
  const sandbox = makeSandbox();
  try {
    assert.throws(
      () => register(sandbox, { executablePath: 'DroppedNeedle.AppImage' }),
      /must be absolute/
    );
  } finally {
    fs.rmSync(sandbox.root, { recursive: true, force: true });
  }
});
