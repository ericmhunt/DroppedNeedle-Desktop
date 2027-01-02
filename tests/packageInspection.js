'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');

const MAX_ASAR_HEADER = 16 * 1024 * 1024;
const MAX_ASAR_SIZE = 256 * 1024 * 1024;
const MAX_TAR_BYTES = 4 * 1024 * 1024 * 1024;
const MAX_TAR_ENTRIES = 250000;
const { formats: PACKAGE_FORMATS, formatById, releaseFormats, outputFiles, expandVersion } = require('../distribution/catalog');
const DEB_APP_DIR = 'opt/DroppedNeedle Desktop';
const DEB_ASAR_PATH = `${DEB_APP_DIR}/resources/app.asar`;
const DEB_DESKTOP_PATH = 'usr/share/applications/io.github.ericmhunt.droppedneedle-desktop.desktop';
const RPM_ASAR_PATH = DEB_ASAR_PATH;
const REQUIRED_APP_FILES = [
  'lib/discordPresence.js', 'lib/ipcSenders.js', 'lib/linuxDesktopIntegration.js', 'lib/serverLogin.js', 'lib/packageKind.js', 'lib/serverAuth.js',
  'main/ipc/index.js', 'main/ipc/app.js', 'main/ipc/appearance.js', 'main/ipc/discord.js', 'main/ipc/focusedPlay.js', 'main/ipc/player.js',
  'main/ipc/server.js', 'main/ipc/window.js', 'main/discord.js', 'main/externalLinks.js', 'main/focusedPlay.js', 'main/lifecycle.js', 'main/platformServices.js', 'main/serverAppearance.js', 'main/serverHealth.js', 'main/serverPages.js', 'main/trust.js', 'main/views.js', 'main/window.js',
  'lib/serverConfig.js', 'lib/serverUrlVerifications.js', 'lib/serverVerification.js',
  'preload/local-preload.js', 'preload/primary-remote-preload.js', 'preload/primary-shell-preload.js', 'preload/shell-preload.js',
  'assets/launch.html', 'assets/launch.css', 'assets/launch.js', 'assets/launch-flair.js', 'assets/icon-launch.png',
  'assets/server-error.html', 'assets/server-error.css', 'assets/server-error.js',
  'assets/settings.html', 'assets/settings.css', 'assets/settings.js',
  'assets/settings-vinyl-dark.png', 'assets/settings-vinyl-light.png',
  'assets/shell.html', 'assets/shell.css', 'assets/shell.js', 'assets/icon-square.png', 'assets/video-background.js',
  'assets/bg1.mp4', 'assets/bg2.mp4', 'assets/bg3.mp4', 'assets/bg4.mp4', 'assets/bg5.mp4', 'assets/bg6.mp4'
];
const REQUIRED_DEP_FILES = ['node_modules/axios/package.json', 'node_modules/@xhayper/discord-rpc/package.json'];

const SCOPES = ['development', 'release', ...PACKAGE_FORMATS.map(format => format.inspection.scope)];

function inspectionPlan(scope, version) {
  if (!SCOPES.includes(scope)) {
    throw new Error(`Unknown DN_PACKAGE_CHECK scope ${JSON.stringify(scope)}; expected ${SCOPES.join(', ')}`);
  }
  if (typeof version !== 'string' || !version) {
    throw new Error('package.json must contain a version');
  }

  const selectedFormats = scope === 'release' ? releaseFormats() :
    scope === 'development' ? [] : [PACKAGE_FORMATS.find(format => format.inspection.scope === scope)];
  return {
    files: [...new Set(selectedFormats.flatMap(format => outputFiles(format, version)))],
    formats: selectedFormats.map(format => format.inspection.scope),
    discoveryFormats: selectedFormats.filter(format => format.artifacts.discovery).map(format => format.id),
    linuxAsar: scope === 'development' || selectedFormats.some(format => format.inspection.intermediateAsar === 'linux'),
    windowsAsar: scope === 'development' || selectedFormats.some(format => format.inspection.intermediateAsar === 'windows'),
    requiredAsars: scope !== 'development'
  };
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

function missingOutputs(root, version, plan) {
  const errors = plan.files.filter(file => !isFile(path.join(root, file))).map(file => `missing required output: ${file}`);
  for (const id of plan.discoveryFormats) {
    const format = formatById(id);
    const discovery = format.artifacts.discovery;
    const directory = path.join(root, discovery.directory);
    let names;
    try {
      names = fs.readdirSync(directory);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      names = [];
    }
    const prefix = expandVersion(discovery.prefix, version);
    const suffix = expandVersion(discovery.suffix, version);
    const matches = names.filter(name => name.startsWith(prefix) && name.endsWith(suffix) &&
      name.length > prefix.length + suffix.length && isFile(path.join(directory, name)));
    if (matches.length !== 1) {
      errors.push(`expected exactly one ${format.name} candidate for ${version} in ${discovery.directory}; found ${matches.length}`);
    }
  }
  return errors;
}

function projectTestPath(name) {
  const parts = name.split('/');
  const dependency = parts.findIndex(part => part.toLowerCase() === 'node_modules');
  const projectParts = dependency < 0 ? parts : parts.slice(0, dependency);
  if (projectParts.some(part => /^(?:tests?|__tests__)$/i.test(part))) return true;
  if (dependency >= 0) return false;
  return /(?:^test[._-]|[._-](?:test|spec)\.[a-z0-9]+$)/i.test(parts.at(-1));
}

function projectTestsInAsar(files) {
  const found = [], stack = [{ files, prefix: '', depth: 0 }];
  let count = 0;
  while (stack.length) {
    const current = stack.pop();
    if (!current.files || typeof current.files !== 'object' || Array.isArray(current.files) || current.depth > 128) {
      throw new Error('invalid ASAR directory');
    }
    for (const [name, entry] of Object.entries(current.files)) {
      if (++count > MAX_TAR_ENTRIES || !name || name === '.' || name === '..' || /[\\/]/.test(name)) {
        throw new Error('invalid or excessive ASAR entries');
      }
      if (name === 'node_modules') continue;
      const full = current.prefix ? `${current.prefix}/${name}` : name;
      if (projectTestPath(full)) found.push(full);
      if (entry && typeof entry === 'object' && Object.hasOwn(entry, 'files')) {
        stack.push({ files: entry.files, prefix: full, depth: current.depth + 1 });
      }
    }
  }
  return found;
}

function checkAsarHeader(data, size, label, excluded) {
  try {
    if (size < 16 || data.length < 16) throw new Error('truncated prefix');
    const length = data.readUInt32LE(12);
    if (!length || length > MAX_ASAR_HEADER || length > size - 16 || data.length < 16 + length) {
      throw new Error('invalid or truncated header length');
    }
    const padded = Math.ceil(length / 4) * 4;
    if (data.readUInt32LE(0) !== 4 || data.readUInt32LE(4) !== 8 + padded ||
        data.readUInt32LE(8) !== 4 + padded || size < 16 + padded) {
      throw new Error('invalid or truncated ASAR pickle');
    }
    const header = JSON.parse(data.subarray(16, 16 + length).toString('utf8'));
    if (!header || !header.files || typeof header.files !== 'object' || Array.isArray(header.files)) {
      throw new Error('missing files object');
    }
    const entries = header.files;
    const errors = excluded.filter(name => Object.hasOwn(entries, name)).map(name => `${name} leaked into ${label}`);
    errors.push(...projectTestsInAsar(entries).filter(name => !excluded.includes(name)).map(name => `${name} leaked into ${label}`));
    for (const name of ['main.js', 'package.json']) {
      const entry = entries[name];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
          Object.hasOwn(entry, 'files') || Object.hasOwn(entry, 'link') || entry.unpacked ||
          !Number.isSafeInteger(entry.size) || entry.size <= 0 ||
          typeof entry.offset !== 'string' || !/^[0-9]+$/.test(entry.offset) ||
          !Number.isSafeInteger(Number(entry.offset)) || Number(entry.offset) > size - 16 - padded ||
          entry.size > size - 16 - padded - Number(entry.offset)) {
        errors.push(`${name} missing or not a regular file in ${label}`);
      }
    }
    return errors;
  } catch (error) {
    return [`invalid app.asar in ${label}: ${error.message}`];
  }
}

