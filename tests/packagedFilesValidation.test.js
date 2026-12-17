'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const { spawnSync } = require('node:child_process');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { DEB_APP_DIR, DEB_ASAR_PATH, DEB_DESKTOP_PATH, REQUIRED_APP_FILES, checkAsar, checkAsarBuffer, checkPackageMetadata, checkUpdateMetadata, inspectDebTar,
  inspectFinal, inspectionPlan, missingOutputs, sevenZipEntries, squashfsOffsets } = require('./packageInspection');

const version = '1.2.3';
const prefix = `dist/DroppedNeedle-Desktop-${version}`;
const aur = `dist/aur/droppedneedle-desktop-bin-${version}-1-x86_64.pkg.tar.zst`;
const publicFiles = [
  `${prefix}.AppImage`, `${prefix}.flatpak`, `${prefix}.exe`,
  `${prefix}.exe.blockmap`, 'dist/latest-linux.yml', 'dist/latest.yml'
];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-package-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function put(root, file, contents = '') {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

function asar(files, payload = Buffer.from('x')) {
  const header = Buffer.from(JSON.stringify({ files }));
  const prefixBuffer = Buffer.alloc(16);
  const padded = Math.ceil(header.length / 4) * 4;
  prefixBuffer.writeUInt32LE(4, 0);
  prefixBuffer.writeUInt32LE(8 + padded, 4);
  prefixBuffer.writeUInt32LE(4 + padded, 8);
  prefixBuffer.writeUInt32LE(header.length, 12);
  return Buffer.concat([prefixBuffer, header, Buffer.alloc(padded - header.length), payload]);
}

function putAsar(root, file, files) {
  put(root, file, asar(files));
}

const goodFiles = { 'main.js': { size: 1, offset: '0' }, 'package.json': { size: 1, offset: '0' } };

function packagedAsar(packageData = { name: 'droppedneedle-desktop', version, main: 'main.js' }, extras = {}, omitted = [], empty = [], dependencies = {}) {
  const files = {}, chunks = [Buffer.from('x')];
  let offset = 1;
  function add(name, contents) {
    if (omitted.includes(name)) return;
    const parts = name.split('/');
    let target = files;
    for (const part of parts.slice(0, -1)) target = (target[part] ??= { files: {} }).files;
    if (empty.includes(name)) { target[parts.at(-1)] = { size: 0, offset: '0' }; return; }
    if (contents === undefined) target[parts.at(-1)] = { size: 1, offset: '0' };
    else {
      const data = Buffer.from(contents);
      target[parts.at(-1)] = { size: data.length, offset: String(offset) };
      chunks.push(data);
      offset += data.length;
    }
  }
  for (const name of ['main.js', ...REQUIRED_APP_FILES]) add(name);
  add('package.json', JSON.stringify(packageData));
  add('node_modules/axios/package.json', JSON.stringify(dependencies.axios || { name: 'axios' }));
  add('node_modules/axios/index.js');
  add('node_modules/axios/dist/node/axios.cjs');
  add('node_modules/axios/test/axios.test.js');
  add('node_modules/@xhayper/discord-rpc/package.json', JSON.stringify(dependencies.rpc || { name: '@xhayper/discord-rpc', main: 'dist/index.js' }));
  add('node_modules/@xhayper/discord-rpc/dist/index.js');
  return Buffer.concat([asar({ ...files, ...extras }, Buffer.alloc(0)), ...chunks]);
}

function appImageElf() {
  const elf = Buffer.alloc(120);
  elf.write('\x7fELF', 0, 'binary');
  elf[4] = 2; elf[5] = 1; elf[6] = 1;
  elf.write('AI', 8, 'ascii'); elf[10] = 2;
  elf.writeUInt16LE(3, 16); elf.writeUInt16LE(62, 18); elf.writeUInt32LE(1, 20);
  elf.writeBigUInt64LE(64n, 24); elf.writeBigUInt64LE(64n, 32); elf.writeUInt16LE(64, 52); elf.writeUInt16LE(56, 54); elf.writeUInt16LE(1, 56);
  elf.writeUInt32LE(1, 64); elf.writeUInt32LE(5, 68); elf.writeBigUInt64LE(120n, 96); elf.writeBigUInt64LE(120n, 104);
  return elf;
}

function windowsPe(architecture = 'x64') {
  const pe = Buffer.alloc(576);
  const optional = architecture === 'x86' ? 224 : 240;
  const section = 152 + optional;
  pe.write('MZ', 0, 'ascii'); pe.writeUInt32LE(128, 60); pe.write('PE\0\0', 128, 'binary');
  pe.writeUInt16LE(architecture === 'x86' ? 0x14c : 0x8664, 132); pe.writeUInt16LE(1, 134); pe.writeUInt16LE(optional, 148);
  pe.writeUInt16LE(2, 150); pe.writeUInt16LE(architecture === 'x86' ? 0x10b : 0x20b, 152); pe.writeUInt32LE(0x1000, 168);
  pe.writeUInt32LE(0x1000, section + 12); pe.writeUInt32LE(64, section + 16); pe.writeUInt32LE(512, section + 20);
  pe.writeUInt32LE(0x60000020, section + 36);
  return pe;
}

function debPayload(app, extra = []) {
  return [
    { name: DEB_ASAR_PATH, data: app },
    { name: `${DEB_APP_DIR}/droppedneedle-desktop`, mode: 0o755, data: Buffer.from('#!/bin/sh\nreadlink -f -- "$0"\nexec "$APP_DIR/droppedneedle-desktop-electron"\n') },
    { name: `${DEB_APP_DIR}/droppedneedle-desktop-electron`, mode: 0o755, data: Buffer.from('electron') },
    { name: DEB_DESKTOP_PATH, data: Buffer.from(`[Desktop Entry]\nExec="/${DEB_APP_DIR}/droppedneedle-desktop" %U\n`) },
    { name: 'usr/bin/droppedneedle-desktop', type: '2', link: `/${DEB_APP_DIR}/droppedneedle-desktop` },
    ...extra
  ];
}

function tar(entries) {
  const blocks = [];
  for (const { name, data = Buffer.alloc(0), type = '0', link = '', mode = 0o644 } of entries) {
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, 'utf8');
    header.write(`${mode.toString(8).padStart(7, '0')}\0`, 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    header.write('00000000000\0', 136, 'ascii');
    header.fill(32, 148, 156);
    header.write(type, 156, 'ascii');
    header.write(link, 157, 100, 'utf8');
    header.write('ustar\0', 257, 'ascii');
    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

async function checkTar(data) {
  // Deliberately split blocks to exercise streaming reads.
  const chunks = [];
  for (let i = 0; i < data.length; i += 97) chunks.push(data.subarray(i, i + 97));
  return inspectDebTar(Readable.from(chunks), 'fixture.deb', ['tests', 'docs']);
}

function pax(key, value) {
  const content = Buffer.from(`${key}=${value}\n`);
  let length = content.length + 2;
  while (length !== content.length + String(length).length + 1) {
    length = content.length + String(length).length + 1;
  }
  return Buffer.concat([Buffer.from(`${length} `), content]);
}

function deb(dataTar, controlData = 'Package: example\nVersion: 1.0\nArchitecture: all\nMaintainer: Test\nDescription: fixture\n', compression = 'gz', compress = data => gzipSync(data), controlEntries = []) {
  function member(name, data) {
    const header = `${(name + '/').padEnd(16)}${'0'.padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'100644'.padEnd(8)}${String(data.length).padEnd(10)}\x60\n`;
    return Buffer.concat([Buffer.from(header, 'ascii'), data, data.length % 2 ? Buffer.from('\n') : Buffer.alloc(0)]);
  }
  const control = tar([{ name: 'control', data: Buffer.from(controlData) }, ...controlEntries]);
  return Buffer.concat([
    Buffer.from('!<arch>\n'), member('debian-binary', Buffer.from('2.0\n')),
    member(`control.tar.${compression}`, compress(control, 'control')), member(`data.tar.${compression}`, compress(dataTar, 'data'))
  ]);
}

test('release scope requires every public output and exactly one local AUR package', t => {
  const root = fixture(t);
  const plan = inspectionPlan('release', version);
  assert.deepEqual([...plan.files].sort(), [...publicFiles].sort());
  assert.equal(plan.aur, true);
  assert.deepEqual(plan.formats, ['appimage', 'flatpak', 'windows', 'aur']);
  assert.equal(plan.linuxAsar, true);
  assert.equal(plan.windowsAsar, true);
  assert.equal(plan.requiredAsars, true);
  for (const file of [...publicFiles, aur]) put(root, file);
  put(root, `${prefix}.deb`, 'retained suspended candidate');
  assert.deepEqual(missingOutputs(root, version, plan), []);

  for (const file of publicFiles) {
    fs.unlinkSync(path.join(root, file));
    assert.deepEqual(missingOutputs(root, version, plan), [`missing required output: ${file}`]);
    put(root, file);
  }
  fs.unlinkSync(path.join(root, aur));
  assert.match(missingOutputs(root, version, plan).join('\n'), /expected exactly one AUR package.*found 0/);
  put(root, aur);
  put(root, `dist/aur/droppedneedle-desktop-bin-${version}-2-x86_64.pkg.tar.zst`);
  assert.match(missingOutputs(root, version, plan).join('\n'), /expected exactly one AUR package.*found 2/);
});

test('candidate scopes require only their own output and applicable metadata', t => {
  const candidates = {
    appimage: { files: [`${prefix}.AppImage`, 'dist/latest-linux.yml'], linux: true, windows: false },
    deb: { files: [`${prefix}.deb`, 'dist/latest-linux.yml'], linux: true, windows: false },
    flatpak: { files: [`${prefix}.flatpak`], linux: true, windows: false },
    windows: { files: [`${prefix}.exe`, `${prefix}.exe.blockmap`, 'dist/latest.yml'], linux: false, windows: true },
    aur: { files: [aur], linux: false, windows: false }
  };
  for (const [scope, expected] of Object.entries(candidates)) {
    const root = fixture(t);
    const plan = inspectionPlan(scope, version);
    assert.deepEqual(plan.formats, [scope]);
    assert.equal(plan.linuxAsar, expected.linux, scope);
    assert.equal(plan.windowsAsar, expected.windows, scope);
    assert.equal(plan.requiredAsars, true, scope);
    for (const file of expected.files) put(root, file);
    assert.deepEqual(missingOutputs(root, version, plan), [], scope);
    for (const file of expected.files) {
      fs.unlinkSync(path.join(root, file));
      assert.notEqual(missingOutputs(root, version, plan).length, 0, `${scope}: ${file}`);
      put(root, file);
    }
  }
});

test('scope selection is explicit and development mode allows absent build outputs', t => {
  const root = fixture(t);
  const plan = inspectionPlan('development', version);
  assert.deepEqual(missingOutputs(root, version, plan), []);
  assert.deepEqual(plan.formats, []);
  assert.equal(plan.requiredAsars, false);
  assert.throws(() => inspectionPlan('', version), /Unknown DN_PACKAGE_CHECK scope/);
  assert.throws(() => inspectionPlan('releaze', version), /Unknown DN_PACKAGE_CHECK scope/);
  assert.throws(() => inspectionPlan('release', ''), /must contain a version/);
});

test('required unpacked archives fail when missing or excluded files are present', t => {
  const root = fixture(t);
  const file = 'dist/linux-unpacked/resources/app.asar';
  const target = path.join(root, file);
  const excluded = ['tests', 'docs'];
  assert.equal(checkAsar(target, false, excluded), null);
  assert.match(checkAsar(target, true, excluded).join('\n'), /missing required unpacked app\.asar/);
  putAsar(root, file, goodFiles);
  assert.deepEqual(checkAsar(target, true, excluded), []);
  putAsar(root, file, { 'main.js': { size: 1, offset: '0' }, tests: {} });
  assert.match(checkAsar(target, true, excluded).join('\n'), /tests leaked/);
  assert.match(checkAsar(target, true, excluded).join('\n'), /package\.json missing/);
  putAsar(root, file, { ...goodFiles, 'main.js': { size: 0, offset: '0' } });
  assert.match(checkAsar(target, true, excluded).join('\n'), /main\.js missing or not a regular file/);
});

test('ASAR headers reject truncation, excessive lengths, malformed JSON and non-file entries', t => {
  const root = fixture(t);
  const file = 'app.asar';
  const target = path.join(root, file);
  const excluded = ['tests', 'docs'];
  for (const contents of [Buffer.alloc(3), Buffer.alloc(16), Buffer.concat([Buffer.alloc(12), Buffer.from([255, 255, 255, 255])])]) {
    put(root, file, contents);
    assert.match(checkAsar(target, true, excluded).join('\n'), /invalid app\.asar/);
  }
  const badJson = Buffer.alloc(17);
  badJson.writeUInt32LE(1, 12);
  badJson[16] = 123;
  put(root, file, badJson);
  assert.match(checkAsar(target, true, excluded).join('\n'), /invalid app\.asar/);
  putAsar(root, file, { 'main.js': { files: {}, size: 0 }, 'package.json': { link: '', size: 0 } });
  assert.match(checkAsar(target, true, excluded).join('\n'), /main\.js missing or not a regular file/);
  assert.match(checkAsar(target, true, excluded).join('\n'), /package\.json missing or not a regular file/);
  putAsar(root, file, { ...goodFiles, 'main.js': { size: 2, offset: '0' } });
  assert.match(checkAsar(target, true, excluded).join('\n'), /main\.js missing or not a regular file/);
  const badPickle = asar(goodFiles);
  badPickle.writeUInt32LE(0, 0);
  put(root, file, badPickle);
  assert.match(checkAsar(target, true, excluded).join('\n'), /invalid or truncated ASAR pickle/);
});

test('final deb tar inspection checks the packaged ASAR rather than an intermediate', async () => {
  const name = 'opt/example/resources/app.asar';
  const good = tar([{ name, data: asar({ ...goodFiles, node_modules: { files: { tests: {} } } }) }]);
  assert.deepEqual(await checkTar(good), []);
  const leaked = tar([{ name, data: asar({ ...goodFiles, tests: { files: {} } }) }]);
  assert.match((await checkTar(leaked)).join('\n'), /tests leaked/);
  const outside = tar([
    { name, data: asar(goodFiles) },
    { name: 'opt/example/resources/app.asar.unpacked/docs/secret.txt', data: Buffer.from('x') }
  ]);
  assert.match((await checkTar(outside)).join('\n'), /docs\/secret\.txt leaked/);
});


test('candidate test reports missing outputs and manual inspection without trusting intermediates', t => {
  const root = fixture(t);
  for (const name of ['packageInspection.js', 'packagedFiles.test.js']) {
    put(root, `tests/${name}`, fs.readFileSync(path.join(__dirname, name)));
  }
  put(root, 'package.json', JSON.stringify({
    version, scripts: {}, build: {
      files: ['!RELEASE_NOTES.md', '!AGENTS.md', '!docs/**', '!packaging/**', '!tests/**'],
      linux: { target: ['AppImage', 'flatpak'] }, deb: {}
    }
  }));
  put(root, 'dist/linux-unpacked/resources/app.asar', 'not an ASAR');
  function run(scope) {
    const env = { ...process.env, DN_PACKAGE_CHECK: scope };
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ['--test', 'tests/packagedFiles.test.js'], {
      cwd: root, env, encoding: 'utf8', timeout: 30000
    });
  }
  let result = run('appimage');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /missing required output: dist\/DroppedNeedle-Desktop-1\.2\.3\.AppImage/);
  assert.match(result.stdout, /missing required output: dist\/latest-linux\.yml/);
  put(root, 'dist/win-unpacked/resources/app.asar', 'not an ASAR');
  const candidates = {
    appimage: [`${prefix}.AppImage`, 'dist/latest-linux.yml'],
    flatpak: [`${prefix}.flatpak`],
    windows: [`${prefix}.exe`, `${prefix}.exe.blockmap`, 'dist/latest.yml'],
    aur: [aur]
  };
  for (const [scope, files] of Object.entries(candidates)) {
    for (const file of files) put(root, file);
    result = run(scope);
    assert.equal(result.status, 1, `${scope}: ${result.stderr}`);
    assert.match(result.stdout, new RegExp(`cannot inspect final ${scope} artifact`));
    assert.match(result.stdout, new RegExp(`final ${scope} contents require manual inspection`));
    assert.match(result.stdout, /manual inspection remains required/);
    assert.doesNotMatch(result.stdout, /development intermediate app\.asar/);
  }
  result = run('deb');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /missing required output:.*DroppedNeedle-Desktop-1\.2\.3\.deb/);
  result = run('release');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /cannot inspect final appimage artifact/);
  assert.doesNotMatch(result.stdout, /missing required output:.*DroppedNeedle-Desktop-1\.2\.3\.deb/);
  assert.doesNotMatch(result.stdout, /development intermediate app\.asar/);
  put(root, 'dist/linux-unpacked/resources/app.asar', asar(goodFiles));
  put(root, 'dist/win-unpacked/resources/app.asar', asar(goodFiles));
  result = run('development');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /development intermediate app\.asar.*not final artifact inspection/);
});

