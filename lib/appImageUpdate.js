const crypto = require('node:crypto');
const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const APPIMAGE_EXTENSION = /\.appimage$/i;
const APPIMAGE_RUNTIME_VARIABLES = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD'];
// The helper waits for this process to release the single-instance lock before swapping files.
const OLD_PROCESS_WAIT_ATTEMPTS = 240;
// An error exit this soon after launch means the new build is treated as broken and the previous image is restored.
const ROLLBACK_WINDOW_SECONDS = 20;

// Runs after this process exits. The new image replaces the old one only after the old process is gone,
// because the single-instance lock would otherwise hand the launch to the exiting process.
const INSTALL_HELPER_SCRIPT = `
old_pid=$1
target=$2
staged=$3
backup=$4
attempts=0
while kill -0 "$old_pid" 2>/dev/null; do
  attempts=$((attempts + 1))
  if [ "$attempts" -gt ${OLD_PROCESS_WAIT_ATTEMPTS} ]; then
    rm -f "$staged"
    "$target" >/dev/null 2>&1 &
    exit 1
  fi
  sleep 0.5
done
if ! mv -f "$target" "$backup"; then
  rm -f "$staged"
  "$target" >/dev/null 2>&1 &
  exit 1
fi
if ! mv -f "$staged" "$target"; then
  mv -f "$backup" "$target"
  rm -f "$staged"
  "$target" >/dev/null 2>&1 &
  exit 1
fi
started=$(date +%s)
"$target" >/dev/null 2>&1
status=$?
if [ "$status" -ne 0 ] && [ $(( $(date +%s) - started )) -lt ${ROLLBACK_WINDOW_SECONDS} ]; then
  mv -f "$backup" "$target"
  "$target" >/dev/null 2>&1 &
  exit 1
fi
rm -f "$backup"
`;

// A unique name per install means the helper never overwrites a backup left behind by an interrupted update.
function previousAppImagePath(appImagePath, token) {
  return path.join(path.dirname(appImagePath), `.${path.basename(appImagePath)}.${token}.previous`);
}

function resolveAppImagePath({ isPackaged, platform, env }) {
  if (!isPackaged || platform !== 'linux' || !env.APPIMAGE) return null;
  return path.resolve(env.APPIMAGE);
}

// The AppImage runtime exports variables that point into its own mount, which disappears when this process exits.
function createRelaunchEnvironment(environment) {
  const result = { ...environment };
  for (const name of APPIMAGE_RUNTIME_VARIABLES) delete result[name];

  const mountDirectory = environment.APPDIR;
  if (mountDirectory) {
    for (const name of ['PATH', 'LD_LIBRARY_PATH']) {
      if (!result[name]) continue;
      const kept = result[name].split(':').filter(entry =>
        entry && entry !== mountDirectory && !entry.startsWith(`${mountDirectory}/`)
      );
      if (kept.length) result[name] = kept.join(':');
      else delete result[name];
    }
  }
  return result;
}

function releaseFileName(url) {
  try {
    return path.posix.basename(decodeURIComponent(url));
  } catch {
    return null;
  }
}

// Mirrors the metadata lookup electron-updater uses, so the staged copy is checked against the published SHA-512.
function findAppImageSha512(updateInfo, downloadedPath) {
  const downloadedName = path.basename(downloadedPath);
  const candidates = [
    ...(Array.isArray(updateInfo.files) ? updateInfo.files : []),
    { url: updateInfo.path, sha512: updateInfo.sha512 }
  ];
  const match = candidates.find(file =>
    typeof file?.url === 'string' &&
    APPIMAGE_EXTENSION.test(file.url) &&
    releaseFileName(file.url) === downloadedName
  );
  return typeof match?.sha512 === 'string' ? match.sha512 : null;
}

function hashFileSha512(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    fs.createReadStream(filePath)
      .on('error', reject)
      .on('data', chunk => hash.update(chunk))
      .on('end', () => resolve(hash.digest('base64')));
  });
}

// The copy lives beside the installed AppImage so the final swap is a same-filesystem rename.
async function stageAppImage({ downloadedPath, appImagePath, expectedSha512 }) {
  const directory = path.dirname(appImagePath);
  await fsPromises.access(directory, fs.constants.W_OK);

  const stagedPath = path.join(
    directory,
    `.${path.basename(appImagePath)}.${crypto.randomBytes(6).toString('hex')}.staged`
  );
  try {
    await fsPromises.copyFile(downloadedPath, stagedPath);
    if (await hashFileSha512(stagedPath) !== expectedSha512) {
      throw new Error('The downloaded update failed checksum verification.');
    }
    await fsPromises.chmod(stagedPath, 0o755);
  } catch (error) {
    await fsPromises.rm(stagedPath, { force: true });
    throw error;
  }
  return stagedPath;
}

