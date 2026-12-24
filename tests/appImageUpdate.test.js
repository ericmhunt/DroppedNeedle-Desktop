const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter, once } = require('node:events');
const { spawn } = require('node:child_process');
const {
  INSTALL_HELPER_SCRIPT,
  createAppImageUpdateService,
  createRelaunchEnvironment,
  findAppImageSha512,
  previousAppImagePath,
  resolveAppImagePath,
  stageAppImage
} = require('../lib/appImageUpdate');

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
const isLinux = process.platform === 'linux';
const APPIMAGE_NAME = 'DroppedNeedle-1.7.2-x86_64.AppImage';

function sha512(buffer) {
  return crypto.createHash('sha512').update(buffer).digest('base64');
}

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-appimage-update-'));
  t.after(() => {
    fs.chmodSync(dir, 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for the condition.');
}

test('AppImage replacement is limited to packaged Linux AppImage launches', () => {
  const env = { APPIMAGE: '/opt/DroppedNeedle.AppImage' };
  assert.equal(resolveAppImagePath({ isPackaged: true, platform: 'linux', env }), '/opt/DroppedNeedle.AppImage');
  assert.equal(resolveAppImagePath({ isPackaged: false, platform: 'linux', env }), null);
  assert.equal(resolveAppImagePath({ isPackaged: true, platform: 'win32', env }), null);
  assert.equal(resolveAppImagePath({ isPackaged: true, platform: 'linux', env: {} }), null);
});

test('relaunch environment drops AppImage runtime variables and mount-only search paths', () => {
  const env = {
    HOME: '/home/user',
    APPIMAGE: '/opt/DroppedNeedle.AppImage',
    APPDIR: '/tmp/.mount_DroppedA',
    ARGV0: 'DroppedNeedle',
    OWD: '/home/user',
    PATH: '/tmp/.mount_DroppedA/usr/bin:/usr/bin:/bin',
    LD_LIBRARY_PATH: '/tmp/.mount_DroppedA/usr/lib:/tmp/.mount_DroppedA'
  };
  assert.deepEqual(createRelaunchEnvironment(env), { HOME: '/home/user', PATH: '/usr/bin:/bin' });
  assert.equal(env.APPIMAGE, '/opt/DroppedNeedle.AppImage');
});

test('checksum lookup matches the downloaded AppImage name, including encoded metadata URLs', () => {
  const info = {
    version: '1.7.2',
    path: APPIMAGE_NAME,
    sha512: 'top-level',
    files: [
      { url: 'DroppedNeedle-1.7.2-arm64.AppImage', sha512: 'arm64' },
      { url: 'latest-linux.yml', sha512: 'not-an-image' },
      { url: 'DroppedNeedle%20Desktop-1.7.2.AppImage', sha512: 'encoded' }
    ]
  };
  assert.equal(findAppImageSha512(info, `/cache/${APPIMAGE_NAME}`), 'top-level');
  assert.equal(findAppImageSha512(info, '/cache/DroppedNeedle-1.7.2-arm64.AppImage'), 'arm64');
  assert.equal(findAppImageSha512(info, '/cache/DroppedNeedle Desktop-1.7.2.AppImage'), 'encoded');
  assert.equal(findAppImageSha512(info, '/cache/unrelated.AppImage'), null);
  assert.equal(findAppImageSha512(info, '/cache/latest-linux.yml'), null);
});

test('staging copies the download beside the installed AppImage after checksum verification', async t => {
  const dir = makeTempDir(t);
  const bytes = crypto.randomBytes(4096);
  const downloadedPath = path.join(dir, 'pending', APPIMAGE_NAME);
  fs.mkdirSync(path.dirname(downloadedPath));
  fs.writeFileSync(downloadedPath, bytes);
  const appImagePath = path.join(dir, 'DroppedNeedle.AppImage');
  fs.writeFileSync(appImagePath, 'installed');

  const stagedPath = await stageAppImage({ downloadedPath, appImagePath, expectedSha512: sha512(bytes) });

  assert.equal(path.dirname(stagedPath), dir);
  assert.match(path.basename(stagedPath), /^\.DroppedNeedle\.AppImage\.[0-9a-f]+\.staged$/);
  assert.deepEqual(fs.readFileSync(stagedPath), bytes);
  assert.equal(fs.statSync(stagedPath).mode & 0o777, 0o755);
  assert.equal(fs.readFileSync(appImagePath, 'utf8'), 'installed');
});

test('staging removes the copy when the checksum does not match', async t => {
  const dir = makeTempDir(t);
  const downloadedPath = path.join(dir, APPIMAGE_NAME);
  fs.writeFileSync(downloadedPath, 'tampered');
  const appImagePath = path.join(dir, 'DroppedNeedle.AppImage');
  fs.writeFileSync(appImagePath, 'installed');

  await assert.rejects(
    stageAppImage({ downloadedPath, appImagePath, expectedSha512: sha512(Buffer.from('expected')) }),
    /checksum verification/
  );
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.staged')), []);
});

test('staging reports unwritable install folders before copying', { skip: isRoot && 'root bypasses directory permissions' }, async t => {
  const dir = makeTempDir(t);
  const downloadedPath = path.join(dir, APPIMAGE_NAME);
  fs.writeFileSync(downloadedPath, 'download');
  const appImagePath = path.join(dir, 'DroppedNeedle.AppImage');
  fs.chmodSync(dir, 0o555);

  await assert.rejects(
    stageAppImage({ downloadedPath, appImagePath, expectedSha512: sha512(Buffer.from('download')) }),
    error => error.code === 'EACCES'
  );
});

function runInstallHelper({ processId, targetPath, stagedPath, backupPath }) {
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', [
      '-c', INSTALL_HELPER_SCRIPT, 'droppedneedle-update', String(processId), targetPath, stagedPath, backupPath
    ], {
      stdio: 'ignore',
      env: createRelaunchEnvironment({ PATH: process.env.PATH })
    });
    child.on('error', reject);
    child.on('exit', resolve);
  });
}

