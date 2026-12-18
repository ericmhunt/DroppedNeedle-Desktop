const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runAurBuild } = require('../distribution/build');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-aur-runner-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'packaging/aur'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"version":"1.6.1"}');
  fs.writeFileSync(path.join(root, 'packaging/aur/.SRCINFO'), 'pkgver = 1.6.1\npkgrel = 1\n');
  fs.writeFileSync(path.join(root, 'packaging/aur/PKGBUILD'), 'recipe');
  fs.writeFileSync(path.join(root, 'packaging/aur/droppedneedle-desktop.desktop'), 'desktop');
  fs.writeFileSync(path.join(root, 'LICENSE'), 'license');
  return root;
}

test('AUR runner stages inputs and keeps the candidate without replacing an artifact', t => {
  const root = fixture(t);
  const filename = 'droppedneedle-desktop-bin-1.6.1-1-x86_64.pkg.tar.zst';
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'DroppedNeedle-Desktop-1.6.1.AppImage'), 'local AppImage');
  let scratch;
  const spawn = (command, args, options) => {
    assert.equal(command, 'distrobox');
    scratch = options.cwd;
    assert.equal(fs.readFileSync(path.join(scratch, 'PKGBUILD'), 'utf8'), 'recipe');
    assert.equal(fs.readFileSync(path.join(scratch, 'droppedneedle-desktop.desktop'), 'utf8'), 'desktop');
    assert.equal(fs.readFileSync(path.join(scratch, 'LICENSE'), 'utf8'), 'license');
    assert.equal(fs.readFileSync(path.join(scratch, 'DroppedNeedle-Desktop-1.6.1.AppImage'), 'utf8'), 'local AppImage');
    if (args.includes('--printsrcinfo')) {
      return { status: 0, stdout: 'pkgver = 1.6.1\npkgrel = 1\n' };
    }
    assert.deepEqual(args, ['enter', '--no-tty', 'archbox', '--', 'makepkg', '--noconfirm', '--config', '/etc/makepkg.conf']);
    fs.writeFileSync(path.join(scratch, filename), 'candidate');
    return { status: 0 };
  };
  runAurBuild({ root, scratchParent: root, spawn });
  assert.equal(fs.readFileSync(path.join(root, 'dist/aur', filename), 'utf8'), 'candidate');
  assert.equal(fs.readFileSync(path.join(scratch, filename), 'utf8'), 'candidate');
  assert.throws(() => runAurBuild({ root, scratchParent: root, spawn }), /already exists/);
});

test('AUR runner refuses stale metadata or a failed build', t => {
  const root = fixture(t);
  const srcinfo = path.join(root, 'packaging/aur/.SRCINFO');
  fs.writeFileSync(srcinfo, 'pkgver = 1.6.0\npkgrel = 1\n');
  assert.throws(() => runAurBuild({ root, scratchParent: root }), /does not match/);
  fs.writeFileSync(srcinfo, 'pkgver = 1.6.1\npkgrel = 1\npkgrel = 2\n');
  assert.throws(() => runAurBuild({ root, scratchParent: root }), /does not match/);
  fs.writeFileSync(srcinfo, 'pkgver = 1.6.1\npkgrel = 1\n');
  assert.throws(() => runAurBuild({ root, scratchParent: root, spawn: () => ({ status: 0, stdout: 'stale' }) }), /does not match PKGBUILD/);
  const spawn = (command, args) => args.includes('--printsrcinfo') ?
    { status: 0, stdout: 'pkgver = 1.6.1\npkgrel = 1\n' } : { status: 1 };
  assert.throws(() => runAurBuild({ root, scratchParent: root, spawn }), /makepkg failed/);
  assert.equal(fs.existsSync(path.join(root, 'dist/aur')), false);
});
