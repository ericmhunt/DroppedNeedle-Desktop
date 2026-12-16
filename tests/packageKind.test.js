const { test } = require('node:test');
const assert = require('node:assert/strict');
const { detectPackageKind } = require('../packageKind');

// Injected fakes keep the tests independent of the host (for example, /.flatpak-info exists in Flatpak sandboxes).
const NO_FILES = () => false;
const NO_PACMAN = () => [];

function detect(overrides = {}) {
  return detectPackageKind({
    isPackaged: true,
    platform: 'linux',
    env: {},
    fileExists: NO_FILES,
    listDirectory: NO_PACMAN,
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

test('Flatpak runs are PAK from either marker', () => {
  assert.equal(detect({ env: { FLATPAK_ID: 'io.github.ericmhunt.droppedneedle_desktop' } }), 'PAK');
  assert.equal(detect({ fileExists: path => path === '/.flatpak-info' }), 'PAK');
});

test('deb installs are DEB when the dpkg file list exists', () => {
  const fileExists = path => path === '/var/lib/dpkg/info/droppedneedle-desktop.list';
  assert.equal(detect({ fileExists }), 'DEB');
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