// Fake AppImages are shell scripts that append their label to a log, so the helper's swap and launch
// behavior can be observed without touching real build artifacts.
function writeFakeImage(filePath, { label, logPath, exitCode = 0 }) {
  fs.writeFileSync(filePath, `#!/bin/sh\necho ${label} >> '${logPath}'\nexit ${exitCode}\n`);
  fs.chmodSync(filePath, 0o755);
  return fs.readFileSync(filePath, 'utf8');
}

test('install helper waits for the old process, swaps the image, and removes the backup after a clean launch',
  { skip: !isLinux && 'the install helper uses /bin/sh on Linux' },
  async t => {
    const dir = makeTempDir(t);
    const logPath = path.join(dir, 'launches.log');
    const targetPath = path.join(dir, 'DroppedNeedle.AppImage');
    const stagedPath = path.join(dir, '.DroppedNeedle.AppImage.abc.staged');
    const backupPath = previousAppImagePath(targetPath, 'abc');
    const oldImage = writeFakeImage(targetPath, { label: 'old', logPath });
    const newImage = writeFakeImage(stagedPath, { label: 'new', logPath });

    const oldProcess = spawn('sleep', ['30'], { stdio: 'ignore' });
    t.after(() => oldProcess.kill());
    const helper = runInstallHelper({ processId: oldProcess.pid, targetPath, stagedPath, backupPath });

    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(fs.readFileSync(targetPath, 'utf8'), oldImage);
    assert.equal(fs.existsSync(stagedPath), true);

    oldProcess.kill();
    assert.equal(await helper, 0);
    assert.equal(fs.readFileSync(targetPath, 'utf8'), newImage);
    assert.equal(fs.existsSync(stagedPath), false);
    assert.equal(fs.existsSync(backupPath), false);
    assert.equal(fs.readFileSync(logPath, 'utf8'), 'new\n');
  });

test('install helper restores the previous image when the new build fails during startup',
  { skip: !isLinux && 'the install helper uses /bin/sh on Linux' },
  async t => {
    const dir = makeTempDir(t);
    const logPath = path.join(dir, 'launches.log');
    const targetPath = path.join(dir, 'DroppedNeedle.AppImage');
    const stagedPath = path.join(dir, '.DroppedNeedle.AppImage.abc.staged');
    const backupPath = previousAppImagePath(targetPath, 'abc');
    const oldImage = writeFakeImage(targetPath, { label: 'old', logPath });
    writeFakeImage(stagedPath, { label: 'broken', logPath, exitCode: 3 });

    const exited = spawn('true', [], { stdio: 'ignore' });
    await once(exited, 'exit');
    const code = await runInstallHelper({ processId: exited.pid, targetPath, stagedPath, backupPath });

    assert.equal(code, 1);
    assert.equal(fs.readFileSync(targetPath, 'utf8'), oldImage);
    assert.equal(fs.existsSync(stagedPath), false);
    assert.equal(fs.existsSync(backupPath), false);
    await waitFor(() => fs.existsSync(logPath) && fs.readFileSync(logPath, 'utf8') === 'broken\nold\n');
  });

