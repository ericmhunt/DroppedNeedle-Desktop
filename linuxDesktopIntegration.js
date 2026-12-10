const fs = require('fs');
const path = require('path');

const MANAGED_ENTRY_MARKER = 'X-DroppedNeedle-Managed=true';

function escapeDesktopValue(value) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

function quoteDesktopExecArg(value) {
  return `"${value
    .replace(/%/g, '%%')
    .replace(/([\\"`$])/g, '\\$1')}"`;
}

function writeAtomically(filePath, contents) {
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, contents, { mode: 0o644 });
  fs.chmodSync(temporaryPath, 0o644);
  fs.renameSync(temporaryPath, filePath);
}

function registerLinuxDesktopEntry({
  executablePath,
  dataHome,
  iconSource,
  desktopEntryId,
  displayName,
  description,
  execArguments = []
}) {
  if (!path.isAbsolute(executablePath) || !path.isAbsolute(dataHome)) {
    throw new Error('Executable and XDG data paths must be absolute.');
  }

  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(desktopEntryId)) {
    throw new Error('Invalid desktop entry ID.');
  }

  if (/[\0\r\n]/.test(executablePath)) {
    throw new Error('Executable path cannot contain line breaks.');
  }

  if (!Array.isArray(execArguments) || execArguments.some(argument => (
    typeof argument !== 'string' || /[\0\r\n]/.test(argument)
  ))) {
    throw new Error('Desktop entry arguments must be strings without line breaks.');
  }

  try {
    if (!fs.statSync(executablePath).isFile()) {
      return { registered: false, reason: 'invalid-executable' };
    }
    fs.accessSync(executablePath, fs.constants.X_OK);
  } catch {
    return { registered: false, reason: 'invalid-executable' };
  }

  const applicationsDirectory = path.join(dataHome, 'applications');
  const integrationDirectory = path.join(dataHome, 'droppedneedle-desktop');
  const desktopFilePath = path.join(
    applicationsDirectory,
    `${desktopEntryId}.desktop`
  );
  const iconPath = path.join(integrationDirectory, 'icon-square.png');
  let isManagedEntry = false;

  // Refresh only entries this helper owns; leave unrelated user launchers untouched.
  if (fs.existsSync(desktopFilePath)) {
    const existingEntry = fs.readFileSync(desktopFilePath, 'utf8');
    if (!existingEntry.includes(MANAGED_ENTRY_MARKER)) {
      return { registered: false, reason: 'existing-entry-not-managed' };
    }
    isManagedEntry = true;
  }

  if (!isManagedEntry && fs.existsSync(iconPath)) {
    return { registered: false, reason: 'existing-icon-not-managed' };
  }

  fs.mkdirSync(applicationsDirectory, { recursive: true, mode: 0o755 });
  fs.mkdirSync(integrationDirectory, { recursive: true, mode: 0o755 });
  writeAtomically(iconPath, fs.readFileSync(iconSource));

  const execCommand = [executablePath, ...execArguments]
    .map(quoteDesktopExecArg)
    .join(' ');
  const desktopEntry = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${escapeDesktopValue(displayName)}`,
    `Comment=${escapeDesktopValue(description)}`,
    `Exec=${execCommand}`,
    `Icon=${escapeDesktopValue(iconPath)}`,
    'Terminal=false',
    `StartupWMClass=${desktopEntryId}`,
    'Categories=Audio;AudioVideo;',
    MANAGED_ENTRY_MARKER,
    ''
  ].join('\n');

  writeAtomically(desktopFilePath, desktopEntry);
  return { registered: true, desktopFilePath, iconPath };
}

module.exports = { registerLinuxDesktopEntry };
