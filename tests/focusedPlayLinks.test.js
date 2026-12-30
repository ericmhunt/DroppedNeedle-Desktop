'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createPlayerHarness } = require('./playerStateMatrix');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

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

test('the remote page clicks only the deck link that matches the requested href', () => {
  const source = read('preload/primary-remote-preload.js');
  const start = source.indexOf("ipcRenderer.on('focused-play-navigate'");
  const end = source.indexOf('\n});', start) + 4;
  const handlers = {};
  const clicked = [];
  const deckLinks = ['/artist/1', '/album/2'].map(href => ({
    getAttribute: name => (name === 'href' ? href : null),
    click: () => clicked.push(href)
  }));
  const context = {
    ipcRenderer: { on: (channel, handler) => { handlers[channel] = handler; } },
    document: {
      querySelector: selector => (selector === '[data-dn-listening-room-card]'
        ? { querySelectorAll: query => (query === '.dn-deck__artist a.dn-deck__link[href]' ? deckLinks : []) }
        : null)
    }
  };
  vm.runInNewContext(source.slice(start, end), context);

  handlers['focused-play-navigate']({}, '/album/2');
  handlers['focused-play-navigate']({}, '/unknown');
  assert.deepEqual(clicked, ['/album/2']);
});

test('the remote page reports artist and album links only when they change', () => {
  const source = read('preload/primary-remote-preload.js');
  const start = source.indexOf('let lastNowPlayingLinks');
  const end = source.indexOf('\n}\n', source.indexOf('function syncNowPlayingLinks')) + 3;
  const sent = [];
  let card = { artistHref: '/artist/1', albumHref: '/album/2' };
  const context = {
    ipcRenderer: { send: (channel, value) => { if (channel === 'now-playing-links') sent.push(value); } },
    document: { querySelector: selector => (selector === '[data-dn-listening-room-card]' ? card : null), querySelectorAll: () => [] },
    listeningRoomNowPlaying: current => ({ artistHref: current.artistHref, albumHref: current.albumHref })
  };
  vm.runInNewContext(`${source.slice(start, end)}\nthis.sync = syncNowPlayingLinks;`, context);

  context.sync();
  context.sync();
  card = { artistHref: '/artist/1', albumHref: '/album/3' };
  context.document.querySelector = selector => (selector === '[data-dn-listening-room-card]' ? card : null);
  context.sync();
  context.document.querySelector = () => null;
  context.sync();

  assert.deepEqual(sent.map(links => ({ ...links })), [
    { artistHref: '/artist/1', albumHref: '/album/2' },
    { artistHref: '/artist/1', albumHref: '/album/3' },
    { artistHref: '', albumHref: '' }
  ]);
});

test('the remote page clicks the service bar link when no deck is shown', () => {
  const source = read('preload/primary-remote-preload.js');
  const start = source.indexOf('ipcRenderer.on(\'focused-play-navigate\'');
  const end = source.indexOf('\n});', start) + 4;
  const handlers = {};
  const clicked = [];
  const barLinks = ['/album/id', '/artist/id'].map(href => ({
    getAttribute: name => (name === 'href' ? href : null),
    click: () => clicked.push(href)
  }));
  const context = {
    ipcRenderer: { on: (channel, handler) => { handlers[channel] = handler; } },
    document: {
      querySelector: () => null,
      querySelectorAll: query => (query === '[data-part="player-bar"] .dn-player__link[href]' ? barLinks : [])
    }
  };
  vm.runInNewContext(source.slice(start, end), context);

  handlers['focused-play-navigate']({}, '/artist/id');
  handlers['focused-play-navigate']({}, '/unknown');
  assert.deepEqual(clicked, ['/artist/id']);
});

// The service renders an artist without a page as plain text, and only the album line keeps its link.
test('a live deck with plain artist text keeps the album link and no artist link', () => {
  const albumHref = '/album/061a652e-236e-4043-b4e7-c9fb33c2782a';
  const harness = createPlayerHarness();
  const world = harness.create();
  try {
    harness.enter(world, 'card-track');
    const { document } = world;
    document.querySelector('.dn-deck__artist').outerHTML = '<p class="dn-deck__artist svelte-13azhd">Nickelback<span>&nbsp;· <a class="dn-deck__link svelte-13azhd" href="' + albumHref + '">Everything Under the Sun</a></span></p>';
    harness.sync(world);

    const now = world.run('listeningRoomNowPlaying(document.querySelector("[data-dn-listening-room-card]"))');
    assert.equal(now.artist, 'Nickelback');
    assert.equal(now.album, 'Everything Under the Sun');
    assert.equal(now.artistHref, '');
    assert.equal(now.albumHref, albumHref);

    const sent = [];
    world.window.ipcRenderer.send = (channel, value) => sent.push([channel, { ...value }]);
    world.run('syncNowPlayingLinks()');
    assert.deepEqual(sent, [['now-playing-links', { artistHref: '', albumHref }]]);

    const standIn = document.querySelector('[data-dn-empty-player]');
    assert.ok(standIn, 'the stand-in shows the card track');
    const [albumLink, artistLink] = standIn.querySelectorAll('[data-part="player-bar-now"] .dn-player__link');
    assert.equal(albumLink.textContent, 'Everything Under the Sun');
    assert.equal(albumLink.getAttribute('href'), albumHref);
    assert.equal(artistLink.textContent, 'Nickelback');
    assert.equal(artistLink.hasAttribute('href'), false);
  } finally {
    harness.dispose(world);
  }
});

// With no deck on screen, the service bar's album and artist links are the ones Focused Play opens.
test('Focused Play links come from the service bar when no deck is shown', () => {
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
