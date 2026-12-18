'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { formatById, formats } = require('./catalog');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SHARED_CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'electron-builder.base.json'), 'utf8'));

function mergeConfig(target, source) {
  const result = { ...target };
  for (const [key, value] of Object.entries(source)) {
    const bothObjects = value && typeof value === 'object' && !Array.isArray(value) &&
      result[key] && typeof result[key] === 'object' && !Array.isArray(result[key]);
    result[key] = bothObjects ? mergeConfig(result[key], value) : value;
  }
  return result;
}

function resolveBuildPlan(id) {
  const format = formatById(id);
  if (!format) {
    throw new Error(`unknown format ${JSON.stringify(id)}; expected ${formats.map(item => item.id).join(', ')}`);
  }
  if (format.build.state !== 'enabled') {
    throw new Error(`${format.name} builds are paused in distribution/formats/${format.id}/format.json`);
  }
  if (format.id === 'aur' && format.build.engine === 'makepkg') {
    return { format };
  }
  if (format.build.engine !== 'electron-builder') {
    throw new Error(`${format.name} uses ${format.build.engine}; it is not supported by the Electron Builder runner`);
  }
  if (!['linux', 'windows'].includes(format.build.platform) || typeof format.build.target !== 'string' ||
      typeof format.build.config !== 'string') {
    throw new Error(`${format.name} has an incomplete Electron Builder target definition`);
  }

  const formatDirectory = path.join(__dirname, 'formats', format.id);
  const configPath = path.resolve(formatDirectory, format.build.config);
  if (!configPath.startsWith(`${formatDirectory}${path.sep}`)) {
    throw new Error(`${format.name} builder config must stay inside its format module`);
  }
  const formatConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const config = mergeConfig(SHARED_CONFIG, formatConfig);
  const platformKey = format.build.platform === 'linux' ? 'linux' : 'win';
  config[platformKey] = { ...(config[platformKey] || {}), target: format.build.target };

  return { format, platform: format.build.platform, config };
}

function runAurBuild({ root = PROJECT_ROOT, scratchParent = path.join(os.homedir(), '.cache'), spawn = spawnSync } = {}) {
  resolveBuildPlan('aur');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const srcinfo = fs.readFileSync(path.join(root, 'packaging/aur/.SRCINFO'), 'utf8');
  const versions = [...srcinfo.matchAll(/^\s*pkgver = (\S+)\s*$/gm)].map(match => match[1]);
  const releases = [...srcinfo.matchAll(/^\s*pkgrel = (\S+)\s*$/gm)].map(match => match[1]);
  if (!/^\d+\.\d+\.\d+$/.test(version) || versions.length !== 1 || versions[0] !== version ||
      releases.length !== 1 || !/^[1-9]\d*(?:\.\d+)?$/.test(releases[0])) {
    throw new Error('AUR .SRCINFO version or release does not match package.json');
  }
  const filename = `droppedneedle-desktop-bin-${version}-${releases[0]}-x86_64.pkg.tar.zst`;
  const destination = path.join(root, 'dist/aur', filename);
  if (fs.existsSync(destination)) throw new Error(`AUR artifact already exists: ${destination}`);
  const scratch = fs.mkdtempSync(path.join(scratchParent, 'droppedneedle-aur-'));
  for (const [source, name] of [
    ['packaging/aur/PKGBUILD', 'PKGBUILD'],
    ['packaging/aur/droppedneedle-desktop.desktop', 'droppedneedle-desktop.desktop'],
    ['LICENSE', 'LICENSE']
  ]) {
    fs.copyFileSync(path.join(root, source), path.join(scratch, name), fs.constants.COPYFILE_EXCL);
  }
  const appimageName = `DroppedNeedle-Desktop-${version}.AppImage`;
  const appimage = path.join(root, 'dist', appimageName);
  if (fs.existsSync(appimage)) {
    fs.copyFileSync(appimage, path.join(scratch, appimageName), fs.constants.COPYFILE_EXCL);
  }
  const metadata = spawn('distrobox', [
    'enter', '--no-tty', 'archbox', '--', 'makepkg', '--printsrcinfo'
  ], { cwd: scratch, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (metadata.error || metadata.status !== 0 || metadata.stdout !== srcinfo) {
    throw new Error(`AUR .SRCINFO does not match PKGBUILD in ${scratch}`);
  }
  const result = spawn('distrobox', [
    'enter', '--no-tty', 'archbox', '--', 'makepkg', '--noconfirm', '--config', '/etc/makepkg.conf'
  ], { cwd: scratch, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    throw new Error(`AUR makepkg failed in ${scratch}: ${result.error?.message || `exit ${result.status}`}`);
  }
  const candidate = path.join(scratch, filename);
  if (!fs.lstatSync(candidate).isFile()) throw new Error(`invalid AUR artifact: ${candidate}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(candidate, destination, fs.constants.COPYFILE_EXCL);
  console.log(`AUR artifact: ${destination}\nAUR build files retained: ${scratch}`);
}

async function runBuild(id) {
  const plan = resolveBuildPlan(id);
  if (plan.format.id === 'aur') return runAurBuild();
  const { build, Platform } = require('electron-builder');
  const platform = plan.platform === 'linux' ? Platform.LINUX : Platform.WINDOWS;
  return build({
    projectDir: PROJECT_ROOT,
    targets: platform.createTarget(),
    config: plan.config,
    publish: 'never'
  });
}

async function main(args = process.argv.slice(2)) {
  if (args.length !== 1) {
    console.error('usage: node distribution/build.js <format-id>');
    return 2;
  }
  try {
    await runBuild(args[0]);
    return 0;
  } catch (error) {
    console.error(`distribution build: ${error.message}`);
    return 1;
  }
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; });
}

module.exports = { main, mergeConfig, resolveBuildPlan, runAurBuild, runBuild };
