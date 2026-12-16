const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const EXCLUDED = ['RELEASE_NOTES.md', 'AGENTS.md', 'docs', 'packaging', 'tests'];
const UNPACKED_ASARS = [
  path.join(ROOT, 'dist', 'linux-unpacked', 'resources', 'app.asar'),
  path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar')
];

// Reads only the asar header (the JSON directory listing) so no archive is extracted.
function readAsarHeader(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const prefix = Buffer.alloc(16);
    fs.readSync(fd, prefix, 0, 16, 0);
    const jsonLength = prefix.readUInt32LE(12);
    const json = Buffer.alloc(jsonLength);
    fs.readSync(fd, json, 0, jsonLength, 16);
    return JSON.parse(json.toString('utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

test('build.files excludes docs, packaging, tests, and agent-only files from packages', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const files = pkg.build.files;
  for (const name of EXCLUDED) {
    assert.ok(files.includes(`!${name}`) || files.includes(`!${name}/**`), `missing exclusion for ${name}`);
  }
});

for (const asar of UNPACKED_ASARS) {
  const label = path.relative(ROOT, asar);

  test(`packaged app.asar omits excluded paths (${label})`, t => {
    if (!fs.existsSync(asar)) {
      t.skip('no unpacked build present');
      return;
    }
    const entries = Object.keys(readAsarHeader(asar).files);
    for (const name of EXCLUDED) {
      assert.ok(!entries.includes(name), `${name} leaked into ${label}`);
    }
    assert.ok(entries.includes('main.js'), `main.js missing from ${label}`);
    assert.ok(entries.includes('package.json'), `package.json missing from ${label}`);
  });
}
