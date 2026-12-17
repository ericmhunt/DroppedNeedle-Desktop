const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { checkAsar, inspectFinal, inspectionPlan, missingOutputs } = require('./packageInspection');

const ROOT = path.join(__dirname, '..');
const EXCLUDED = ['RELEASE_NOTES.md', 'AGENTS.md', 'docs', 'packaging', 'tests'];
const packageConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const scope = process.env.DN_PACKAGE_CHECK ?? 'development';
const plan = inspectionPlan(scope, packageConfig.version);
const UNPACKED_ASARS = [
  { file: path.join(ROOT, 'dist', 'linux-unpacked', 'resources', 'app.asar'), selected: plan.linuxAsar },
  { file: path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar'), selected: plan.windowsAsar }
];


test('build.files excludes docs, packaging, tests, and agent-only files from packages', () => {
  const files = packageConfig.build.files;
  for (const name of EXCLUDED) {
    assert.ok(files.includes(`!${name}`) || files.includes(`!${name}/**`), `missing exclusion for ${name}`);
  }
});

test('suspended DEB is excluded from default builds but remains inspectable as a candidate', () => {
  assert.deepEqual(packageConfig.build.linux.target, ['AppImage', 'flatpak']);
  assert.equal(Object.hasOwn(packageConfig.scripts, 'build:deb'), false);
  assert.ok(packageConfig.build.deb);
  assert.deepEqual(inspectionPlan('deb', packageConfig.version).formats, ['deb']);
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