function createFakeUpdater(t, {
  dir,
  bytes = crypto.randomBytes(2048),
  isUpdateAvailable = true,
  checkError = null,
  downloadError = null,
  progress = [25, 80],
  metadataSha512 = sha512(bytes)
} = {}) {
  const updater = new EventEmitter();
  const downloadedPath = path.join(dir, 'pending', APPIMAGE_NAME);
  const updateInfo = {
    version: '1.7.2',
    path: APPIMAGE_NAME,
    sha512: metadataSha512,
    files: [{ url: APPIMAGE_NAME, sha512: metadataSha512, size: bytes.length }]
  };
  updater.calls = [];
  updater.checkForUpdates = async () => {
    updater.calls.push('checkForUpdates');
    if (checkError) throw checkError;
    return { isUpdateAvailable, updateInfo };
  };
  updater.downloadUpdate = async () => {
    updater.calls.push('downloadUpdate');
    for (const percent of progress) updater.emit('download-progress', { percent });
    if (downloadError) throw downloadError;
    fs.mkdirSync(path.dirname(downloadedPath), { recursive: true });
    fs.writeFileSync(downloadedPath, bytes);
    return [downloadedPath];
  };
  // electron-updater's Linux install path unlinks the running AppImage, so the service must never reach it.
  updater.install = () => { throw new Error('The service must not call install().'); };
  updater.quitAndInstall = () => { throw new Error('The service must not call quitAndInstall().'); };
  return { updater, bytes, updateInfo };
}

function createService(t, { updater, appImagePath, spawnInstaller, quitApp, published = [], dir = makeTempDir(t) } = {}) {
  const installedPath = appImagePath || path.join(dir, 'DroppedNeedle.AppImage');
  if (!fs.existsSync(installedPath)) fs.writeFileSync(installedPath, 'installed');
  const calls = { spawned: [], quit: 0, order: [] };
  const service = createAppImageUpdateService({
    appImagePath: installedPath,
    loadUpdater: () => updater,
    processId: 4242,
    quitApp: quitApp || (() => { calls.quit += 1; calls.order.push('quit'); }),
    environment: { PATH: '/usr/bin' },
    publish: state => published.push(state),
    spawnInstaller: spawnInstaller || (args => { calls.spawned.push(args); calls.order.push('spawn'); })
  });
  return { service, installedPath, calls, published, dir };
}

test('unsupported formats never load the updater', async t => {
  let loads = 0;
  const service = createAppImageUpdateService({
    appImagePath: null,
    loadUpdater: () => { loads += 1; return new EventEmitter(); },
    processId: 1,
    quitApp: () => {},
    environment: {}
  });
  assert.equal((await service.checkForUpdate()).status, 'unsupported');
  assert.equal((await service.downloadUpdate()).status, 'unsupported');
  assert.equal((await service.installUpdate()).supported, false);
  assert.equal(loads, 0);
  makeTempDir(t);
});

test('checks report availability and configure electron-updater for explicit downloads only', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir });
  const { service, published } = createService(t, { updater, dir });

  const state = await service.checkForUpdate();

  assert.equal(state.status, 'available');
  assert.equal(state.version, '1.7.2');
  assert.deepEqual(published.map(entry => entry.status), ['checking', 'available']);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.deepEqual(updater.calls, ['checkForUpdates']);
});

test('checks report up-to-date builds and hide raw network failures', async t => {
  const dir = makeTempDir(t);
  const current = createFakeUpdater(t, { dir, isUpdateAvailable: false });
  const up = createService(t, { updater: current.updater, dir });
  assert.equal((await up.service.checkForUpdate()).status, 'up-to-date');

  const failing = createFakeUpdater(t, { dir, checkError: new Error('getaddrinfo ENOTFOUND github.com') });
  const failed = createService(t, { updater: failing.updater, dir: makeTempDir(t) });
  const state = await failed.service.checkForUpdate();
  assert.equal(state.status, 'error');
  assert.equal(state.error, 'Unable to check for updates');
  assert.doesNotMatch(JSON.stringify(failed.published), /ENOTFOUND/);
});

