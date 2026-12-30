'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Focused Play is a primary-shell overlay with a title-bar-safe close control', () => {
  const shell = read('preload/primary-shell-preload.js');
  const main = read('main.js');

  assert.match(shell, /focusedPlay\.id = 'dn-focused-play';/);
  assert.match(shell, /focusedPlay\.setAttribute\('aria-label', 'Focused Play'\)/);
  assert.match(shell, /focusedPlayClose\.setAttribute\('aria-label', 'Close Focused Play'\)/);
  assert.match(shell, /if \(event\.isTrusted\) ipcRenderer\.send\('focused-play-close'\)/);
  assert.match(shell, /setFocusedPlayArtwork\(focusedPlayArtwork, track\.artwork\)/);
  assert.match(main, /ipcMain\.on\('focused-play-close', event => \{/);

  assert.match(shell, /#dn-focused-play \{\s*position: fixed; inset: 0 0 var\(--dn-focused-bottom, 0px\) 0; z-index: 55;/);
  assert.match(shell, /#dn-focused-play \.dn-focused-play__close \{\s*position: absolute; top: 10px; left: 10px; -webkit-app-region: no-drag;/);
  assert.match(shell, /#dn-prototype-titlebar \{[^}]*-webkit-app-region: drag;/);
  assert.match(shell, /html\.dn-focused-play-open #dn-prototype-titlebar \{ z-index: 53; \}/);
});

test('Focused Play opens from the enhanced player negative space', () => {
  const remote = read('preload/primary-remote-preload.js');
  const main = read('main.js');
  const shell = read('preload/primary-shell-preload.js');

  assert.match(remote, /closest\?\.\('\[data-part="player-bar"\], \[data-dn-empty-player\]'\)/);
  assert.match(remote, /ipcRenderer\.send\('focused-play-toggle'\)/);
  assert.match(main, /ipcMain\.on\('focused-play-toggle'/);
  assert.match(main, /sendFocusedPlayState\(\)/);
  assert.match(main, /ipcMain\.handle\('focused-play-state'/);
  assert.match(shell, /ipcRenderer\.invoke\('focused-play-state'\)\.then\(renderFocusedPlay\)/);
});