test('packaged ASAR and format metadata require the expected identity and version', () => {
  assert.deepEqual(checkAsarBuffer(packagedAsar(), 'fixture', ['tests'], version), []);
  assert.match(checkAsarBuffer(packagedAsar({ name: 'wrong', version: '0', main: 'other' }), 'fixture', ['tests'], version).join('\n'), /name mismatch/);
  assert.match(checkAsarBuffer(packagedAsar(undefined, { tests: { files: {} } }), 'fixture', ['tests'], version).join('\n'), /tests leaked/);
  assert.match(checkAsarBuffer(packagedAsar(undefined, { 'serverConfig.js': { link: 'elsewhere' } }), 'fixture', ['tests'], version).join('\n'), /required app file.*serverConfig\.js/);
  for (const name of ['main.js', 'serverConfig.js']) {
    const result = checkAsarBuffer(packagedAsar(undefined, { [name]: { size: 0, offset: '0' } }), 'fixture', ['tests'], version);
    assert.match(result.join('\n'), name === 'main.js' ? /main\.js missing or not a regular file/ : /required app file.*serverConfig\.js/);
  }
  for (const name of ['node_modules/axios/package.json', 'node_modules/axios/index.js', 'node_modules/@xhayper/discord-rpc/package.json', 'node_modules/@xhayper/discord-rpc/dist/index.js']) {
    assert.match(checkAsarBuffer(packagedAsar(undefined, {}, [name]), 'fixture', ['tests'], version).join('\n'), /required (?:app file|dependency entry)/);
    assert.match(checkAsarBuffer(packagedAsar(undefined, {}, [], [name]), 'fixture', ['tests'], version).join('\n'), /required (?:app file|dependency entry)/);
  }
  const axios = { name: 'axios', exports: { '.': { browser: './browser.js', default: { require: './dist/node/axios.cjs' } } } };
  assert.deepEqual(checkAsarBuffer(packagedAsar(undefined, {}, [], [], { axios }), 'fixture', ['tests'], version), []);
  assert.match(checkAsarBuffer(packagedAsar(undefined, {}, ['node_modules/axios/dist/node/axios.cjs'], [], { axios }), 'fixture', ['tests'], version).join('\n'), /required dependency entry.*axios/);
  assert.match(checkAsarBuffer(packagedAsar(undefined, {}, [], [], { axios: { name: 'wrong', main: 'index.js' } }), 'fixture', ['tests'], version).join('\n'), /dependency metadata name mismatch: axios/);
  assert.match(checkAsarBuffer(packagedAsar(undefined, {}, [], [], { axios: { name: 'axios', exports: { '.': 'index.js' } } }), 'fixture', ['tests'], version).join('\n'), /unsupported dependency entry: axios/);
  const nested = packagedAsar(undefined, { project: { files: { tests: { files: { 'case.js': { size: 1, offset: '0' } } } } } });
  assert.match(checkAsarBuffer(nested, 'fixture', ['tests'], version).join('\n'), /project\/tests leaked/);
  const named = packagedAsar(undefined, { project: { files: { 'feature.test.js': { size: 1, offset: '0' } } } });
  assert.match(checkAsarBuffer(named, 'fixture', ['tests'], version).join('\n'), /project\/feature\.test\.js leaked/);
  const python = packagedAsar(undefined, { project: { files: { 'feature_test.py': { size: 1, offset: '0' } } } });
  assert.match(checkAsarBuffer(python, 'fixture', ['tests'], version).join('\n'), /project\/feature_test\.py leaked/);
  const debControl = `Package: droppedneedle-desktop\nVersion: ${version}-1\nArchitecture: amd64\n`;
  assert.deepEqual(checkPackageMetadata(debControl, 'deb', version), []);
  assert.match(checkPackageMetadata(debControl.replace('amd64', 'arm64'), 'deb', version).join('\n'), /Architecture/);
  const aurInfo = `pkgname = droppedneedle-desktop-bin\npkgver = ${version}-1\narch = x86_64\n`;
  assert.deepEqual(checkPackageMetadata(aurInfo, 'aur', version, `${version}-1`), []);
  assert.match(checkPackageMetadata(aurInfo + 'arch = x86_64\n', 'aur', version, `${version}-1`).join('\n'), /duplicate/);
});