test('downloads publish progress and become installable only after metadata verification', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir });
  const { service, published } = createService(t, { updater, dir });
  await service.checkForUpdate();

  const state = await service.downloadUpdate();

  assert.equal(state.status, 'downloaded');
  assert.equal(state.percent, 100);
  assert.equal(state.error, null);
  assert.deepEqual(published.filter(entry => entry.status === 'downloading').map(entry => entry.percent), [0, 25, 80]);
  assert.deepEqual(updater.calls, ['checkForUpdates', 'downloadUpdate']);
  assert.equal((await service.checkForUpdate()).status, 'downloaded');
  assert.deepEqual(updater.calls, ['checkForUpdates', 'downloadUpdate']);
});

test('downloads without matching checksum metadata are never offered for installation', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir, metadataSha512: null });
  const { service, calls } = createService(t, { updater, dir });
  await service.checkForUpdate();

  const state = await service.downloadUpdate();

  assert.equal(state.status, 'available');
  assert.equal(state.error, 'Unable to download the update');
  assert.equal((await service.installUpdate()).status, 'available');
  assert.deepEqual(calls.spawned, []);
});

test('failed downloads return to available so the user can retry', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir, downloadError: new Error('socket hang up') });
  const { service } = createService(t, { updater, dir });
  await service.checkForUpdate();

  const state = await service.downloadUpdate();

  assert.equal(state.status, 'available');
  assert.equal(state.error, 'Unable to download the update');
});

test('installation stages a verified copy, starts the helper, and only then quits', async t => {
  const dir = makeTempDir(t);
  const { updater, bytes } = createFakeUpdater(t, { dir });
  const { service, installedPath, calls } = createService(t, { updater, dir });
  await service.checkForUpdate();
  await service.downloadUpdate();

  const state = await service.installUpdate();

  assert.equal(state.status, 'installing');
  assert.deepEqual(calls.order, ['spawn', 'quit']);
  assert.equal(calls.spawned.length, 1);
  const [installArgs] = calls.spawned;
  assert.equal(installArgs.processId, 4242);
  assert.equal(installArgs.targetPath, installedPath);
  assert.equal(path.dirname(installArgs.backupPath), dir);
  assert.equal(fs.existsSync(installArgs.backupPath), false);
  assert.equal(path.dirname(installArgs.stagedPath), dir);
  assert.deepEqual(fs.readFileSync(installArgs.stagedPath), bytes);
  assert.deepEqual(installArgs.environment, { PATH: '/usr/bin' });
});

test('checksum failures during staging keep the current version and the download available for retry', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir, metadataSha512: sha512(Buffer.from('other build')) });
  const { service, installedPath, calls } = createService(t, { updater, dir });
  await service.checkForUpdate();
  await service.downloadUpdate();

  const state = await service.installUpdate();

  assert.equal(state.status, 'downloaded');
  assert.equal(state.error, 'Unable to install the update. The current version is unchanged.');
  assert.deepEqual(calls.order, []);
  assert.equal(fs.readFileSync(installedPath, 'utf8'), 'installed');
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.staged')), []);
});

test('helper launch failures remove the staged copy and do not quit the running app', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir });
  const { service, calls } = createService(t, {
    updater,
    dir,
    spawnInstaller: () => { throw new Error('spawn /bin/sh EMFILE'); }
  });
  await service.checkForUpdate();
  await service.downloadUpdate();

  const state = await service.installUpdate();

  assert.equal(state.status, 'downloaded');
  assert.equal(state.error, 'Unable to install the update. The current version is unchanged.');
  assert.equal(calls.quit, 0);
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.staged')), []);
});

test('installation never reuses an existing backup file from an interrupted update', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir });
  const { service, installedPath, calls } = createService(t, { updater, dir });
  const staleBackup = previousAppImagePath(installedPath, 'stale');
  fs.writeFileSync(staleBackup, 'stale');
  await service.checkForUpdate();
  await service.downloadUpdate();

  await service.installUpdate();

  assert.notEqual(calls.spawned[0].backupPath, staleBackup);
  assert.equal(fs.readFileSync(staleBackup, 'utf8'), 'stale');
});

test('installation is unavailable until a verified download exists', async t => {
  const dir = makeTempDir(t);
  const { updater } = createFakeUpdater(t, { dir });
  const { service, calls } = createService(t, { updater, dir });
  await service.checkForUpdate();

  assert.equal((await service.installUpdate()).status, 'available');
  assert.deepEqual(calls.spawned, []);
  assert.equal(calls.quit, 0);
});