function requireExport(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const target = requireExport(item);
      if (target) return target;
    }
  } else if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.some(key => key.startsWith('.'))) return Object.hasOwn(value, '.') ? requireExport(value['.']) : null;
    for (const key of keys) {
      if (['node', 'require', 'default'].includes(key)) {
        const target = requireExport(value[key]);
        if (target) return target;
      }
    }
  }
  return null;
}

function checkAsarBuffer(data, label, excluded, version) {
  const errors = checkAsarHeader(data, data.length, label, excluded);
  if (errors.length || !version) return errors;
  try {
    const length = data.readUInt32LE(12);
    const header = JSON.parse(data.subarray(16, 16 + length).toString('utf8'));
    const dataStart = 16 + Math.ceil(length / 4) * 4;
    function find(name) {
      let files = header.files, entry;
      for (const part of name.split('/')) { entry = files && files[part]; files = entry && entry.files; }
      return entry;
    }
    function regular(entry) {
      return entry && typeof entry === 'object' && !Array.isArray(entry) && !Object.hasOwn(entry, 'files') &&
        !Object.hasOwn(entry, 'link') && !entry.unpacked && Number.isSafeInteger(entry.size) && entry.size > 0 &&
        typeof entry.offset === 'string' && /^[0-9]+$/.test(entry.offset) && Number.isSafeInteger(Number(entry.offset)) &&
        Number(entry.offset) <= data.length - dataStart && entry.size <= data.length - dataStart - Number(entry.offset);
    }
    for (const name of ['main.js', ...REQUIRED_APP_FILES, ...REQUIRED_DEP_FILES]) {
      if (!regular(find(name))) errors.push(`${label}: required app file missing or unsupported: ${name}`);
    }
    const entry = header.files['package.json'];
    if (entry.size > 1024 * 1024) throw new Error('package.json exceeds size limit');
    const start = dataStart + Number(entry.offset);
    const pkg = JSON.parse(data.subarray(start, start + entry.size).toString('utf8'));
    if (pkg.name !== 'droppedneedle-desktop') errors.push(`${label}: package.json name mismatch`);
    if (pkg.version !== version) errors.push(`${label}: package.json version mismatch`);
    if (pkg.main !== 'main.js') errors.push(`${label}: package.json main mismatch`);
    for (const dependency of ['axios', '@xhayper/discord-rpc']) {
      const dep = find(`node_modules/${dependency}/package.json`);
      if (!regular(dep)) continue;
      if (dep.size > 1024 * 1024) { errors.push(`${label}: dependency metadata exceeds size limit: ${dependency}`); continue; }
      try {
        const start = dataStart + Number(dep.offset);
        const metadata = JSON.parse(data.subarray(start, start + dep.size).toString('utf8'));
        if (metadata.name !== dependency) errors.push(`${label}: dependency metadata name mismatch: ${dependency}`);
        const hasExports = Object.hasOwn(metadata, 'exports');
        let target = hasExports ? requireExport(metadata.exports) : (metadata.main || 'index.js');
        if (hasExports && (typeof target !== 'string' || !target.startsWith('./'))) target = null;
        if (typeof target === 'string' && target.startsWith('./')) target = target.slice(2);
        if (typeof target !== 'string' || !target || target.startsWith('/') || /[\\*?#]/.test(target) ||
            target.split('/').some(part => !part || part === '.' || part === '..')) {
          errors.push(`${label}: unsupported dependency entry: ${dependency}`);
          continue;
        }
        const base = `node_modules/${dependency}/${target}`;
        const candidates = hasExports ? [base] : [base, `${base}.js`, `${base}.json`, `${base}.node`, `${base}/index.js`];
        if (!candidates.some(name => regular(find(name)))) {
          errors.push(`${label}: required dependency entry missing or unsupported: ${dependency}/${target}`);
        }
      } catch {
        errors.push(`${label}: invalid dependency metadata: ${dependency}`);
      }
    }
  } catch (error) {
    errors.push(`${label}: invalid packaged package.json: ${error.message}`);
  }
  return errors;
}

function checkPackageMetadata(text, format, version, pkgver) {
  const fields = Object.create(null);
  const required = format === 'aur' ? ['pkgname', 'pkgver', 'arch'] : ['Package', 'Version', 'Architecture'];
  for (const line of text.split(/\r?\n/)) {
    const match = format === 'aur' ? /^([^#\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line) : /^([A-Za-z0-9-]+):\s*(.*?)\s*$/.exec(line);
    if (!match || !required.includes(match[1])) continue;
    if (Object.hasOwn(fields, match[1])) return [`duplicate ${format} metadata field: ${match[1]}`];
    fields[match[1]] = match[2];
  }
  const expected = format === 'aur' ?
    { pkgname: 'droppedneedle-desktop-bin', pkgver, arch: 'x86_64' } :
    { Package: 'droppedneedle-desktop', Architecture: 'amd64' };
  const errors = Object.entries(expected).filter(([key, value]) => fields[key] !== value)
    .map(([key]) => `${format} metadata ${key} mismatch or missing`);
  if (format === 'deb' && fields.Version !== version &&
      !(fields.Version?.startsWith(`${version}-`) && /^[A-Za-z0-9.+~]+$/.test(fields.Version.slice(version.length + 1)))) {
    errors.push('deb metadata Version mismatch or missing');
  }
  return errors;
}

function checkRpmMetadata(text, version) {
  const [name, packageVersion, release, architecture, ...extra] = text.split(/\r?\n/);
  const errors = [];
  if (name !== 'droppedneedle-desktop') errors.push('rpm metadata name mismatch or missing');
  if (packageVersion !== version) errors.push('rpm metadata version mismatch or missing');
  if (!release || !/^[A-Za-z0-9._+~]+$/.test(release)) errors.push('rpm metadata release mismatch or missing');
  if (architecture !== 'x86_64') errors.push('rpm metadata architecture mismatch or missing');
  if (extra.some(value => value !== '')) errors.push('unexpected rpm metadata fields');
  return errors;
}

function checkAsar(file, required, excluded) {
  if (!isFile(file)) return required ? [`missing required unpacked app.asar: ${file}`] : null;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const prefix = Buffer.alloc(16);
    if (fs.readSync(fd, prefix, 0, 16, 0) !== 16) return [`invalid app.asar in ${file}: truncated prefix`];
    const length = prefix.readUInt32LE(12);
    if (!length || length > MAX_ASAR_HEADER || length > size - 16) {
      return [`invalid app.asar in ${file}: invalid or truncated header length`];
    }
    const data = Buffer.alloc(16 + length);
    prefix.copy(data);
    let read = 0;
    while (read < length) {
      const count = fs.readSync(fd, data, 16 + read, length - read, 16 + read);
      if (!count) break;
      read += count;
    }
    return checkAsarHeader(data.subarray(0, 16 + read), size, file, excluded);
  } catch (error) {
    return [`cannot read app.asar ${file}: ${error.message}`];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Read a tar stream without extracting any member or following archive links.
async function inspectDebTar(stream, label, excluded, options = {}) {
  const iterator = stream[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0), offset = 0, total = 0;
  async function take(size, allowEof = false) {
    const parts = [];
    let remaining = size;
    while (remaining) {
      if (offset === chunk.length) {
        const next = await iterator.next();
        if (next.done) {
          if (allowEof && remaining === size) return null;
          throw new Error('truncated tar stream');
        }
        chunk = Buffer.from(next.value);
        offset = 0;
        total += chunk.length;
        if (total > MAX_TAR_BYTES) throw new Error('tar stream exceeds size limit');
        if (!chunk.length) continue;
      }
      const count = Math.min(remaining, chunk.length - offset);
      parts.push(chunk.subarray(offset, offset + count));
      offset += count;
      remaining -= count;
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts, size);
  }
  function text(buffer) {
    const end = buffer.indexOf(0);
    return buffer.subarray(0, end < 0 ? buffer.length : end).toString('utf8');
  }
  function number(buffer) {
    const value = text(buffer).trim();
    if (!/^[0-7]+$/.test(value)) throw new Error('unsupported tar number');
    const result = parseInt(value, 8);
    if (!Number.isSafeInteger(result)) throw new Error('tar number exceeds safe range');
    return result;
  }
  function memberName(name) {
    if (name.startsWith('/') || name.includes('\\')) throw new Error('unsafe tar member name');
    while (name.startsWith('./')) name = name.slice(2);
    name = name.replace(/\/$/, '');
    if (name === '.') return '';
    if (name.split('/').some(part => part === '..' || part === '.')) throw new Error('unsafe tar member name');
    return name;
  }
  function paxRecords(data) {
    const records = Object.create(null);
    for (let pos = 0; pos < data.length;) {
      const space = data.indexOf(32, pos);
      if (space < 0) throw new Error('malformed pax record');
      const lengthText = data.subarray(pos, space).toString('ascii');
      if (!/^[1-9][0-9]*$/.test(lengthText)) throw new Error('malformed pax record');
      const end = pos + Number(lengthText);
      if (!Number.isSafeInteger(end) || end > data.length || end <= space + 2 || data[end - 1] !== 10) {
        throw new Error('malformed pax record');
      }
      const record = data.subarray(space + 1, end - 1).toString('utf8');
      const equals = record.indexOf('=');
      if (equals < 1 || Object.hasOwn(records, record.slice(0, equals))) throw new Error('malformed pax record');
      records[record.slice(0, equals)] = record.slice(equals + 1);
      pos = end;
    }
    return records;
  }
  async function body(size, capture) {
    const parts = [];
    let remaining = size, kept = 0;
    while (remaining) {
      const data = await take(Math.min(remaining, 65536));
      const count = Math.min(data.length, capture - kept);
      if (count > 0) { parts.push(data.subarray(0, count)); kept += count; }
      remaining -= data.length;
    }
    const padding = (512 - size % 512) % 512;
    if (padding) await take(padding);
    return Buffer.concat(parts, kept);
  }

  const entries = [], names = new Set(), errors = [];
  let pendingPax = null, longName = null, asar = null, metadata = null, postinst = null, zeroBlocks = 0;
  for (;;) {
    const header = await take(512, true);
    if (!header) {
      if (zeroBlocks < 2) throw new Error('missing tar end marker');
      break;
    }
    if (header.every(byte => byte === 0)) { zeroBlocks++; continue; }
    if (zeroBlocks) throw new Error('nonzero data after tar end marker');
    const checksum = number(header.subarray(148, 156));
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
    if (sum !== checksum) throw new Error('invalid tar header checksum');
    const type = String.fromCharCode(header[156] || 48);
    let size = number(header.subarray(124, 136));
    const prefix = text(header.subarray(345, 500));
    let name = (prefix ? `${prefix}/` : '') + text(header.subarray(0, 100));
    let link = text(header.subarray(157, 257));
    if (type === 'x' || type === 'L') {
      if (size > 1024 * 1024) throw new Error('tar extended header exceeds size limit');
      const data = await body(size, size);
      if (type === 'x') {
        if (pendingPax) throw new Error('duplicate pax header');
        pendingPax = paxRecords(data);
        if (Object.keys(pendingPax).some(key => key.startsWith('GNU.sparse.') || key === 'SCHILY.realsize')) {
          throw new Error('unsupported sparse tar member');
        }
      } else {
        if (longName !== null) throw new Error('duplicate tar long name');
        longName = text(data);
      }
      continue;
    }
    if (!['0', '5', '2', '1'].includes(type)) throw new Error(`unsupported tar member type ${type}`);
    if (pendingPax && pendingPax.size !== undefined) {
      if (!/^[0-9]+$/.test(pendingPax.size)) throw new Error('invalid pax size');
      size = Number(pendingPax.size);
      if (!Number.isSafeInteger(size) || size > MAX_TAR_BYTES) throw new Error('pax size exceeds limit');
    }
    if (type !== '0' && size !== 0) throw new Error('unsupported non-file tar member data');
    if (pendingPax && Object.hasOwn(pendingPax, 'path')) {
      if (!pendingPax.path || longName !== null) throw new Error('ambiguous tar member path');
      name = pendingPax.path;
    } else if (longName !== null) {
      name = longName;
    }
    name = memberName(name);
    if (pendingPax && Object.hasOwn(pendingPax, 'linkpath')) link = pendingPax.linkpath;
    pendingPax = null;
    longName = null;
    if (entries.length >= MAX_TAR_ENTRIES) throw new Error('too many tar entries');
    if (names.has(name)) throw new Error(`duplicate tar member: ${name}`);
    names.add(name);
    const record = { name, type, link, size, mode: number(header.subarray(100, 108)) };
    entries.push(record);
    const isAsar = options.mode !== 'control' && /(^|\/)resources\/app\.asar$/.test(name);
    const isMetadata = options.mode === 'control' ? name === 'control' : options.mode === 'aur' && name === '.PKGINFO';
    const isPostinst = options.mode === 'control' && name === 'postinst';
    const isDebText = options.mode === 'deb' && (name === `${DEB_APP_DIR}/droppedneedle-desktop` || name === DEB_DESKTOP_PATH);
    if (isAsar && (type !== '0' || asar)) throw new Error('missing, linked, or ambiguous packaged app.asar');
    if (isMetadata && (type !== '0' || metadata)) throw new Error('missing, linked, or ambiguous package metadata');
    if (isAsar && options.version && size > MAX_ASAR_SIZE) throw new Error('app.asar exceeds inspection size limit');
    if ((isMetadata || isDebText || isPostinst) && size > 1024 * 1024) throw new Error('package metadata exceeds size limit');
    const data = await body(size, isAsar ? (options.version ? size : MAX_ASAR_HEADER + 16) : (isMetadata || isDebText || isPostinst) ? size : 0);
    if (isPostinst) postinst = { type, mode: record.mode, text: data.toString('utf8') };
    if (isMetadata) metadata = data.toString('utf8');
    if (isDebText) record.text = data.toString('utf8');
    if (isAsar) {
      asar = name;
      errors.push(...(options.version ? checkAsarBuffer(data, `${label}:${name}`, excluded, options.version) :
        checkAsarHeader(data, size, `${label}:${name}`, excluded)));
    }
  }
  if (pendingPax || longName !== null) throw new Error('orphan tar extended header');
  for (const { name } of entries) {
    if (projectTestPath(name)) errors.push(`${name} leaked into ${label}`);
  }
  if (options.mode === 'control') {
    if (metadata === null) throw new Error('missing deb control metadata');
    if (options.onPostinst) options.onPostinst(postinst);
    return [...errors, ...checkPackageMetadata(metadata, 'deb', options.version)];
  }
  if (options.mode === 'aur') {
    if (metadata === null) throw new Error('missing AUR .PKGINFO');
    errors.push(...checkPackageMetadata(metadata, 'aur', options.version, options.pkgver));
  }
  if (!asar) throw new Error('missing packaged resources/app.asar');
  const expectedAsar = options.mode === 'deb' ? DEB_ASAR_PATH : options.asarPath;
  if (expectedAsar && asar !== expectedAsar) throw new Error(`unexpected packaged app.asar: ${asar}`);
  if (options.mode === 'deb') {
    const launcher = `${DEB_APP_DIR}/droppedneedle-desktop`;
    for (const required of [launcher, `${DEB_APP_DIR}/droppedneedle-desktop-electron`, DEB_DESKTOP_PATH]) {
      const entry = entries.find(item => item.name === required);
      if (!entry || entry.type !== '0' || entry.size <= 0 || (required !== DEB_DESKTOP_PATH && !(entry.mode & 0o111))) {
        errors.push(`missing or invalid deb file: ${required}`);
      }
      if (entries.some(item => (item.type === '1' || item.type === '2') && required.startsWith(`${item.name}/`))) {
        errors.push(`linked ancestor of deb file: ${required}`);
      }
    }
    const launcherText = entries.find(item => item.name === launcher)?.text || '';
    if (!launcherText.startsWith('#!/bin/sh\n') || !launcherText.includes('readlink -f -- "$0"') ||
        !launcherText.includes('droppedneedle-desktop-electron')) errors.push('invalid deb launcher wrapper');
    const desktopText = entries.find(item => item.name === DEB_DESKTOP_PATH)?.text || '';
    const execLines = [...desktopText.matchAll(/^Exec=(.*)$/gm)];
    const exec = execLines.length === 1 ? execLines[0][1].trim() : '';
    const command = /^(?:"([^"]+)"|(\S+))(?:\s|$)/.exec(exec);
    if (!/^\[Desktop Entry\]\s*$/m.test(desktopText) || !command ||
        ![launcher, `/${launcher}`, '/usr/bin/droppedneedle-desktop', 'droppedneedle-desktop'].includes(command[1] || command[2])) {
      errors.push('invalid deb desktop entry launcher');
    }
    const executable = entries.find(item => item.name === 'usr/bin/droppedneedle-desktop');
    const linkedAncestor = entries.some(item => (item.type === '1' || item.type === '2') && 'usr/bin/droppedneedle-desktop'.startsWith(`${item.name}/`));
    if (executable ? executable.type !== '2' || !executable.link || path.posix.resolve('/usr/bin', executable.link) !== `/${launcher}` || linkedAncestor :
      linkedAncestor || !postinstMentionsLauncherSetup(options.postinst, launcher)) {
      const actual = executable ? `type=${executable.type}, target=${JSON.stringify(executable.link)}` : 'missing and no recognized executable postinst launcher setup';
      errors.push(`missing or invalid deb launcher symlink: usr/bin/droppedneedle-desktop (${actual})`);
    } else if (!executable) {
      const note = 'deb launcher: no packaged symlink; postinst text is not proof of reachable or successful launcher creation; confirm manually after installation';
      if (options.onManual) options.onManual(note);
      else errors.push(`manual confirmation required: ${note}`);
    }
  }
  const appRoot = asar.slice(0, -'resources/app.asar'.length);
  const roots = [appRoot, `${appRoot}resources/`, `${appRoot}resources/app/`, `${appRoot}resources/app.asar.unpacked/`];
  for (const { name, type } of entries) {
    for (const root of roots) {
      for (const excludedName of excluded) {
        const target = `${root}${excludedName}`;
        if (name === target || name.startsWith(`${target}/`)) errors.push(`${name} leaked into ${label}`);
      }
    }
    if ((type === '1' || type === '2') &&
        (asar.startsWith(`${name}/`) || ['app', 'app.asar.unpacked'].some(dir =>
          name === `${appRoot}resources/${dir}` || name.startsWith(`${appRoot}resources/${dir}/`)))) {
      errors.push(`linked application payload requires manual inspection: ${name}`);
    }
  }
  return errors;
}


async function command(commandName, args, consume, cwd) {
  const env = cwd ? { PATH: '/usr/bin:/bin', HOME: cwd, TMPDIR: cwd, LC_ALL: 'C',
    XDG_RUNTIME_DIR: cwd, XDG_CACHE_HOME: cwd, XDG_CONFIG_HOME: cwd, XDG_DATA_HOME: cwd } : process.env;
  const child = spawn(commandName, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  let spawnError, stderr = '', timedOut = false;
  child.on('error', error => { spawnError = error; });
  child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(0, 4096); });
  const closed = new Promise(resolve => child.on('close', code => resolve(code)));
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 120000);
  let result, readError;
  try { result = await consume(child.stdout); } catch (error) { readError = error; child.kill(); }
  const code = await closed;
  clearTimeout(timer);
  if (spawnError || timedOut || readError || code !== 0) {
    throw new Error(`${commandName}: ${timedOut ? 'timed out' : (spawnError?.message || readError?.message || stderr.trim() || `exit ${code}`)}`);
  }
  return result;
}

async function collectStream(stream, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error('tool output exceeds inspection size limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function storeStream(stream, file, limit = 1024 * 1024 * 1024) {
  const fd = fs.openSync(file, 'wx', 0o600);
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > limit) throw new Error('tool output exceeds scratch size limit');
      let offset = 0;
      while (offset < chunk.length) {
        const written = fs.writeSync(fd, chunk, offset, chunk.length - offset);
        if (!written) throw new Error('unable to write scratch data');
        offset += written;
      }
    }
  } finally { fs.closeSync(fd); }
}