test('update metadata checks selected filename, version, size and digest', () => {
  const digest = { size: 12, sha512: Buffer.alloc(64).toString('base64') };
  const filename = 'example.AppImage';
  const metadata = `version: ${version}\nfiles:\n  - url: ${filename}\n    sha512: ${digest.sha512}\n    size: 12\npath: ${filename}\nsha512: ${digest.sha512}\n`;
  assert.deepEqual(checkUpdateMetadata(metadata, filename, version, digest), []);
  assert.match(checkUpdateMetadata(metadata.replace('size: 12', 'size: 13'), filename, version, digest).join('\n'), /size mismatch/);
  assert.match(checkUpdateMetadata(metadata.replace(`sha512: ${digest.sha512}`, 'sha512: bad'), filename, version, digest).join('\n'), /SHA-512 mismatch/);
  assert.match(checkUpdateMetadata(metadata.replace('version: 1.2.3', 'version: 0'), filename, version, digest).join('\n'), /version mismatch/);
  assert.match(checkUpdateMetadata(metadata.replace('  - url:', `  - url: other\n    sha512: ${digest.sha512}\n    size: 12\n  - url:`), 'missing', version, digest).join('\n'), /exactly one/);
  for (const key of ['url', 'path']) {
    for (const value of [filename, 'other.AppImage']) {
      assert.match(checkUpdateMetadata(metadata.replace('    sha512:', `    ${key}: ${value}\n    sha512:`), filename, version, digest).join('\n'), /duplicate manifest name/);
    }
  }
  assert.deepEqual(checkUpdateMetadata(metadata.replace('  - url:', '  - path:').replace(`\npath: ${filename}`, `\nurl: ${filename}`), filename, version, digest), []);
});

