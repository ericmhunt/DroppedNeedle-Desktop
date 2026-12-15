const fs = require('fs');

const DEB_PACKAGE_LIST = '/var/lib/dpkg/info/droppedneedle-desktop.list';
const PACMAN_LOCAL_DB = '/var/lib/pacman/local';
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

// Development runs and unrecognized layouts return null so the launcher shows only the version.
function detectPackageKind({
  isPackaged,
  platform,
  env,
  fileExists = fs.existsSync,
  listDirectory = fs.readdirSync
}) {
  if (!isPackaged) return null;
  if (platform === 'win32') return 'EXE';
  if (env.APPIMAGE) return 'APP';
  if (env.FLATPAK_ID || fileExists('/.flatpak-info')) return 'PAK';
  if (fileExists(DEB_PACKAGE_LIST)) return 'DEB';
  if (hasPacmanPackage(listDirectory)) return 'AUR';
  return null;
}

module.exports = { detectPackageKind };
