'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'preload/primary-remote-preload.js'), 'utf8');

function loadOverlayScrollbar() {
  const start = source.indexOf('function setupOverlayScrollbar()');
  const end = source.indexOf("\nwindow.addEventListener('DOMContentLoaded'", start);
  assert.ok(start > 0 && end > start, 'the overlay scrollbar should be extractable');

  const thumb = { style: { opacity: '0', pointerEvents: 'none' }, setAttribute() {}, addEventListener() {} };
  const page = { scrollHeight: 2000, clientHeight: 800, scrollTop: 0, dataset: {}, append() {} };
  const windowListeners = {};
  const frames = [];
  const timers = new Map();
  let nextTimer = 1;
  const observers = {};
  const context = {
    document: {
      getElementById: () => null,
      createElement: () => thumb,
      documentElement: page,
      scrollingElement: page,
      body: null,
      querySelector: () => null
    },
    window: {
      innerHeight: 800,
      scrollY: 0,
      addEventListener: (type, callback) => { (windowListeners[type] ||= []).push(callback); },
      scrollTo() {}
    },
    requestAnimationFrame: callback => { frames.push(callback); return frames.length; },
    setTimeout: callback => { const id = nextTimer++; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
    ResizeObserver: class { constructor(callback) { observers.resize = callback; } observe() {} },
    MutationObserver: class { constructor(callback) { observers.mutation = callback; } observe() {} },
    playerBarVisible: false
  };
  vm.runInNewContext(source.slice(start, end), context);
  const refresh = context.setupOverlayScrollbar();

  return {
    thumb,
    refresh,
    observers,
    timerIds: () => [...timers.keys()],
    fire: type => (windowListeners[type] || []).forEach(callback => callback()),
    runFrames: () => frames.splice(0).forEach(callback => callback()),
    runTimers: () => { for (const [id, callback] of [...timers]) { timers.delete(id); callback(); } }
  };
}

test('the overlay scrollbar fades out after user activity like the home page', () => {
  const overlay = loadOverlayScrollbar();
  assert.equal(overlay.thumb.style.opacity, '0', 'the thumb starts hidden');

  overlay.fire('scroll');
  overlay.runFrames();
  assert.equal(overlay.thumb.style.opacity, '1', 'a page scroll reveals the thumb');
  overlay.runTimers();
  assert.equal(overlay.thumb.style.opacity, '0', 'the thumb fades after the idle delay');
});

test('live DOM updates keep the thumb in position without revealing it', () => {
  const overlay = loadOverlayScrollbar();

  for (let tick = 0; tick < 5; tick++) {
    overlay.observers.mutation([]);
    overlay.runFrames();
  }
  assert.equal(overlay.thumb.style.opacity, '0', 'a ticking countdown or other DOM churn does not reveal the thumb');
  assert.equal(overlay.thumb.style.display, 'block', 'the thumb is still positioned for the scrollable page');

  overlay.observers.resize([]);
  overlay.runFrames();
  assert.equal(overlay.thumb.style.opacity, '0', 'a content size change does not reveal the thumb');
});

test('DOM updates do not extend a reveal that a user scroll started', () => {
  const overlay = loadOverlayScrollbar();

  overlay.fire('scroll');
  overlay.runFrames();
  const pendingFade = overlay.timerIds();
  overlay.observers.mutation([]);
  overlay.runFrames();
  assert.deepEqual(overlay.timerIds(), pendingFade, 'DOM updates leave the fade timer alone');
});

test('a user scroll is still shown when a DOM update shares its frame', () => {
  const overlay = loadOverlayScrollbar();

  overlay.fire('scroll');
  overlay.observers.mutation([]);
  overlay.runFrames();
  assert.equal(overlay.thumb.style.opacity, '1', 'the scroll reveal is not lost to a same-frame mutation');
  overlay.runTimers();
  assert.equal(overlay.thumb.style.opacity, '0');
});

test('a player bar visibility change still reveals the thumb once', () => {
  const overlay = loadOverlayScrollbar();

  overlay.refresh();
  overlay.runFrames();
  assert.equal(overlay.thumb.style.opacity, '1', 'the re-measure after a bar change reveals the thumb as before');
  overlay.runTimers();
  assert.equal(overlay.thumb.style.opacity, '0');
});