test('AUR and deb tar streams validate package metadata and embedded application', async () => {
  const aurName = 'usr/lib/droppedneedle-desktop/resources/app.asar';
  const pkginfo = Buffer.from(`pkgname = droppedneedle-desktop-bin\npkgver = ${version}-1\narch = x86_64\n`);
  const data = tar([{ name: '.PKGINFO', data: pkginfo }, { name: aurName, data: packagedAsar() }]);
  assert.deepEqual(await inspectDebTar(Readable.from([data]), 'fixture', ['tests'], {
    mode: 'aur', version, pkgver: `${version}-1`, asarPath: aurName
  }), []);
  const control = tar([{ name: 'control', data: Buffer.from(`Package: droppedneedle-desktop\nVersion: ${version}\nArchitecture: amd64\n`) }]);
  assert.deepEqual(await inspectDebTar(Readable.from([control]), 'fixture', [], { mode: 'control', version }), []);
  const controlWithTests = tar([{ name: 'control', data: Buffer.from(`Package: droppedneedle-desktop\nVersion: ${version}\nArchitecture: amd64\n`) },
    { name: 'misc/tests/case.js', data: Buffer.from('x') }]);
  assert.match((await inspectDebTar(Readable.from([controlWithTests]), 'fixture', [], { mode: 'control', version })).join('\n'), /misc\/tests\/case.js leaked/);
  await assert.rejects(inspectDebTar(Readable.from([tar([{ name: aurName, data: packagedAsar() }])]), 'fixture', [], { mode: 'aur', version }), /missing AUR/);
});

test('deb payload requires the expected application path, desktop entry and launcher', async () => {
  const options = { mode: 'deb', version };
  const app = packagedAsar();
  const valid = debPayload(app);
  assert.deepEqual(await inspectDebTar(Readable.from([tar(valid)]), 'fixture', ['tests'], options), []);
  for (const name of [`${DEB_APP_DIR}/droppedneedle-desktop`, `${DEB_APP_DIR}/droppedneedle-desktop-electron`, DEB_DESKTOP_PATH, 'usr/bin/droppedneedle-desktop']) {
    const result = await inspectDebTar(Readable.from([tar(valid.filter(entry => entry.name !== name))]), 'fixture', ['tests'], options);
    assert.match(result.join('\n'), /missing or invalid deb/);
  }
  for (const name of [`${DEB_APP_DIR}/droppedneedle-desktop`, DEB_DESKTOP_PATH]) {
    const empty = valid.map(entry => entry.name === name ? { ...entry, data: Buffer.alloc(0) } : entry);
    assert.match((await inspectDebTar(Readable.from([tar(empty)]), 'fixture', ['tests'], options)).join('\n'), /missing or invalid deb file/);
  }
  for (const name of [`${DEB_APP_DIR}/droppedneedle-desktop`, `${DEB_APP_DIR}/droppedneedle-desktop-electron`]) {
    const nonExecutable = valid.map(entry => entry.name === name ? { ...entry, mode: 0o644 } : entry);
    assert.match((await inspectDebTar(Readable.from([tar(nonExecutable)]), 'fixture', ['tests'], options)).join('\n'), /missing or invalid deb file/);
  }
  const outsideRoot = tar([...valid, { name: 'usr/share/droppedneedle-desktop/tests/case.js', data: Buffer.from('x') },
    { name: 'usr/share/project/tests/node_modules/dependency/index.js', data: Buffer.from('x') },
    { name: 'usr/share/node_modules/dependency/tests/case.js', data: Buffer.from('x') }]);
  const outsideErrors = (await inspectDebTar(Readable.from([outsideRoot]), 'fixture', ['tests'], options)).join('\n');
  assert.match(outsideErrors, /usr\/share\/droppedneedle-desktop\/tests\/case.js leaked/);
  assert.match(outsideErrors, /usr\/share\/project\/tests\/node_modules\/dependency\/index.js leaked/);
  assert.doesNotMatch(outsideErrors, /usr\/share\/node_modules\/dependency/);
  const wrongWrapper = valid.map(entry => entry.name === `${DEB_APP_DIR}/droppedneedle-desktop` ? { ...entry, data: Buffer.from('#!/bin/sh\nexit 0\n') } : entry);
  assert.match((await inspectDebTar(Readable.from([tar(wrongWrapper)]), 'fixture', ['tests'], options)).join('\n'), /invalid deb launcher wrapper/);
  const wrongDesktop = valid.map(entry => entry.name === DEB_DESKTOP_PATH ? { ...entry, data: Buffer.from('[Desktop Entry]\nExec=/bin/true\n') } : entry);
  assert.match((await inspectDebTar(Readable.from([tar(wrongDesktop)]), 'fixture', ['tests'], options)).join('\n'), /invalid deb desktop entry/);
  const wrongLink = valid.map(entry => entry.name === 'usr/bin/droppedneedle-desktop' ? { ...entry, link: '/tmp/other' } : entry);
  assert.match((await inspectDebTar(Readable.from([tar(wrongLink)]), 'fixture', ['tests'], options)).join('\n'), /invalid deb launcher/);
  const wrongPath = valid.map(entry => entry.name === DEB_ASAR_PATH ? { ...entry, name: 'tmp/resources/app.asar' } : entry);
  await assert.rejects(inspectDebTar(Readable.from([tar(wrongPath)]), 'fixture', ['tests'], options), /unexpected packaged app\.asar/);
});

