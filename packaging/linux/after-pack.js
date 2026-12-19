const fs = require('fs');
const path = require('path');

const executableName = 'droppedneedle-desktop';
const electronBinaryName = `${executableName}-electron`;

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'linux') return;

  const executablePath = path.join(context.appOutDir, executableName);
  const electronBinaryPath = path.join(context.appOutDir, electronBinaryName);

  if (!fs.existsSync(executablePath)) {
    throw new Error(`Packaged Linux executable not found: ${executablePath}`);
  }

  fs.renameSync(executablePath, electronBinaryPath);

  const launcher = [
    // readlink -f resolves the /usr/bin symlink that the deb package creates.
    '#!/bin/sh',
    'set -eu',
    'APP_DIR=$(CDPATH= cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd)',
    'for arg in "$@"; do',
    '  case "$arg" in',
    '    --ozone-platform|--ozone-platform=*)',
    `      exec "$APP_DIR/${electronBinaryName}" "$@"`,
    '      ;;',
    '  esac',
    'done',
    'if [ -n "${WAYLAND_DISPLAY:-}" ]; then',
    '  case "${XDG_SESSION_TYPE:-}" in',
    '    wayland|"")',
    `      exec "$APP_DIR/${electronBinaryName}" --ozone-platform=wayland "$@"`,
    '      ;;',
    '  esac',
    'fi',
    'if [ -n "${DISPLAY:-}" ]; then',
    `  exec "$APP_DIR/${electronBinaryName}" --ozone-platform=x11 "$@"`,
    'fi',
    `exec "$APP_DIR/${electronBinaryName}" "$@"`,
    ''
  ].join('\n');

  fs.writeFileSync(executablePath, launcher, { mode: 0o755 });
  fs.chmodSync(executablePath, 0o755);
};
