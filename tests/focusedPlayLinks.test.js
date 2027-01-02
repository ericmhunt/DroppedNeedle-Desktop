'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createPlayerHarness } = require('./playerStateMatrix');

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
  const main = read('main.js');

  assert.match(shell, /ipcRenderer\.send\('focused-play-navigate', link\.dataset\.href\)/);
  assert.match(shell, /if \(event\.isTrusted\) navigateFocusedPlayLink\(link\)/);
  assert.match(shell, /event\.isTrusted && event\.key === 'Enter'/);
  assert.match(main, /ipcMain\.on\('focused-play-navigate', \(event, href\) => \{[\s\S]*?isPrimaryShell[\s\S]*?isDeckLink[\s\S]*?focusedPlayOpen = false;[\s\S]*?remoteView\.webContents\.send\('focused-play-navigate', href\)/);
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