test('archive tool listings and AppImage offsets are interpreted conservatively', t => {
  const entries = sevenZipEntries('Path = resources/app.asar\nFolder = -\n\nPath = extra\nFolder = -\n');
  assert.deepEqual(entries.map(entry => entry.Path), ['resources/app.asar', 'extra']);
  assert.throws(() => sevenZipEntries('Path = first\nPath = second\n'), /duplicate/);
  const root = fixture(t);
  const superblock = Buffer.alloc(96);
  superblock.write('hsqs');
  superblock.writeUInt32LE(131072, 12);
  superblock.writeUInt16LE(4, 28);
  superblock.writeBigUInt64LE(96n, 40);
  put(root, 'fixture.AppImage', Buffer.concat([Buffer.alloc(64), superblock]));
  assert.deepEqual(squashfsOffsets(path.join(root, 'fixture.AppImage')), [64]);
});

test('all final formats inspect their own payload and identity using isolated tool adapters', async t => {
  const root = fixture(t);
  const superblock = Buffer.alloc(96);
  superblock.write('hsqs');
  superblock.writeUInt32LE(131072, 12);
  superblock.writeUInt16LE(4, 28);
  superblock.writeBigUInt64LE(96n, 40);
  put(root, `${prefix}.AppImage`, Buffer.concat([appImageElf(), superblock]));
  put(root, `${prefix}.exe`, windowsPe());
  for (const file of [`${prefix}.deb`, `${prefix}.flatpak`, aur]) put(root, file, `fixture:${file}`);
  function entry(file) {
    const data = fs.readFileSync(path.join(root, file));
    return `  - url: ${path.basename(file)}\n    sha512: ${createHash('sha512').update(data).digest('base64')}\n    size: ${data.length}\n`;
  }
  put(root, 'dist/latest-linux.yml', `version: ${version}\nfiles:\n${entry(`${prefix}.AppImage`)}${entry(`${prefix}.deb`)}`);
  put(root, 'dist/latest.yml', `version: ${version}\nfiles:\n${entry(`${prefix}.exe`)}`);
  const control = tar([{ name: 'control', data: Buffer.from(`Package: droppedneedle-desktop\nVersion: ${version}\nArchitecture: amd64\n`) }]);
  const appImageExecutables = ['AppRun', 'droppedneedle-desktop', 'droppedneedle-desktop-electron']
    .map(name => `-rwxr-xr-x user/group 1 2026-01-01 00:00 squashfs-root/${name}\n`).join('');
  function runner(badVersion = false, leakOutside = false, payloadExecutable = windowsPe(), executableListing = 'Path = DroppedNeedle Desktop.exe\nFolder = -\n', imageExecutables = appImageExecutables) {
    return async (name, args, consume, scratch) => {
      assert.ok(!scratch.startsWith(`${root}${path.sep}`));
      const app = packagedAsar(badVersion ? { name: 'droppedneedle-desktop', version: '0', main: 'main.js' } : undefined);
      let output = Buffer.alloc(0);
      if (name === 'unsquashfs') {
        if (args.includes('-cat')) output = app;
        else if (args.includes('-ll')) output = Buffer.from(`drwxr-xr-x user/group 0 2026-01-01 00:00 squashfs-root\n${imageExecutables}-rw-r--r-- user/group 1 2026-01-01 00:00 squashfs-root/resources/app.asar\n-rw-r--r-- user/group 1 2026-01-01 00:00 squashfs-root/usr/share/node_modules/example/tests/test.js\n${leakOutside ? '-rw-r--r-- user/group 1 2026-01-01 00:00 squashfs-root/usr/share/project/tests/case.js\n' : ''}`);
      }
      else if (name === 'ar' && args[0] === 't') output = Buffer.from('debian-binary\ncontrol.tar.gz\ndata.tar.gz\n');
      else if (name === 'ar' && args[0] === 'p') output = Buffer.from(args[2] === 'debian-binary' ? '2.0\n' : 'compressed');
      else if (name === '7z' && args.includes('-tgzip')) {
        output = args.at(-1).endsWith('control.tar.gz') ? control : tar(debPayload(app,
          [{ name: `${DEB_APP_DIR}/resources/app.asar.unpacked/node_modules/example/tests/test.js`, data: Buffer.from('x') },
            ...(leakOutside ? [{ name: 'usr/share/project/tests/case.js', data: Buffer.from('x') }] : [])]));
      } else if (name === '7z' && args[0] === 'l') {
        output = Buffer.from(!args.includes('-ba') ? 'Type = Nsis\n----------\n' :
          args.at(-1).endsWith('.exe') ? `Path = $PLUGINSDIR/app-64.7z\nFolder = -\n${leakOutside ? '\nPath = $PLUGINSDIR/project/tests/case.js\nFolder = -\n' : ''}` :
          `Path = resources/app.asar\nFolder = -\n\n${executableListing}\nPath = resources/app.asar.unpacked/node_modules/example/tests/test.js\nFolder = -\n${leakOutside ? '\nPath = unrelated/project/tests/case.js\nFolder = -\n' : ''}`);
      } else if (name === '7z' && args[0] === 'x') output = args.at(-1).endsWith('app-64.7z') ? Buffer.from('nested') :
        args.at(-1) === 'DroppedNeedle Desktop.exe' ? payloadExecutable : app;
      else if (name === 'zstd') output = tar([
        { name: '.PKGINFO', data: Buffer.from(`pkgname = droppedneedle-desktop-bin\npkgver = ${version}-1\narch = x86_64\n`) },
        { name: 'usr/lib/droppedneedle-desktop/resources/app.asar', data: app },
        { name: 'usr/lib/droppedneedle-desktop/resources/app.asar.unpacked/node_modules/example/tests/test.js', data: Buffer.from('x') },
        ...(leakOutside ? [{ name: 'usr/share/project/tests/case.js', data: Buffer.from('x') }] : [])
      ]);
      else if (name === 'ostree' && args.includes('refs')) output = Buffer.from('app/io.github.ericmhunt.droppedneedle_desktop/x86_64/stable\n');
      else if (name === 'ostree' && args.includes('ls')) output = Buffer.from(`-00644 0 0 10 /files/lib/resources/app.asar\n-00644 0 0 1 /files/lib/resources/app.asar.unpacked/node_modules/example/tests/test.js\n${leakOutside ? '-00644 0 0 1 /files/share/project/tests/case.js\n' : ''}`);
      else if (name === 'ostree' && args.includes('cat')) output = args.at(-1) === '/metadata' ?
        Buffer.from('[Application]\nname=io.github.ericmhunt.droppedneedle_desktop\nruntime=org.freedesktop.Platform/x86_64/26.08\n') : app;
      else if (name !== 'ostree' && name !== 'flatpak') throw new Error(`unexpected tool ${name}`);
      return consume(Readable.from([output]));
    };
  }
  for (const format of ['appimage', 'deb', 'flatpak', 'windows', 'aur']) {
    const result = await inspectFinal(format, root, version, ['tests'], runner());
    assert.deepEqual(result.errors, [], `${format}: ${result.errors.join('\n')}`);
    assert.match(result.sha256, /^[0-9a-f]{64}$/);
    const wrong = await inspectFinal(format, root, version, ['tests'], runner(true));
    assert.match(wrong.errors.join('\n'), /version mismatch/, format);
    const leaked = await inspectFinal(format, root, version, ['tests'], runner(false, true));
    assert.match(leaked.errors.join('\n'), /leaked/, format);
  }
  for (const name of ['AppRun', 'droppedneedle-desktop', 'droppedneedle-desktop-electron']) {
    const line = `-rwxr-xr-x user/group 1 2026-01-01 00:00 squashfs-root/${name}\n`;
    for (const replacement of ['', line.replace('rwxr-xr-x', 'rw-r--r--'), line.replace('group 1 ', 'group 0 '),
      `lrwxrwxrwx user/group 1 2026-01-01 00:00 squashfs-root/${name} -> other\n`, line + line]) {
      const image = appImageExecutables.replace(line, replacement);
      const result = await inspectFinal('appimage', root, version, ['tests'], runner(false, false, windowsPe(), undefined, image));
      assert.match(result.errors.join('\n'), new RegExp(`AppImage executable.*${name}`));
    }
  }
  const outerOnly = runner(false, false);
  const installerLeak = await inspectFinal('windows', root, version, ['tests'], async (name, args, consume, scratch) => {
    if (name === '7z' && args[0] === 'l' && args.includes('-ba') && args.at(-1).endsWith('.exe')) {
      return consume(Readable.from([Buffer.from('Path = $PLUGINSDIR/app-64.7z\nFolder = -\n\nPath = other/tests/case.js\nFolder = -\n\nPath = other/node_modules/dep/tests/case.js\nFolder = -\n')]));
    }
    return outerOnly(name, args, consume, scratch);
  });
  assert.match(installerLeak.errors.join('\n'), /installer path .*other\/tests\/case.js leaked/);
  assert.doesNotMatch(installerLeak.errors.join('\n'), /node_modules/);
  const nestedLeak = await inspectFinal('windows', root, version, ['tests'], async (name, args, consume, scratch) => {
    if (name === '7z' && args[0] === 'l' && args.includes('-ba') && args.at(-1).endsWith('payload.7z')) {
      return consume(Readable.from([Buffer.from('Path = inside/resources/app.asar\nFolder = -\n\nPath = inside/DroppedNeedle Desktop.exe\nFolder = -\n\nPath = other/tests/case.js\nFolder = -\n')]));
    }
    if (name === '7z' && args[0] === 'x' && args.at(-1) === 'inside/DroppedNeedle Desktop.exe') {
      return consume(Readable.from([windowsPe()]));
    }
    return outerOnly(name, args, consume, scratch);
  });
  assert.match(nestedLeak.errors.join('\n'), /other\/tests\/case.js leaked/);
  const unsupported = await inspectFinal('windows', root, version, ['tests'], async () => { throw new Error('7z unavailable'); });
  assert.match(unsupported.errors.join('\n'), /7z unavailable/);
  const wrongType = await inspectFinal('windows', root, version, ['tests'], async (name, args, consume) =>
    consume(Readable.from([Buffer.from('Type = 7z\n----------\n')])));
  assert.match(wrongType.errors.join('\n'), /unsupported or invalid NSIS/);
  const x86Bootstrap = windowsPe('x86');
  put(root, `${prefix}.exe`, x86Bootstrap);
  put(root, 'dist/latest.yml', `version: ${version}\nfiles:\n${entry(`${prefix}.exe`)}`);
  assert.deepEqual((await inspectFinal('windows', root, version, ['tests'], runner())).errors, []);
  const wrongPayload = await inspectFinal('windows', root, version, ['tests'], runner(false, false, windowsPe('x86')));
  assert.match(wrongPayload.errors.join('\n'), /Windows application payload: invalid Windows PE executable \(expected x64/);
  const malformedPayload = await inspectFinal('windows', root, version, ['tests'], runner(false, false, Buffer.from('MZ')));
  assert.match(malformedPayload.errors.join('\n'), /Windows application payload: invalid Windows PE header/);
  for (const listing of ['', 'Path = DroppedNeedle Desktop.exe\nSymbolic Link = other.exe\n',
    'Path = DroppedNeedle Desktop.exe\nFolder = -\n\nPath = droppedneedle desktop.exe\nFolder = -\n']) {
    const result = await inspectFinal('windows', root, version, ['tests'], runner(false, false, windowsPe(), listing));
    assert.match(result.errors.join('\n'), /Windows application executable missing, linked, or ambiguous/);
  }
  const wrongMachine = windowsPe();
  wrongMachine.writeUInt16LE(0x14c, 132);
  put(root, `${prefix}.exe`, wrongMachine);
  put(root, 'dist/latest.yml', `version: ${version}\nfiles:\n${entry(`${prefix}.exe`)}`);
  const invalidPe = await inspectFinal('windows', root, version, ['tests'], runner());
  assert.match(invalidPe.errors.join('\n'), /invalid Windows PE executable/);
  for (const [offset, value, message] of [[150, 0, /invalid Windows PE executable/], [168, 0, /no executable entry point/], [412, 570, /invalid Windows PE section/]]) {
    const malformed = windowsPe();
    if (offset === 150) malformed.writeUInt16LE(value, offset);
    else malformed.writeUInt32LE(value, offset);
    put(root, `${prefix}.exe`, malformed);
    put(root, 'dist/latest.yml', `version: ${version}\nfiles:\n${entry(`${prefix}.exe`)}`);
    assert.match((await inspectFinal('windows', root, version, ['tests'], runner())).errors.join('\n'), message);
  }
  const run = runner();
  const changed = await inspectFinal('appimage', root, version, ['tests'], async (...args) => {
    if (args[0] === 'unsquashfs' && args[1].includes('-cat')) put(root, `${prefix}.AppImage`, 'changed');
    return run(...args);
  });
  assert.match(changed.errors.join('\n'), /artifact changed during inspection/);
});

test('installed SquashFS tools inspect an ELF-wrapped synthetic AppImage fixture', async t => {
  if (!fs.existsSync('/usr/bin/mksquashfs') || !fs.existsSync('/usr/bin/unsquashfs')) {
    t.skip('SquashFS tools unavailable in the test environment');
    return;
  }
  const root = fixture(t);
  put(root, 'payload/resources/app.asar', packagedAsar());
  for (const name of ['AppRun', 'droppedneedle-desktop', 'droppedneedle-desktop-electron']) {
    put(root, `payload/${name}`, 'fixture');
    fs.chmodSync(path.join(root, 'payload', name), 0o755);
  }
  const image = path.join(root, 'payload.squashfs');
  const made = spawnSync('/usr/bin/mksquashfs', [path.join(root, 'payload'), image, '-noappend', '-processors', '1', '-no-progress'], { timeout: 30000 });
  assert.equal(made.status, 0, String(made.stderr));
  const file = `${prefix}.AppImage`;
  async function check(data) {
    put(root, file, data);
    const sha512 = createHash('sha512').update(data).digest('base64');
    put(root, 'dist/latest-linux.yml', `version: ${version}\nfiles:\n  - url: ${path.basename(file)}\n    sha512: ${sha512}\n    size: ${data.length}\n`);
    return inspectFinal('appimage', root, version, ['tests']);
  }
  const raw = await check(Buffer.concat([Buffer.alloc(64), fs.readFileSync(image)]));
  assert.match(raw.errors.join('\n'), /invalid x86_64 Type 2 AppImage ELF/);
  const wrongType = appImageElf();
  wrongType[10] = 0;
  assert.match((await check(Buffer.concat([wrongType, fs.readFileSync(image)]))).errors.join('\n'), /invalid x86_64 Type 2 AppImage ELF/);
  const result = await check(Buffer.concat([appImageElf(), fs.readFileSync(image)]));
  const listing = spawnSync('/usr/bin/unsquashfs', ['-ll', '-offset', '120', path.join(root, file)], { encoding: 'utf8', timeout: 30000 });
  assert.equal(listing.status, 0, listing.stderr);
  assert.match(listing.stdout, /squashfs-root\/resources\/app\.asar/);
  assert.deepEqual(result.errors, []);
});

test('raw 7z archives are rejected as Windows installers without executing them', async t => {
  if (!fs.existsSync('/usr/bin/7z')) {
    t.skip('7z unavailable in the test environment');
    return;
  }
  const root = fixture(t);
  put(root, 'payload/resources/app.asar', packagedAsar());
  const nested = path.join(root, 'app-64.7z');
  const inner = spawnSync('/usr/bin/7z', ['a', '-t7z', nested, 'resources/app.asar'], { cwd: path.join(root, 'payload'), timeout: 30000 });
  assert.equal(inner.status, 0, String(inner.stderr));
  const file = `${prefix}.exe`;
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const outer = spawnSync('/usr/bin/7z', ['a', '-t7z', target, 'app-64.7z'], { cwd: root, timeout: 30000 });
  assert.equal(outer.status, 0, String(outer.stderr));
  const data = fs.readFileSync(target);
  const sha512 = createHash('sha512').update(data).digest('base64');
  put(root, 'dist/latest.yml', `version: ${version}\nfiles:\n  - url: ${path.basename(file)}\n    sha512: ${sha512}\n    size: ${data.length}\n`);
  const result = await inspectFinal('windows', root, version, ['tests']);
  assert.match(result.errors.join('\n'), /invalid Windows PE header/);
});

test('installed Flatpak supports offline bundle import', t => {
  if (!fs.existsSync('/usr/bin/flatpak')) {
    t.skip('flatpak unavailable in the test environment');
    return;
  }
  const root = fixture(t);
  const result = spawnSync('/usr/bin/flatpak', ['build-import-bundle', '--help'], {
    cwd: root, env: { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root, LC_ALL: 'C', XDG_CACHE_HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root },
    encoding: 'utf8', timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /LOCATION|REPO/i);
});

test('installed OSTree lists a synthetic repository without installation', t => {
  if (!fs.existsSync('/usr/bin/ostree')) {
    t.skip('ostree unavailable in the test environment');
    return;
  }
  const root = fixture(t);
  put(root, 'tree/files/resources/app.asar', packagedAsar());
  fs.symlinkSync('resources', path.join(root, 'tree/files/alias'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const env = { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root, LC_ALL: 'C', XDG_CACHE_HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root };
  function ostree(args) {
    const result = spawnSync('/usr/bin/ostree', [`--repo=${repo}`, ...args], { cwd: root, env, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  ostree(['init', '--mode=archive']);
  const ref = 'app/io.github.ericmhunt.droppedneedle_desktop/x86_64/stable';
  ostree(['commit', `--branch=${ref}`, '--subject=fixture', `--tree=dir=${path.join(root, 'tree')}`]);
  const listing = ostree(['ls', '-R', ref, '/']);
  assert.match(listing, /\/files\/resources\/app\.asar/);
  assert.match(listing, /\/files\/alias -> resources/);
});

test('installed ar and 7z inspect a synthetic deb without dpkg-deb', async t => {
  if (!fs.existsSync('/usr/bin/ar') || !fs.existsSync('/usr/bin/7z')) {
    t.skip('ar or 7z unavailable in the test environment');
    return;
  }
  const root = fixture(t);
  const file = `${prefix}.deb`;
  const payload = tar(debPayload(packagedAsar()));
  const control = `Package: droppedneedle-desktop\nVersion: ${version}\nArchitecture: amd64\n`;
  async function check(data, withManual = false) {
    put(root, file, data);
    const sha512 = createHash('sha512').update(data).digest('base64');
    put(root, 'dist/latest-linux.yml', `version: ${version}\nfiles:\n  - url: ${path.basename(file)}\n    sha512: ${sha512}\n    size: ${data.length}\n`);
    const result = await inspectFinal('deb', root, version, ['tests']);
    return withManual ? result : result.errors;
  }
  const packagedLink = await check(deb(payload, control), true);
  assert.deepEqual(packagedLink.errors, []);
  assert.deepEqual(packagedLink.manual, []);
  const link = `ln -sf '/${DEB_APP_DIR}/droppedneedle-desktop' '/usr/bin/droppedneedle-desktop'`;
  const script = `#!/bin/sh\nif type update-alternatives >/dev/null 2>&1; then\n    update-alternatives --install '/usr/bin/droppedneedle-desktop' 'droppedneedle-desktop' '/${DEB_APP_DIR}/droppedneedle-desktop' 100 || ${link}\nelse\n    ${link}\nfi\n`;
  const postinst = { name: 'postinst', mode: 0o755, data: Buffer.from(script) };
  const withoutLink = debPayload(packagedAsar()).filter(entry => entry.name !== 'usr/bin/droppedneedle-desktop');
  const data = tar(withoutLink);
  const withControl = entries => deb(data, control, 'gz', input => gzipSync(input), entries);
  const needsConfirmation = await check(withControl([postinst]), true);
  assert.deepEqual(needsConfirmation.errors, []);
  assert.match(needsConfirmation.manual.join('\n'), /not proof of reachable or successful launcher creation; confirm manually/);
  const unreachable = { ...postinst, data: Buffer.from(script.replace('#!/bin/sh\n', '#!/bin/sh\nexit 0\n')) };
  const unreachableResult = await check(withControl([unreachable]), true);
  assert.deepEqual(unreachableResult.errors, []);
  assert.match(unreachableResult.manual.join('\n'), /not proof of reachable or successful launcher creation; confirm manually/);
  const silent = await inspectDebTar(Readable.from([data]), 'fixture', ['tests'], {
    mode: 'deb', version, postinst: { type: '0', mode: 0o755, text: script }
  });
  assert.match(silent.join('\n'), /manual confirmation required/);
  for (const entries of [[], [{ ...postinst, mode: 0o644 }],
    [{ ...postinst, data: Buffer.from(script.replaceAll(`/${DEB_APP_DIR}/droppedneedle-desktop`, '/tmp/other')) }],
    [{ ...postinst, data: Buffer.from(script.replace(`    ${link}\nfi`, 'fi')) }]]) {
    assert.match((await check(withControl(entries))).join('\n'), /missing or invalid deb launcher symlink/);
  }
  const wrongLink = debPayload(packagedAsar()).map(entry => entry.name === 'usr/bin/droppedneedle-desktop' ? { ...entry, link: '/tmp/other' } : entry);
  assert.match((await check(deb(tar(wrongLink), control, 'gz', input => gzipSync(input), [postinst]))).join('\n'), /missing or invalid deb launcher symlink/);
  const compressed = (data, name) => {
    const source = path.join(root, `${name}.tar`), target = path.join(root, `${name}.tar.xz`);
    fs.writeFileSync(source, data);
    const result = spawnSync('/usr/bin/7z', ['a', '-txz', target, source], { cwd: root, timeout: 30000 });
    assert.equal(result.status, 0, String(result.stderr));
    return fs.readFileSync(target);
  };
  assert.deepEqual(await check(deb(payload, control, 'xz', compressed)), []);
});

test('installed zstd inspects a synthetic local AUR package', async t => {
  if (!fs.existsSync('/usr/bin/zstd')) {
    t.skip('zstd unavailable in the test environment');
    return;
  }
  const data = tar([
    { name: '.PKGINFO', data: Buffer.from(`pkgname = droppedneedle-desktop-bin\npkgver = ${version}-1\narch = x86_64\n`) },
    { name: 'usr/lib/droppedneedle-desktop/resources/app.asar', data: packagedAsar() }
  ]);
  const compressed = spawnSync('/usr/bin/zstd', ['-q', '-c'], { input: data, timeout: 30000 });
  assert.equal(compressed.status, 0, String(compressed.stderr));
  const root = fixture(t);
  put(root, aur, compressed.stdout);
  const result = await inspectFinal('aur', root, version, ['tests']);
  assert.deepEqual(result.errors, []);
});

test('deb tar inspection handles pax paths and rejects unsupported sparse metadata', async () => {
  const name = 'opt/example/resources/app.asar';
  const data = asar(goodFiles);
  const good = tar([{ name: 'PaxHeader', type: 'x', data: pax('path', name) }, { name: 'placeholder', data }]);
  assert.deepEqual(await checkTar(good), []);
  const sparse = tar([{ name: 'PaxHeader', type: 'x', data: pax('GNU.sparse.map', '0,1') }, { name, data }]);
  await assert.rejects(checkTar(sparse), /unsupported sparse/);
  const malformed = tar([{ name: 'PaxHeader', type: 'x', data: Buffer.from('not a record') }, { name, data }]);
  await assert.rejects(checkTar(malformed), /malformed pax/);
});

test('final deb tar inspection rejects missing, ambiguous, linked, unsafe and truncated payloads', async () => {
  const name = 'opt/example/resources/app.asar';
  const good = { name, data: asar(goodFiles) };
  await assert.rejects(checkTar(tar([])), /missing packaged/);
  await assert.rejects(checkTar(tar([good, good])), /duplicate|ambiguous/);
  await assert.rejects(checkTar(tar([{ name, type: '2' }])), /linked/);
  await assert.rejects(checkTar(tar([{ name: '../escape' }, good])), /unsafe tar member/);
  await assert.rejects(checkTar(tar([{ name: 'device', type: '3' }, good])), /unsupported tar member type/);
  const linkedParent = tar([{ name: 'opt/example/resources', type: '2' }, good]);
  assert.match((await checkTar(linkedParent)).join('\n'), /linked application payload/);
  await assert.rejects(checkTar(tar([good]).subarray(0, 600)), /truncated tar stream/);
  const badChecksum = tar([good]);
  badChecksum[0] ^= 1;
  await assert.rejects(checkTar(badChecksum), /invalid tar header checksum/);
});
