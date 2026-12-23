const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const shellSource = fs.readFileSync(path.join(__dirname, '..', 'preload', 'primary-shell-preload.js'), 'utf8');

test('shell drawer layout uses the tagged drawer class instead of :has() selectors', () => {
  assert.doesNotMatch(shellSource, /:has\(/, 'the shell CSS should not use :has(), which made carousel paging jitter');
  assert.match(shellSource, /classList\.add\('dn-main-drawer'\)/, 'the preload should tag the main drawer container');
  assert.match(shellSource, /\.dn-main-drawer > \.drawer-content\.droppedneedle-pane-mode > \.droppedneedle-topbar/, 'the pane-mode topbar rule should target the tagged drawer');
});