async function withScratch(root, action) {
  const base = fs.realpathSync(os.tmpdir());
  const project = fs.realpathSync(root);
  if (base === project || base.startsWith(`${project}${path.sep}`)) throw new Error('temporary directory is inside the project');
  const scratch = fs.mkdtempSync(path.join(base, 'dn-inspection-'));
  try { return await action(scratch); } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

async function fingerprint(file) {
  const sha256 = createHash('sha256'), sha512 = createHash('sha512');
  let size = 0;
  for await (const chunk of fs.createReadStream(file)) {
    size += chunk.length;
    sha256.update(chunk);
    sha512.update(chunk);
  }
  return { size, sha256: sha256.digest('hex'), sha512: sha512.digest('base64') };
}

function checkUpdateMetadata(text, basename, version, digest) {
  const entries = [];
  let current = null, inFiles = false, seenFiles = false, manifestVersion, rootPath, rootHash;
  const errors = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s+-\s+(?:url|path):\s*(\S+)\s*$/.exec(line);
    if (item && inFiles) { current = { name: item[1] }; entries.push(current); continue; }
    const field = /^\s+(url|path|sha512|size):\s*(\S+)\s*$/.exec(line);
    if (field && inFiles && current) {
      if (field[1] === 'url' || field[1] === 'path') {
        errors.push('duplicate manifest name');
      } else {
        if (Object.hasOwn(current, field[1])) errors.push(`duplicate manifest ${field[1]}`);
        current[field[1]] = field[2];
      }
      continue;
    }
    const root = /^([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (root) {
      inFiles = root[1] === 'files';
      current = null;
      if (root[1] === 'files') {
        if (seenFiles || root[2]) errors.push('duplicate or unsupported manifest files');
        seenFiles = true;
      }
      if (root[1] === 'version') { if (manifestVersion !== undefined) errors.push('duplicate manifest version'); manifestVersion = root[2]; }
      if (root[1] === 'path' || root[1] === 'url') { if (rootPath !== undefined) errors.push('duplicate manifest name'); rootPath = root[2]; }
      if (root[1] === 'sha512') { if (rootHash !== undefined) errors.push('duplicate manifest sha512'); rootHash = root[2]; }
      continue;
    }
    if (inFiles && !/^\s+[A-Za-z][\w-]*:\s*\S+\s*$/.test(line)) errors.push('unsupported manifest entry');
  }
  if (manifestVersion !== version) errors.push('manifest version mismatch or missing');
  for (const entry of entries) {
    const value = entry.sha512 || '';
    const decoded = Buffer.from(value, 'base64');
    if (decoded.length !== 64 || decoded.toString('base64') !== value) errors.push(`invalid manifest SHA-512 for ${entry.name}`);
    if (!/^[0-9]+$/.test(entry.size || '')) errors.push(`missing or invalid manifest size for ${entry.name}`);
  }
  const selected = entries.filter(entry => entry.name === basename);
  if (selected.length !== 1) errors.push(`expected exactly one manifest entry for ${basename}`);
  else {
    if (selected[0].sha512 !== digest.sha512) errors.push(`manifest SHA-512 mismatch for ${basename}`);
    if (!/^[0-9]+$/.test(selected[0].size || '') || Number(selected[0].size) !== digest.size) errors.push(`manifest size mismatch for ${basename}`);
  }
  if ((rootPath === undefined) !== (rootHash === undefined)) errors.push('incomplete manifest root path or SHA-512');
  if (rootPath !== undefined && rootHash !== undefined) {
    const rootEntries = entries.filter(entry => entry.name === rootPath);
    if (rootEntries.length !== 1 || rootEntries[0].sha512 !== rootHash) errors.push('manifest root path or SHA-512 mismatch');
  }
  return errors;
}

async function readTool(name, args, scratch, limit, run = command) {
  return run(name, args, stream => collectStream(stream, limit), scratch);
}

function postinstMentionsLauncherSetup(script, launcher) {
  // Text matching cannot establish reachability or installation behavior.
  if (!script || script.type !== '0' || !(script.mode & 0o111)) return false;
  const lines = script.text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const link = `ln -sf '/${launcher}' '/usr/bin/droppedneedle-desktop'`;
  const install = `update-alternatives --install '/usr/bin/droppedneedle-desktop' 'droppedneedle-desktop' '/${launcher}' 100 || ${link}`;
  const index = lines.indexOf(install);
  return index >= 0 && lines.lastIndexOf(install) === index &&
    lines.slice(0, index).includes('if type update-alternatives >/dev/null 2>&1; then') &&
    lines[index + 1] === 'else' && lines[index + 2] === link && lines[index + 3] === 'fi';
}

async function inspectArDeb(file, scratch, excluded, version, run = command, onManual) {
  const listing = (await readTool('ar', ['t', file], scratch, undefined, run)).toString('utf8').trim().split(/\r?\n/);
  function member(prefix) {
    const matches = listing.filter(name => new RegExp(`^${prefix}\\.tar(?:\\.(?:xz|gz|zst))?$`).test(name));
    if (matches.length !== 1) throw new Error(`expected exactly one supported ${prefix}.tar member`);
    return matches[0];
  }
  if (listing.filter(name => name === 'debian-binary').length !== 1 ||
      (await readTool('ar', ['p', file, 'debian-binary'], scratch, undefined, run)).toString('ascii') !== '2.0\n') {
    throw new Error('invalid debian-binary metadata');
  }
  const errors = [];
  let postinst = null;
  for (const kind of ['control', 'data']) {
    const name = member(kind);
    const staged = path.join(scratch, name);
    await run('ar', ['p', file, name], stream => storeStream(stream, staged), scratch);
    const inspect = stream => inspectDebTar(stream, file, excluded, {
      mode: kind === 'control' ? 'control' : 'deb', version, asarPath: kind === 'data' ? DEB_ASAR_PATH : undefined,
      onPostinst: script => { postinst = script; }, postinst, onManual
    });
    if (name.endsWith('.xz')) errors.push(...await run('7z', ['x', '-so', '-txz', staged], inspect, scratch));
    else if (name.endsWith('.gz')) errors.push(...await run('7z', ['x', '-so', '-tgzip', staged], inspect, scratch));
    else if (name.endsWith('.zst')) errors.push(...await run('zstd', ['-dc', '--', staged], inspect, scratch));
    else errors.push(...await inspect(fs.createReadStream(staged)));
  }
  return errors;
}

async function inspectAur(file, scratch, excluded, version, run = command) {
  const prefix = `droppedneedle-desktop-bin-${version}-`, suffix = '-x86_64.pkg.tar.zst';
  const name = path.basename(file);
  const pkgrel = name.slice(prefix.length, -suffix.length);
  if (!name.startsWith(prefix) || !name.endsWith(suffix) || !/^[A-Za-z0-9._+]+$/.test(pkgrel)) throw new Error('invalid AUR package filename');
  return run('zstd', ['-dc', '--', file], stream => inspectDebTar(stream, file, excluded, {
    mode: 'aur', version, pkgver: `${version}-${pkgrel}`, asarPath: 'opt/droppedneedle-desktop/resources/app.asar'
  }), scratch);
}

async function inspectRpm(file, scratch, excluded, version, run = command) {
  const metadata = (await readTool('rpm', [
    '-qp', '--queryformat', '%{NAME}\\n%{VERSION}\\n%{RELEASE}\\n%{ARCH}\\n', file
  ], scratch, 4096, run)).toString('utf8');
  const errors = checkRpmMetadata(metadata, version);

  const members = (await readTool('rpm', ['-qlp', file], scratch, 8 * 1024 * 1024, run))
    .toString('utf8').split(/\r?\n/).filter(Boolean);
  const normalized = members.map(name => name.startsWith('/') ? name.slice(1) : name);
  if (normalized.some(name => !name || name.split('/').includes('..'))) throw new Error('invalid RPM payload path');
  for (const name of normalized) {
    if (projectTestPath(name)) errors.push(`${name} leaked into ${file}`);
  }
  if (normalized.filter(name => name === RPM_ASAR_PATH).length !== 1) {
    throw new Error(`expected exactly one packaged app.asar at ${RPM_ASAR_PATH}`);
  }

  const archive = path.join(scratch, 'payload.cpio');
  await run('rpm2cpio', [file], stream => storeStream(stream, archive, MAX_TAR_BYTES), scratch);
  const cpioMembers = (await readTool('cpio', ['-it', '--quiet', '-F', archive], scratch, 8 * 1024 * 1024, run))
    .toString('utf8').split(/\r?\n/).filter(Boolean);
  const asars = cpioMembers.filter(name => name.replace(/^\.\//, '').replace(/^\/+/, '') === RPM_ASAR_PATH);
  if (asars.length !== 1) throw new Error(`expected exactly one RPM payload app.asar; found ${asars.length}`);
  const data = await readTool('cpio', ['-i', '--quiet', '--to-stdout', '-F', archive, asars[0]], scratch, MAX_ASAR_SIZE, run);
  errors.push(...checkAsarBuffer(data, `${file}:${asars[0]}`, excluded, version));
  return errors;
}

function readAt(fd, size, offset) {
  const data = Buffer.alloc(size);
  let count = 0;
  while (count < size) {
    const read = fs.readSync(fd, data, count, size - count, offset + count);
    if (!read) throw new Error('truncated executable header');
    count += read;
  }
  return data;
}

function appImageElfExtent(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < 64) throw new Error('invalid x86_64 Type 2 AppImage ELF header');
    const header = readAt(fd, 64, 0);
    if (header.subarray(0, 4).toString('hex') !== '7f454c46' || header[4] !== 2 || header[5] !== 1 ||
        header[6] !== 1 || header.subarray(8, 11).toString('hex') !== '414902' ||
        ![2, 3].includes(header.readUInt16LE(16)) || header.readUInt16LE(18) !== 62 ||
        header.readUInt32LE(20) !== 1 || header.readUInt16LE(52) !== 64) {
      throw new Error('invalid x86_64 Type 2 AppImage ELF header');
    }
    const entry = Number(header.readBigUInt64LE(24));
    const phoff = Number(header.readBigUInt64LE(32)), shoff = Number(header.readBigUInt64LE(40));
    const phsize = header.readUInt16LE(54), phnum = header.readUInt16LE(56);
    const shsize = header.readUInt16LE(58), shnum = header.readUInt16LE(60);
    if (!Number.isSafeInteger(entry) || !entry || !Number.isSafeInteger(phoff) || !Number.isSafeInteger(shoff) || phoff < 64 || phsize < 56 ||
        !phnum || phnum > 4096 || phoff + phsize * phnum > size ||
        (shnum && (shsize < 64 || shnum > 4096 || !shoff || shoff + shsize * shnum > size))) {
      throw new Error('invalid AppImage ELF tables');
    }
    let extent = Math.max(64, phoff + phsize * phnum, shnum ? shoff + shsize * shnum : 0), executable = false;
    for (let index = 0; index < phnum; index++) {
      const part = readAt(fd, 56, phoff + index * phsize);
      if (part.readUInt32LE(0) !== 1) continue;
      const start = Number(part.readBigUInt64LE(8)), address = Number(part.readBigUInt64LE(16));
      const length = Number(part.readBigUInt64LE(32));
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(address) || !Number.isSafeInteger(length) || start > size || length > size - start) {
        throw new Error('invalid AppImage ELF segment');
      }
      extent = Math.max(extent, start + length);
      if (length && (part.readUInt32LE(4) & 1) && entry >= address && entry - address < length) executable = true;
    }
    if (!executable) throw new Error('AppImage ELF has no executable load segment');
    return extent;
  } finally { fs.closeSync(fd); }
}

function checkWindowsPe(file, architectures = ['x86', 'x64']) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < 64) throw new Error('invalid Windows PE header');
    const dos = readAt(fd, 64, 0), offset = dos.readUInt32LE(60);
    if (dos.toString('ascii', 0, 2) !== 'MZ' || offset < 64 || offset > size - 24) throw new Error('invalid Windows PE header');
    const pe = readAt(fd, 24, offset);
    const machine = pe.readUInt16LE(4), sections = pe.readUInt16LE(6), optional = pe.readUInt16LE(20), flags = pe.readUInt16LE(22);
    const magic = optional >= 2 && offset + 26 <= size ? readAt(fd, 2, offset + 24).readUInt16LE(0) : null;
    const architecture = machine === 0x14c && magic === 0x10b ? 'x86' : machine === 0x8664 && magic === 0x20b ? 'x64' : null;
    if (pe.subarray(0, 4).toString('hex') !== '50450000' || !architectures.includes(architecture) ||
        !sections || sections > 96 || optional < (architecture === 'x86' ? 96 : 112) || !(flags & 2) || (flags & 0x2000) ||
        offset + 24 + optional + sections * 40 > size) {
      throw new Error(`invalid Windows PE executable (expected ${architectures.join(' or ')}; machine=0x${machine.toString(16)}, magic=${magic === null ? 'missing' : `0x${magic.toString(16)}`}, sections=${sections}, optional=${optional}, flags=0x${flags.toString(16)})`);
    }
    const entry = readAt(fd, 4, offset + 40).readUInt32LE(0);
    let executable = false;
    for (let index = 0; index < sections; index++) {
      const section = readAt(fd, 40, offset + 24 + optional + index * 40);
      const address = section.readUInt32LE(12), length = section.readUInt32LE(16), start = section.readUInt32LE(20);
      if (length && (start > size || length > size - start)) throw new Error('invalid Windows PE section');
      if (entry && length && (section.readUInt32LE(36) & 0x20000000) && entry >= address && entry - address < length) executable = true;
    }
    if (!executable) throw new Error('Windows PE has no executable entry point');
  } finally { fs.closeSync(fd); }
}

