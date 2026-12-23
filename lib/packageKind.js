const fs = require('fs');
const { spawnSync } = require('node:child_process');

const DEB_PACKAGE_LIST = '/var/lib/dpkg/info/droppedneedle-desktop.list';
const PACMAN_LOCAL_DB = '/var/lib/pacman/local';
const RPM_PACKAGE_NAME = 'droppedneedle-desktop';
// pacman names installed package directories `<name>-<pkgver>-<pkgrel>`; pkgver and pkgrel contain no hyphens.
// The optional `-bin` covers the prebuilt AUR package name.
const PACMAN_PACKAGE_DIR = /^droppedneedle-desktop(-bin)?-[^-]+-[^-]+$/;

function hasPacmanPackage(listDirectory) {
  try {
    return listDirectory(PACMAN_LOCAL_DB).some(name => PACMAN_PACKAGE_DIR.test(name));
  } catch (error) {
    return false;
  }
}

function hasRpmPackage(run = spawnSync) {
  try {
    const result = run('rpm', ['-q', '--quiet', RPM_PACKAGE_NAME], { stdio: 'ignore' });
    return !result.error && result.status === 0;
  } catch (error) {
    return false;
  }
}

// Development runs and unrecognized layouts return null so the launcher shows only the version.
function detectPackageKind({
  isPackaged,
  platform,
  env,
  fileExists = fs.existsSync,
  listDirectory = fs.readdirSync,
  rpmInstalled = hasRpmPackage
}) {
  if (!isPackaged) return null;
  if (platform === 'win32') return 'exe';
  if (env.APPIMAGE) return 'app';
  if (fileExists(DEB_PACKAGE_LIST)) return 'deb';
  if (rpmInstalled()) return 'rpm';
  if (hasPacmanPackage(listDirectory)) return 'aur';
  return null;
}

module.exports = { detectPackageKind, hasRpmPackage };
