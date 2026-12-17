'use strict';

const fs = require('node:fs');
const path = require('node:path');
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

async function runBuild(id) {
  const plan = resolveBuildPlan(id);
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

module.exports = { main, mergeConfig, resolveBuildPlan, runBuild };
