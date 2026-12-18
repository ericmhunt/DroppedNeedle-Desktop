const { test } = require('node:test');
const assert = require('node:assert/strict');
const { detectPackageKind } = require('../packageKind');

// Injected fakes keep the tests independent of the host.
const NO_FILES = () => false;
const NO_PACMAN = () => [];
const NO_RPM = () => false;

function detect(overrides = {}) {
  return detectPackageKind({
    isPackaged: true,
    platform: 'linux',
    env: {},
    fileExists: NO_FILES,
    listDirectory: NO_PACMAN,
    rpmInstalled: NO_RPM,
    ...overrides
  });
}

test('development runs return no label', () => {
  assert.equal(detect({ isPackaged: false, platform: 'win32' }), null);
  assert.equal(detect({ isPackaged: false, env: { APPIMAGE: '/x.AppImage' } }), null);
});

test('packaged Windows runs are EXE without any file or environment marker', () => {
  assert.equal(detect({ platform: 'win32' }), 'EXE');
  assert.equal(detect({ platform: 'win32', env: { APPIMAGE: '/x.AppImage' } }), 'EXE');
});

test('AppImage runs are APP', () => {
  assert.equal(detect({ env: { APPIMAGE: '/x.AppImage' } }), 'APP');
});

test('deb installs are DEB when the dpkg file list exists', () => {
  const fileExists = path => path === '/var/lib/dpkg/info/droppedneedle-desktop.list';
  assert.equal(detect({ fileExists }), 'DEB');
});

test('RPM installs are RPM when the package query succeeds', () => {
  assert.equal(detect({ rpmInstalled: () => true }), 'RPM');
});

test('RPM package query failures fall back to no label', () => {
  const { hasRpmPackage } = require('../packageKind');
  assert.equal(hasRpmPackage(() => ({ status: 1 })), false);
  assert.equal(hasRpmPackage(() => { throw new Error('rpm unavailable'); }), false);
});

test('pacman installs are AUR for both package names', () => {
  assert.equal(detect({ listDirectory: () => ['droppedneedle-desktop-1.6.0-1'] }), 'AUR');
  assert.equal(detect({ listDirectory: () => ['droppedneedle-desktop-bin-1.6.0-1'] }), 'AUR');
});

test('unrelated pacman entries are ignored', () => {
  assert.equal(detect({ listDirectory: () => ['droppedneedle-desktop-foo', 'other-pkg-1.0-1'] }), null);
});

test('an unreadable pacman database falls back to no label', () => {
  const listDirectory = () => {
    throw new Error('ENOENT');
  };
  assert.equal(detect({ listDirectory }), null);
});

test('an unrecognized packaged layout returns no label', () => {
  assert.equal(detect(), null);
});

test('AppImage takes precedence over later checks', () => {
  const fileExists = () => true;
  assert.equal(detect({ env: { APPIMAGE: '/x.AppImage' }, fileExists }), 'APP');
});