function squashfsOffsets(file) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  const offsets = new Set();
  try {
    let position = 0, carry = Buffer.alloc(0);
    const buffer = Buffer.alloc(1024 * 1024);
    while (position < size) {
      const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, size - position), position);
      if (!count) throw new Error('truncated AppImage while scanning');
      const data = Buffer.concat([carry, buffer.subarray(0, count)]);
      const base = position - carry.length;
      for (let index = data.indexOf('hsqs'); index >= 0; index = data.indexOf('hsqs', index + 1)) {
        if (index + 96 > data.length) continue;
        const block = data.readUInt32LE(index + 12), offset = base + index;
        const used = data.readBigUInt64LE(index + 40);
        if (data.readUInt16LE(index + 28) === 4 && block >= 4096 && block <= 1048576 &&
            (block & (block - 1)) === 0 && used >= 96n && used <= BigInt(size - offset)) offsets.add(offset);
        if (offsets.size > 32) throw new Error('too many possible SquashFS images');
      }
      carry = data.subarray(Math.max(0, data.length - 95));
      position += count;
    }
  } finally { fs.closeSync(fd); }
  return [...offsets];
}

function checkOuterEntries(entries, asar, excluded, label) {
  const errors = [], seen = new Set();
  const root = asar.slice(0, -'resources/app.asar'.length);
  const roots = [root, `${root}resources/`, `${root}resources/app/`, `${root}resources/app.asar.unpacked/`];
  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith('/') || name.includes('\\') || name.split('/').some(part => part === '..' || part === '.')) {
      errors.push(`${label}: unsafe package path ${name}`);
      continue;
    }
    if (seen.has(name)) errors.push(`${label}: duplicate package path ${name}`);
    seen.add(name);
    if (projectTestPath(name)) {
      errors.push(`${label}: ${name} leaked`);
    }
    for (const base of roots) {
      for (const excludedName of excluded) {
        const target = `${base}${excludedName}`;
        if (name === target || name.startsWith(`${target}/`)) errors.push(`${label}: ${name} leaked`);
      }
    }
    if (entry.link && (asar.startsWith(`${name}/`) || name === asar || ['app', 'app.asar.unpacked'].some(dir =>
      name === `${root}resources/${dir}` || name.startsWith(`${root}resources/${dir}/`)))) {
      errors.push(`${label}: linked application path requires manual inspection: ${name}`);
    }
  }
  return errors;
}

