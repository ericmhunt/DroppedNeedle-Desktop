const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { checkAsar, inspectFinal, inspectionPlan, missingOutputs } = require('./packageInspection');
const { formats, formatById, releaseFormats } = require('../distribution/catalog');
const { mergeConfig, resolveBuildPlan } = require('../distribution/build');

const ROOT = path.join(__dirname, '..');
const EXCLUDED = ['RELEASE_NOTES.md', 'AGENTS.md', 'docs', 'distribution', 'packaging', 'tests'];
const builderConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'distribution', 'electron-builder.base.json'), 'utf8'));
const packageConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const scope = process.env.DN_PACKAGE_CHECK ?? 'development';
const plan = inspectionPlan(scope, packageConfig.version);
const UNPACKED_ASARS = [
  { file: path.join(ROOT, 'dist', 'linux-unpacked', 'resources', 'app.asar'), selected: plan.linuxAsar },
  { file: path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar'), selected: plan.windowsAsar }
];


test('build.files excludes docs, packaging, tests, and agent-only files from packages', () => {
  const files = builderConfig.files;
  for (const name of EXCLUDED) {
    assert.ok(files.includes(`!${name}`) || files.includes(`!${name}/**`), `missing exclusion for ${name}`);
  }
});

test('catalog controls build state, targets, release scope, and candidate inspection', () => {
  assert.deepEqual(releaseFormats().map(format => format.id), ['appimage', 'deb', 'rpm', 'windows', 'aur']);
  assert.equal(resolveBuildPlan('appimage').config.linux.target, 'AppImage');
  assert.equal(resolveBuildPlan('deb').config.linux.target, 'deb');
  const rpmFormat = formatById('rpm');
  const rpmConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'distribution/formats/rpm/electron-builder.json'), 'utf8'));
  const rpm = mergeConfig(builderConfig, rpmConfig);
  rpm.linux = { ...rpm.linux, target: rpmFormat.build.target };
  assert.equal(rpmFormat.build.state, 'enabled');
  assert.equal(rpm.linux.category, 'Audio;AudioVideo');
  assert.equal(rpm.linux.syncDesktopName, true);
  assert.ok(rpm.rpm.depends.includes('alsa-lib'));
  assert.ok(rpm.rpm.depends.includes('libsecret'));
  assert.equal(resolveBuildPlan('windows').config.win.target, 'nsis');
  assert.equal(resolveBuildPlan('aur').format.build.engine, 'makepkg');
  assert.ok(!inspectionPlan('deb', packageConfig.version).files.includes('dist/latest-linux.yml'));
  for (const format of formats.filter(item => item.build.state === 'paused')) {
    assert.throws(() => resolveBuildPlan(format.id), /builds are paused/);
    assert.deepEqual(inspectionPlan(format.inspection.scope, packageConfig.version).formats, [format.inspection.scope]);
  }
  assert.equal(resolveBuildPlan('rpm').config.linux.target, 'rpm');
  assert.deepEqual(inspectionPlan('release', packageConfig.version).formats,
    releaseFormats().map(format => format.inspection.scope));
  assert.equal(packageConfig.scripts['build:deb'], 'node distribution/build.js deb');
  assert.equal(packageConfig.scripts['build:rpm'], 'node distribution/build.js rpm');
});

test(`required package outputs exist (${scope})`, t => {
  if (scope === 'development') {
    t.skip('development mode does not validate release output completeness');
    return;
  }
  const errors = missingOutputs(ROOT, packageConfig.version, plan);
  assert.deepEqual(errors, [], errors.join('\n'));
});

if (scope === 'development') {
  for (const { file, selected } of UNPACKED_ASARS) {
    const label = path.relative(ROOT, file);
    test(`development intermediate app.asar omits excluded paths (${label}; not final artifact inspection)`, t => {
      if (!selected) {
        t.skip('unpacked build not selected');
        return;
      }
      const errors = checkAsar(file, false, EXCLUDED);
      if (errors === null) {
        t.skip('no unpacked build present; not release validation');
        return;
      }
      assert.deepEqual(errors, [], errors.join('\n'));
    });
  }
}

for (const format of plan.formats) {
  test(`final ${format} artifact: automated app files and metadata (partial check)`, async t => {
    const result = await inspectFinal(format, ROOT, packageConfig.version, EXCLUDED);
    for (const note of result.manual || []) t.diagnostic(`MANUAL CONFIRMATION REQUIRED: ${note}`);
    assert.deepEqual(result.errors, [], result.errors.join('\n'));
    t.diagnostic(`${format} SHA-256: ${result.sha256}; complete contents and documented manual checks remain required`);
  });
}

for (const format of plan.formats) {
  test(`final ${format} contents require manual inspection`, t => {
    t.skip(`${format}: automated checks do not establish complete final-artifact contents; manual inspection remains required`);
  });
}
