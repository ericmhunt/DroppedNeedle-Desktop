'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Focused Play is a shell drawer with a title-bar-safe close control', () => {
  const html = read('assets/shell.html');
  const css = read('assets/shell.css');
  const script = read('assets/shell.js');

  assert.match(html, /id="focused-play"[^>]*aria-label="Focused Play"/);
  assert.match(html, /id="focused-play-close"[^>]*aria-label="Close Focused Play"/);
  assert.match(css, /\.focused-play \{\s*position: fixed;\s*inset: 0;/);
  assert.match(css, /body \{[\s\S]*pointer-events: none;/);
  assert.match(css, /\.titlebar,\s*\.focused-play \{[\s\S]*pointer-events: auto;/);
  assert.match(css, /\.titlebar \{\s*position: fixed;[\s\S]*z-index: 10;/);
  assert.match(script, /window\.shellAPI\.closeFocusedPlay\(\)/);
  assert.match(script, /focusedPlayArtwork\.src = state\.track\.artwork/);
});

test('Focused Play opens from the enhanced player negative space', () => {
  const remote = read('preload/primary-remote-preload.js');
  const main = read('main.js');
  const preload = read('preload/shell-preload.js');

  assert.match(remote, /closest\?\.\('\[data-part="player-bar"\]'\)/);
  assert.match(remote, /focused-play-toggle/);
  assert.match(main, /ipcMain\.on\('focused-play-toggle'/);
  assert.match(main, /sendFocusedPlayState\(\)/);
  assert.match(preload, /getFocusedPlayState: \(\) => ipcRenderer\.invoke\('focused-play-state'\)/);
});