async function inspectAppImage(file, scratch, excluded, version, run = command) {
  const extent = appImageElfExtent(file);
  const valid = [];
  for (const offset of squashfsOffsets(file).filter(value => value >= extent)) {
    try { await readTool('unsquashfs', ['-s', '-offset', String(offset), file], scratch, undefined, run); valid.push(offset); } catch { /* Not a supported SquashFS superblock. */ }
  }
  if (valid.length !== 1) throw new Error(`expected one readable AppImage SquashFS; found ${valid.length} (unsquashfs required)`);
  const listing = (await readTool('unsquashfs', ['-ll', '-offset', String(valid[0]), file], scratch, 32 * 1024 * 1024, run)).toString('utf8');
  const entries = [];
  for (const line of listing.split(/\r?\n/).filter(Boolean)) {
    const match = /^([bcdlps-])([rwxstST-]{9})\s+.*?\s(squashfs-root(?:\/.*)?)$/.exec(line);
    if (!match) throw new Error('unsupported SquashFS listing');
    let name = match[3].slice('squashfs-root'.length).replace(/^\//, '');
    if (match[1] === 'l') {
      const arrow = name.indexOf(' -> ');
      if (arrow < 0) throw new Error('unsupported SquashFS link listing');
      name = name.slice(0, arrow);
    }
    const size = match[1] === '-' ? /^\S+\s+\S+\s+(\d+)\s/.exec(line) : null;
    entries.push({ name, link: match[1] === 'l', type: match[1], permissions: match[2], size: size ? Number(size[1]) : null });
  }
  for (const name of ['AppRun', 'droppedneedle-desktop', 'droppedneedle-desktop-electron']) {
    const found = entries.filter(entry => entry.name === name);
    if (found.length !== 1 || found[0].type !== '-' || !found[0].size ||
        ![2, 5, 8].some(index => /[xst]/.test(found[0].permissions[index]))) {
      throw new Error(`AppImage executable missing, linked, empty, non-executable, or ambiguous: ${name}`);
    }
  }
  const targets = entries.filter(entry => entry.name === 'resources/app.asar');
  if (targets.length !== 1 || targets[0].type !== '-') throw new Error('AppImage app.asar missing, linked, or ambiguous');
  const data = await readTool('unsquashfs', ['-cat', '-offset', String(valid[0]), file, 'resources/app.asar'], scratch, MAX_ASAR_SIZE, run);
  return [...checkOuterEntries(entries, 'resources/app.asar', excluded, file),
    ...checkAsarBuffer(data, `${file}:resources/app.asar`, excluded, version)];
}

function sevenZipEntries(text) {
  const entries = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const fields = Object.create(null);
    for (const line of block.split(/\r?\n/)) {
      const match = /^([^=]+) = (.*)$/.exec(line);
      if (match) {
        if (Object.hasOwn(fields, match[1])) throw new Error('duplicate 7z listing field');
        fields[match[1]] = match[2];
      }
    }
    if (fields.Path !== undefined) entries.push(fields);
  }
  return entries;
}

