const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const serverPagesSource = fs.readFileSync(path.join(__dirname, '..', 'main', 'serverPages.js'), 'utf8');

test('activating the remote view updates the shell state after leaving the launcher', () => {
  const start = serverPagesSource.indexOf('function loadRemoteView(url) {');
  const end = serverPagesSource.indexOf('\n  function ', start + 1);
  assert.notEqual(start, -1, 'loadRemoteView should exist');
  assert.notEqual(end, -1, 'loadRemoteView should have a function boundary');

  const loadRemoteView = serverPagesSource.slice(start, end);
  const activateView = loadRemoteView.indexOf('showContentView(view);');
  const updateShellState = loadRemoteView.indexOf('sendServerState();');

  assert.notEqual(activateView, -1, 'remote view should become active');
  assert.ok(
    updateShellState > activateView,
    'shell state should update after the remote view replaces the launcher'
  );
});