function spawnInstallHelper({ processId, targetPath, stagedPath, backupPath, environment }) {
  const child = spawn('/bin/sh', [
    '-c',
    INSTALL_HELPER_SCRIPT,
    'droppedneedle-update',
    String(processId),
    targetPath,
    stagedPath,
    backupPath
  ], {
    detached: true,
    stdio: 'ignore',
    env: createRelaunchEnvironment(environment)
  });
  child.on('error', error => console.error('Unable to start the application update helper:', error));
  if (!child.pid) throw new Error('Unable to start the application update helper.');
  child.unref();
}

function installFailureMessage(error) {
  if (['EACCES', 'EPERM', 'EROFS'].includes(error?.code)) {
    return 'The folder containing this AppImage is not writable. Move the AppImage to a writable folder or download the update from GitHub.';
  }
  return 'Unable to install the update. The current version is unchanged.';
}

const BUSY_STATUSES = new Set(['checking', 'downloading', 'downloaded', 'installing']);

// The service owns the AppImage update state machine. electron-updater only downloads files; installation is
// performed by the helper above so the user chooses the moment the app closes.
function createAppImageUpdateService({
  appImagePath,
  loadUpdater,
  processId,
  quitApp,
  environment,
  publish = () => {},
  spawnInstaller = spawnInstallHelper
}) {
  let state = {
    supported: Boolean(appImagePath),
    status: appImagePath ? 'idle' : 'unsupported',
    version: null,
    percent: null,
    error: null
  };
  let updater = null;
  let availableUpdate = null;
  let downloadedUpdate = null;

  function getState() {
    return { ...state };
  }

  function setState(changes) {
    state = { ...state, ...changes };
    publish(getState());
  }

  function getUpdater() {
    if (updater) return updater;
    updater = loadUpdater();
    // Downloads and installation must both wait for an explicit user action.
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.on('download-progress', progress => {
      const percent = Math.round(progress.percent);
      if (state.status === 'downloading' && percent !== state.percent) setState({ percent });
    });
    updater.on('error', error => console.error('Application updater error:', error));
    return updater;
  }

  async function checkForUpdate() {
    if (!state.supported || BUSY_STATUSES.has(state.status)) return getState();

    availableUpdate = null;
    setState({ status: 'checking', version: null, percent: null, error: null });
    try {
      const result = await getUpdater().checkForUpdates();
      if (!result) throw new Error('The updater is inactive for this AppImage.');
      if (result.isUpdateAvailable) {
        availableUpdate = result.updateInfo;
        setState({ status: 'available', version: result.updateInfo.version });
      } else {
        setState({ status: 'up-to-date' });
      }
    } catch (error) {
      console.error('Unable to check for application updates:', error);
      setState({ status: 'error', error: 'Unable to check for updates' });
    }
    return getState();
  }

  async function downloadUpdate() {
    if (state.status !== 'available' || !availableUpdate) return getState();

    setState({ status: 'downloading', percent: 0, error: null });
    try {
      const files = await getUpdater().downloadUpdate();
      const downloadedPath = Array.isArray(files) ? files[0] : null;
      const sha512 = downloadedPath ? findAppImageSha512(availableUpdate, downloadedPath) : null;
      if (!sha512) throw new Error('The downloaded update does not match its published metadata.');

      downloadedUpdate = { path: downloadedPath, sha512 };
      setState({ status: 'downloaded', percent: 100 });
    } catch (error) {
      console.error('Unable to download the application update:', error);
      setState({ status: 'available', percent: null, error: 'Unable to download the update' });
    }
    return getState();
  }

  async function installUpdate() {
    if (state.status !== 'downloaded' || !downloadedUpdate) return getState();

    setState({ status: 'installing', error: null });
    let stagedPath = null;
    try {
      stagedPath = await stageAppImage({
        downloadedPath: downloadedUpdate.path,
        appImagePath,
        expectedSha512: downloadedUpdate.sha512
      });
      spawnInstaller({
        processId,
        targetPath: appImagePath,
        stagedPath,
        backupPath: previousAppImagePath(appImagePath, crypto.randomBytes(6).toString('hex')),
        environment
      });
    } catch (error) {
      if (stagedPath) await fsPromises.rm(stagedPath, { force: true }).catch(() => {});
      console.error('Unable to install the application update:', error);
      setState({ status: 'downloaded', error: installFailureMessage(error) });
      return getState();
    }

    quitApp();
    return getState();
  }

  return {
    getState,
    checkForUpdate,
    downloadUpdate,
    installUpdate
  };
}

module.exports = {
  INSTALL_HELPER_SCRIPT,
  createAppImageUpdateService,
  createRelaunchEnvironment,
  findAppImageSha512,
  previousAppImagePath,
  resolveAppImagePath,
  stageAppImage
};