async function inspectWindows(file, scratch, excluded, version, run = command) {
  checkWindowsPe(file);
  const details = (await readTool('7z', ['l', '-slt', file], scratch, 8 * 1024 * 1024, run)).toString('utf8');
  const separator = /^----------\s*$/m.exec(details);
  const types = separator ? [...details.slice(0, separator.index).matchAll(/^Type = (.+)\s*$/gm)] : [];
  if (types.length !== 1 || types[0][1].trim().toLowerCase() !== 'nsis') throw new Error('unsupported or invalid NSIS installer');
  async function listing(archive) {
    return sevenZipEntries((await readTool('7z', ['l', '-slt', '-ba', archive], scratch, 8 * 1024 * 1024, run)).toString('utf8'));
  }
  function choose(entries, pattern) {
    return entries.filter(entry => pattern.test(entry.Path.replace(/\\/g, '/')));
  }
  let archive = file, entries = await listing(file);
  const installerErrors = entries.filter(entry => projectTestPath(entry.Path.replace(/\\/g, '/')))
    .map(entry => `${file}: installer path ${entry.Path} leaked`);
  let asars = choose(entries, /(^|\/)resources\/app\.asar$/);
  if (!asars.length) {
    const payloads = choose(entries, /(^|\/)app-(?:64|x64)\.7z$/i);
    if (payloads.length !== 1 || payloads[0].Path.startsWith('-')) throw new Error('NSIS payload layout unsupported or ambiguous');
    archive = path.join(scratch, 'payload.7z');
    await run('7z', ['x', '-so', '-spd', file, payloads[0].Path], stream => storeStream(stream, archive), scratch);
    entries = await listing(archive);
    asars = choose(entries, /(^|\/)resources\/app\.asar$/);
  }
  if (asars.length !== 1 || asars[0].Folder === '+' || asars[0]['Symbolic Link'] || asars[0].Path.startsWith('-')) {
    throw new Error('Windows app.asar missing, linked, or ambiguous');
  }
  const asarPath = asars[0].Path.replace(/\\/g, '/');
  const paths = entries.map(entry => ({ name: entry.Path.replace(/\\/g, '/').replace(/\/$/, ''), link: !!entry['Symbolic Link'] }));
  const executablePath = `${asarPath.slice(0, -'resources/app.asar'.length)}DroppedNeedle Desktop.exe`;
  const executables = entries.filter(entry => entry.Path.replace(/\\/g, '/').toLowerCase() === executablePath.toLowerCase());
  if (executables.length !== 1 || executables[0].Path.replace(/\\/g, '/') !== executablePath ||
      executables[0].Folder === '+' || executables[0]['Symbolic Link'] || executables[0].Path.startsWith('-') ||
      paths.some(entry => entry.link && executablePath.startsWith(`${entry.name}/`))) {
    throw new Error('Windows application executable missing, linked, or ambiguous');
  }
  const executable = path.join(scratch, 'application.exe');
  await run('7z', ['x', '-so', '-spd', archive, executables[0].Path], stream => storeStream(stream, executable), scratch);
  try { checkWindowsPe(executable, ['x64']); } catch (error) { throw new Error(`Windows application payload: ${error.message}`); }
  const data = await readTool('7z', ['x', '-so', '-spd', archive, asars[0].Path], scratch, MAX_ASAR_SIZE, run);
  return [...(archive === file ? [] : installerErrors), ...checkOuterEntries(paths, asarPath, excluded, file),
    ...checkAsarBuffer(data, `${file}:${asars[0].Path}`, excluded, version)];
}

