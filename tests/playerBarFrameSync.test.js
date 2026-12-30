'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('player bar syncs run at most once per frame for document mutation bursts', () => {
  const source = read('preload/primary-remote-preload.js');
  const readStart = source.indexOf('function readRemoteAppearancePreferences(');
  const readEnd = source.indexOf('\n}\n', readStart) + 2;
  const setupStart = source.lastIndexOf("window.addEventListener('DOMContentLoaded'");
  const setupEnd = source.lastIndexOf('\n}');
  const frames = [];
  const observers = [];
  let syncs = 0;
  const context = {
    document: {
      documentElement: { dataset: { theme: 'dark' }, append() {} },
      createElement: () => ({ setAttribute() {}, style: { setProperty() {} } }),
      querySelectorAll: () => [],
      querySelector: selector => selector === '[data-part="sidebar"]' ? {} : null
    },
    window: { addEventListener: (type, callback) => {
      if (type === 'DOMContentLoaded') callback();
    } },
    ipcRenderer: { send() {} },
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
        observers.push(this);
      }
      observe(target, options) {
        this.target = target;
        this.options = options;
      }
    },
    requestAnimationFrame: callback => frames.push(callback),
    getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '16px' }),
    setupAlbumArtworkPreview() {},
    setupOverlayScrollbar() {},
    syncPlayerBar: () => { syncs++; },
    syncNowPlayingLinks() {},
    closeFocusedPlayForBarLink() {},

    syncEnhancedPlayerRootClass() {},
    handleExternalLink() {},
    navigator: {},
    setInterval() {}
  };
  vm.runInNewContext(source.slice(readStart, readEnd) + source.slice(setupStart, setupEnd), context);

  const playerBarObserver = observers.find(observer => observer.options.childList);
  assert.ok(playerBarObserver, 'the player bar sync observes the document tree');
  assert.equal(syncs, 1, 'setup still syncs once before any mutation');

  const runFrames = () => {
    const pending = frames.splice(0);
    for (const callback of pending) callback();
    return pending.length;
  };

  for (let batch = 0; batch < 50; batch++) playerBarObserver.callback([]);
  assert.equal(frames.length, 1, 'a burst of mutation batches schedules a single frame');
  assert.equal(syncs, 1, 'no sync runs inside the mutation callback');

  assert.equal(runFrames(), 1);
  assert.equal(syncs, 2, 'the frame runs exactly one sync');

  playerBarObserver.callback([]);
  assert.equal(frames.length, 1, 'a later mutation schedules a new frame');
  runFrames();
  assert.equal(syncs, 3);
  assert.equal(frames.length, 0, 'an idle page schedules nothing');
});
