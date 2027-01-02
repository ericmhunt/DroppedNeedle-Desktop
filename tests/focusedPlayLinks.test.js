'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createPlayerHarness } = require('./playerStateMatrix');
const { registerFocusedPlayIpcHandlers } = require('../main/ipc/focusedPlay');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// The selector the remote page reads Focused Play's links from, run in the same vm context as the code under test.
const livePlayerLinkSelectorLine = source => source.match(/^const livePlayerLinkSelector = .*;$/m)[0];

test('Focused Play backdrop blur is 30px', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /#dn-focused-play-backdrop img \{[\s\S]*?filter: blur\(30px\);/);
  assert.doesNotMatch(shell, /blur\(20px\)/);
});

test('Focused Play artist and album links send only the clicked deck link to the main process', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /ipcRenderer\.send\('focused-play-navigate', link\.dataset\.href\)/);
  assert.match(shell, /if \(event\.isTrusted\) navigateFocusedPlayLink\(link\)/);
  assert.match(shell, /event\.isTrusted && event\.key === 'Enter'/);
});

test('focused-play-navigate forwards only a deck link from the primary shell and closes Focused Play', () => {
  const listeners = new Map();
  const shellFrame = { url: 'file:///app/shell.html' };
  const shellContents = { mainFrame: shellFrame, isDestroyed: () => false };
  const remoteSent = [];
  let stateUpdates = 0;
  const state = {
    mainWindow: { webContents: shellContents },
    remoteView: { webContents: { isDestroyed: () => false, send: (channel, href) => remoteSent.push([channel, href]) } },
    nowPlayingLinks: { artistHref: '/artist/1', albumHref: '/album/2' },
    focusedPlayOpen: true
  };
  registerFocusedPlayIpcHandlers({
    ipcMain: { handle() {}, on: (name, handler) => listeners.set(name, handler) },
    senders: {},
    serverConfig: {},
    state,
    focusedPlayState: () => ({}),
    sendFocusedPlayState: () => { stateUpdates++; }
  });
  const navigate = listeners.get('focused-play-navigate');
  const shellEvent = { sender: shellContents, senderFrame: shellFrame };

  navigate({ sender: {}, senderFrame: {} }, '/artist/1');
  navigate(shellEvent, 'https://untrusted.example/');
  navigate(shellEvent, 42);
  assert.deepEqual(remoteSent, []);
  assert.equal(state.focusedPlayOpen, true);
  assert.equal(stateUpdates, 0);

  navigate(shellEvent, '/album/2');
  assert.deepEqual(remoteSent, [['focused-play-navigate', '/album/2']]);
  assert.equal(state.focusedPlayOpen, false);
  assert.equal(stateUpdates, 1);
});

test('the remote page clicks only the service bar link that matches the requested href', () => {
  const source = read('preload/primary-remote-preload.js');
  const start = source.indexOf("ipcRenderer.on('focused-play-navigate'");
  const end = source.indexOf('\n});', start) + 4;
  const handlers = {};
  const clicked = [];
  const barLinks = ['/album/id', '/artist/id'].map(href => ({
    getAttribute: name => (name === 'href' ? href : null),
    click: () => clicked.push(href)
  }));
  const context = {
    ipcRenderer: { on: (channel, handler) => { handlers[channel] = handler; } },
    document: { querySelector: () => null, querySelectorAll: () => barLinks }
  };
  vm.runInNewContext(`${livePlayerLinkSelectorLine(source)}\n${source.slice(start, end)}`, context);

  handlers['focused-play-navigate']({}, '/artist/id');
  handlers['focused-play-navigate']({}, '/unknown');
  assert.deepEqual(clicked, ['/artist/id']);
});

test('the remote page reports artist and album links only when they change', () => {
  const source = read('preload/primary-remote-preload.js');
  const start = source.indexOf('let lastNowPlayingLinks');
  const end = source.indexOf('\n}\n', source.indexOf('function syncNowPlayingLinks')) + 3;
  const link = href => ({ getAttribute: name => (name === 'href' ? href : null) });
  const sent = [];
  let bar = [link('/album/2'), link('/artist/1')];
  const context = {
    ipcRenderer: { send: (channel, value) => { if (channel === 'now-playing-links') sent.push(value); } },
    document: { querySelectorAll: () => bar }
  };
  vm.runInNewContext(`${livePlayerLinkSelectorLine(source)}\n${source.slice(start, end)}\nthis.sync = syncNowPlayingLinks;`, context);

  context.sync();
  context.sync();
  bar = [link('/album/3'), link('/artist/1')];
  context.sync();
  bar = [];
  context.sync();

  assert.deepEqual(sent.map(links => ({ ...links })), [
    { artistHref: '/artist/1', albumHref: '/album/2' },
    { artistHref: '/artist/1', albumHref: '/album/3' },
    { artistHref: '', albumHref: '' }
  ]);
});

// With no deck on screen, the service bar's album and artist links are the ones Focused Play opens.
test('Focused Play links come from the service bar', () => {
  const harness = createPlayerHarness();
  const world = harness.create();
  try {
    harness.enter(world, 'service-track');
    harness.sync(world);
    const sent = [];
    world.window.ipcRenderer.send = (channel, value) => sent.push({ ...value });
    world.run('syncNowPlayingLinks()');
    assert.deepEqual(sent, [{ artistHref: '/artist/id', albumHref: '/album/id' }]);
  } finally {
    harness.dispose(world);
  }
});