async function inspectFinal(format, root, version, excluded, run = command) {
  const definition = formatById(format);
  if (!definition) return { errors: [`unsupported format: ${format}`] };
  const artifacts = definition.artifacts;
  let file;
  if (artifacts.discovery) {
    const directory = path.join(root, artifacts.discovery.directory);
    let names = [];
    try { names = fs.readdirSync(directory); } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
    const prefix = expandVersion(artifacts.discovery.prefix, version);
    const suffix = expandVersion(artifacts.discovery.suffix, version);
    const matches = names.filter(name => name.startsWith(prefix) && name.endsWith(suffix) &&
      name.length > prefix.length + suffix.length && isFile(path.join(directory, name)));
    if (matches.length !== 1) return { errors: [`expected exactly one ${definition.name} candidate for ${version}; found ${matches.length}`] };
    file = path.join(directory, matches[0]);
  } else if (artifacts.primary) {
    file = path.join(root, expandVersion(artifacts.primary, version));
  } else {
    return { errors: [`${definition.name} has no inspectable artifact definition`] };
  }
  if (!isFile(file)) return { errors: [`missing required output: ${file}`] };
  try {
    const before = await fingerprint(file);
    const errors = [], manual = [];
    const manifest = artifacts.manifests[0];
    if (manifest) {
      const manifestFile = path.join(root, expandVersion(manifest, version));
      if (fs.statSync(manifestFile).size > 1024 * 1024) throw new Error(`${path.basename(manifestFile)} exceeds metadata size limit`);
      const metadata = fs.readFileSync(manifestFile, 'utf8');
      errors.push(...checkUpdateMetadata(metadata, path.basename(file), version, before));
    }
    errors.push(...await withScratch(root, async scratch => {
      const parser = definition.inspection.parser;
      if (parser === 'appimage') return inspectAppImage(file, scratch, excluded, version, run);
      if (parser === 'deb') return inspectArDeb(file, scratch, excluded, version, run, note => manual.push(note));
      if (parser === 'windows') return inspectWindows(file, scratch, excluded, version, run);
      if (parser === 'aur') return inspectAur(file, scratch, excluded, version, run);
      if (parser === 'rpm') return inspectRpm(file, scratch, excluded, version, run);
      throw new Error(`unsupported inspection parser: ${parser}`);
    }));
    const after = await fingerprint(file);
    if (before.sha256 !== after.sha256 || before.size !== after.size) errors.push(`${format} artifact changed during inspection`);
    return { errors, manual, sha256: before.sha256 };
  } catch (error) {
    return { errors: [`cannot inspect final ${format} artifact ${file}: ${error.message}`] };
  }
}

module.exports = { DEB_APP_DIR, DEB_ASAR_PATH, DEB_DESKTOP_PATH, REQUIRED_APP_FILES, checkAsar, checkAsarHeader, checkAsarBuffer, checkPackageMetadata, checkRpmMetadata, checkUpdateMetadata,
  inspectDebTar, inspectFinal, inspectionPlan, missingOutputs, sevenZipEntries, squashfsOffsets };
