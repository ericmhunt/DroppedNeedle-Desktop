'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'preload', 'primary-shell-preload.js'), 'utf8');

async function loadShellPreload({ windowWidth = 1280, drawerWidth = 380, rootless = false, player = true } = {}) {
  const inserted = [];
  const observers = [];
  const domReady = [];
  const resizeListeners = [];
  const documentListeners = [];
  const sideDrawers = [];
  const sheets = [];
  const frames = [];
  const classes = new Set();
  const classList = {
    contains: name => classes.has(name),
    add: (...names) => names.forEach(name => classes.add(name)),
    remove: (...names) => names.forEach(name => classes.delete(name)),
    toggle(name, force) {
      const on = force ?? !classes.has(name);
      if (on) classes.add(name);
      else classes.delete(name);
      return on;
    }
  };
  const element = () => ({ dataset: {}, style: {}, append() {}, setAttribute() {}, addEventListener() {}, getContext: () => null });
  const ipcRenderer = { sendSync: () => true, invoke: () => Promise.resolve(null), on() {}, send() {} };
  const webFrame = { insertCSS: css => { inserted.push(css); return Promise.resolve(); } };
  const dataset = {};
  const rootAttributes = new Set();
  const root = {
    classList,
    dataset,
    style: { setProperty() {} },
    append() {},
    hasAttribute: name => rootAttributes.has(name),
    setAttribute: name => rootAttributes.add(name),
    removeAttribute: name => rootAttributes.delete(name)
  };
  const shell = { classes, inserted, sheets, sideDrawers, windowWidth, drawerWidth, events: [], dataset, tab: null, closes: 0, player };
  const playerBar = { closest: () => null };
  const closeButton = {
    closest: selector => (selector === '.dn-side-drawer' ? sideDrawers[0] : null),
    click() {
      shell.closes += 1;
      sideDrawers.length = 0;
    }
  };
  const context = {
    require: name => {
      assert.equal(name, 'electron');
      return { ipcRenderer, webFrame };
    },
    ipcRenderer,
    webFrame,
    document: {
      documentElement: rootless ? null : root,
      styleSheets: sheets,
      getElementById: () => null,
      getElementsByClassName: name => (name === 'dn-side-drawer' ? sideDrawers : []),
      querySelector: selector => {
        const drawerOpen = sideDrawers.length > 0;
        if (selector === '[data-dn-live-player], [data-dn-empty-player]' && shell.player) return playerBar;
        if (selector === '.dn-side-drawer' && drawerOpen) return { getBoundingClientRect: () => ({ width: shell.drawerWidth }) };
        if (selector === '.dn-side-drawer [id^="player-drawer-tab-"][aria-selected="true"]' && drawerOpen && shell.tab) {
          return { id: `player-drawer-tab-${shell.tab}` };
        }
        if (selector === '.dn-side-drawer button[aria-label^="Close"]' && drawerOpen) return closeButton;
        return null;
      },
      addEventListener(type, callback, capture) {
        if (capture) documentListeners.push({ type, callback });
      },
      createElement: element,
      createElementNS: element
    },
    requestAnimationFrame: callback => {
      frames.push(callback);
      return frames.length;
    },
    location: { protocol: 'https:', pathname: '/' },
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    window: {
      dispatchEvent: event => shell.events.push(event.type),
      addEventListener(type, callback) {
        if (type === 'DOMContentLoaded') domReady.push(callback);
        if (type === 'resize') resizeListeners.push(callback);
      },
      matchMedia: query => {
        const min = Number(/min-width: (\d+)px/.exec(query)[1]);
        return { get matches() { return shell.windowWidth >= min; } };
      }
    },
    MutationObserver: class {
      constructor(callback) {
        this.entry = { callback, target: null, options: null };
        observers.push(this.entry);
      }
      observe(target, options) {
        Object.assign(this.entry, { target, options });
      }
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    }
  };
  vm.runInNewContext(source, context);
  shell.domReady = domReady;
  if (!rootless) for (const callback of domReady) await callback();
  // A browser paints between animation frames, so each mutation batch is followed by the frames it scheduled.
  shell.frame = () => {
    for (const callback of frames.splice(0)) callback();
  };
  shell.settle = () => {
    while (frames.length) shell.frame();
  };
  shell.mutateNow = (records = []) => {
    for (const { callback } of observers) callback(records);
  };
  shell.setRootAttribute = (name, on) => {
    if (on) rootAttributes.add(name);
    else rootAttributes.delete(name);
    for (const { callback, target, options } of observers) {
      if (target === root && options?.attributeFilter?.includes(name)) callback([{ target: root, attributeName: name }]);
    }
  };
  shell.mutate = (records = []) => {
    shell.mutateNow(records);
    shell.settle();
  };
  shell.resize = () => {
    for (const callback of resizeListeners) callback();
  };
  shell.load = target => {
    for (const listener of documentListeners) {
      if (listener.type === 'load') listener.callback({ target });
    }
  };
  return shell;
}

const media = mediaText => ({ media: { mediaText } });
const sheet = (...cssRules) => ({ cssRules });

test('the shell marks the document while the service side drawer is mounted', async () => {
  const shell = await loadShellPreload();
  assert.equal(shell.classes.has('dn-side-drawer-open'), false, 'no drawer means no docked layout');

  shell.sideDrawers.push({});
  shell.mutate();
  assert.equal(shell.classes.has('dn-side-drawer-open'), true, 'a mounted drawer reserves the dock column');

  shell.mutate();
  assert.equal(shell.classes.has('dn-side-drawer-open'), true, 'repeated mutations keep the same state');

  shell.sideDrawers.length = 0;
  shell.mutate();
  assert.equal(shell.classes.has('dn-side-drawer-open'), false, 'closing the drawer releases the column');
});

test('the docked drawer layout applies only at 1216px and up and leaves the overlay below it', async () => {
  const { inserted } = await loadShellPreload();
  const css = inserted.join('\n');
  const docked = css.slice(css.indexOf('@media (min-width: 1216px)'));

  assert.notEqual(css.indexOf('@media (min-width: 1216px)'), -1, 'the dock rules sit in a 1216px media query');
  assert.match(docked, /html\.dn-enhanced-player\.dn-side-drawer-open \.dn-main-drawer > \.drawer-content \{\s*margin-right: var\(--dn-dock-width\);/,
    'the page column yields the shared dock width');
  assert.match(docked, /html\.dn-enhanced-player\.dn-side-drawer-open \.dn-side-drawer__scrim \{\s*display: none;/,
    'the dimmed page scrim is hidden so the page stays clickable');
  assert.match(docked, /html\.dn-enhanced-player\.dn-side-drawer-open body\.overflow-hidden \{\s*overflow: visible;/,
    'the drawer scroll lock is released so the page can scroll');
  assert.match(css, /\.dn-side-drawer \{\s*top: calc\(40px \+ 0\.75rem\) !important;/,
    'the drawer keeps its position below the titlebar');
});

test('the page underneath is full width while Focused Play is open or dropping', async () => {
  const { inserted } = await loadShellPreload();
  const css = inserted.join('\n');
  assert.match(css, /html\.dn-enhanced-player\.dn-side-drawer-open\.dn-focused-page-full \.dn-main-drawer > \.drawer-content \{\s*margin-right: 0;/,
    'the page column drops the dock margin under the overlay');
  assert.ok(css.indexOf('.dn-focused-page-full .dn-main-drawer > .drawer-content') > css.indexOf('margin-right: var(--dn-dock-width);'),
    'the full-width override comes after the dock margin so it wins');
});

test('the titlebar stays full width in both layouts', async () => {
  const { inserted } = await loadShellPreload();
  const css = inserted.join('\n');
  assert.match(css, /#dn-prototype-titlebar \{\s*position: fixed; inset: 0 0 auto; height: 40px;/,
    'the titlebar keeps its full-width fixed box');
  assert.doesNotMatch(css.slice(css.indexOf('@media (min-width: 1216px)')), /dn-prototype-titlebar/,
    'the docked layout does not restyle the titlebar');
});

test('the docked drawer is a solid column from the titlebar to the player bar with the overlay scrollbar beside it', async () => {
  const { inserted } = await loadShellPreload();
  const css = inserted.join('\n');
  const docked = css.slice(css.indexOf('@media (min-width: 1216px)'));

  assert.match(docked, /html\.dn-enhanced-player\.dn-side-drawer-open:not\(\.dn-focused-page-full\) \.dn-side-drawer \{\s*top: 40px !important;\s*right: 0 !important;\s*bottom: calc\(var\(--ms-bottom-nav-offset, 0px\) \+ var\(--dn-static-bar-height, 0px\)\) !important;\s*width: var\(--dn-dock-width\) !important;\s*border-top: 0 !important;\s*border-bottom: 0 !important;\s*border-right: 0 !important;\s*border-radius: 0 !important;\s*box-shadow: none !important;/,
    'the drawer meets the titlebar and player bar, flush right, without the floating inset, corners, top or bottom rules, or right line');
  assert.match(docked, /html\.dn-enhanced-player\.dn-side-drawer-open #dn-desktop-overlay-scrollbar \{\s*right: calc\(var\(--dn-dock-width\) \+ 3px\) !important;/,
    'the overlay scrollbar sits at the page edge beside the drawer');
});

test('the docked layout needs the enhanced player class and meets the bar top rather than its clearance', async () => {
  const { inserted } = await loadShellPreload();
  const css = inserted.join('\n');
  assert.doesNotMatch(css, /html\.dn-side-drawer-open/, 'every docked rule also requires the enhanced player class');
  assert.doesNotMatch(css, /var\(--ms-player-clearance/, 'the dock does not add the tabs height the static bar does not render');
});

test('a docked page lays out as in a window narrower by the measured drawer width and returns when the drawer closes', async () => {
  const shell = await loadShellPreload({ windowWidth: 1280, drawerWidth: 380 });
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const rules = [
    media('(min-width: 768px)'),
    media('screen and (min-width: 40rem) and (max-width: 1023.5px)'),
    media('(min-width: 1024px)')
  ];
  shell.sheets.push(sheet(...rules));

  shell.mutate();
  assert.deepEqual(rules.map(rule => rule.media.mediaText), [
    '(min-width: 1148px)',
    'screen and (min-width: 63.75rem) and (max-width: 1403.5px)',
    '(min-width: 1404px)'
  ], 'each width condition moves by the drawer width, with em and rem measured from 16px');

  shell.sideDrawers.length = 0;
  shell.mutate();
  assert.deepEqual(rules.map(rule => rule.media.mediaText), [
    '(min-width: 768px)',
    'screen and (min-width: 40rem) and (max-width: 1023.5px)',
    '(min-width: 1024px)'
  ], 'closing the drawer restores the original conditions');
});

test('Focused Play keeps the page at full width while it is open, and until a drawer that dropped with it is gone', async () => {
  const shell = await loadShellPreload({ windowWidth: 1280, drawerWidth: 380 });
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const rules = [media('(min-width: 768px)')];
  shell.sheets.push(sheet(...rules));

  shell.mutate();
  assert.equal(rules[0].media.mediaText, '(min-width: 1148px)', 'the docked page is shifted');

  shell.classes.add('dn-focused-play-open');
  shell.classes.add('dn-focused-page-full');
  shell.mutate();
  assert.equal(rules[0].media.mediaText, '(min-width: 768px)', 'the page keeps its full-width layout while Focused Play is open');
  assert.equal(shell.dataset.dnPageShift, '0', 'the shift published to the page is zero while Focused Play is open');

  shell.classes.add('dn-focused-drawer-exit');
  shell.mutate();
  assert.equal(rules[0].media.mediaText, '(min-width: 768px)', 'the page stays full width while the overlay drops');

  // The overlay finishes while the dropped drawer is still mounted: the dock must not return yet, or the page squeezes.
  shell.classes.delete('dn-focused-play-open');
  shell.classes.delete('dn-focused-drawer-exit');
  shell.mutate();
  assert.equal(rules[0].media.mediaText, '(min-width: 768px)', 'the page does not squeeze when the overlay finishes under a lingering drawer');
  assert.equal(shell.classes.has('dn-focused-page-full'), true, 'the full-width hold lasts while the dropped drawer is mounted');

  shell.sideDrawers.length = 0;
  shell.mutate();
  assert.equal(shell.classes.has('dn-focused-page-full'), false, 'the hold is released once the drawer is gone');
  assert.equal(shell.classes.has('dn-side-drawer-open'), false, 'no drawer means no dock');
});

test('a drawer that stays open after Focused Play closes docks the page again at once', async () => {
  const shell = await loadShellPreload({ windowWidth: 1280, drawerWidth: 380 });
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const rule = media('(min-width: 768px)');
  shell.sheets.push(sheet(rule));

  shell.classes.add('dn-focused-play-open');
  shell.classes.add('dn-focused-page-full');
  shell.mutate();
  shell.classes.delete('dn-focused-play-open');
  shell.classes.delete('dn-focused-page-full');
  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 1148px)', 'a drawer that did not drop with the overlay docks the page after the overlay closes');
});

test('only width conditions move, and container queries are left alone because they measure the page', async () => {
  const shell = await loadShellPreload();
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const untouched = [
    media('(orientation: landscape)'),
    media('(min-resolution: 2dppx)'),
    media('(hover: hover)'),
    media('(min-device-width: 768px)'),
    media('(prefers-reduced-motion: reduce)')
  ];
  const container = { containerText: '(min-width: 768px)', cssRules: [] };
  const combined = media('(min-width: 768px) and (orientation: landscape)');
  shell.sheets.push(sheet(...untouched, container, combined));

  shell.mutate();
  assert.deepEqual(untouched.map(rule => rule.media.mediaText), [
    '(orientation: landscape)',
    '(min-resolution: 2dppx)',
    '(hover: hover)',
    '(min-device-width: 768px)',
    '(prefers-reduced-motion: reduce)'
  ], 'non-width and device-width conditions keep their text');
  assert.equal(container.containerText, '(min-width: 768px)', 'container conditions are not shifted');
  assert.equal(combined.media.mediaText, '(min-width: 1148px) and (orientation: landscape)', 'only the width part of a combined condition moves');
});

test('conditions nested in grouping rules and imports are shifted as well', async () => {
  const shell = await loadShellPreload();
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const grouped = media('(min-width: 768px)');
  const imported = { media: { mediaText: '(min-width: 1024px)' }, styleSheet: sheet(media('(min-width: 640px)')) };
  shell.sheets.push(sheet({ cssRules: [grouped] }, imported));

  shell.mutate();
  assert.equal(grouped.media.mediaText, '(min-width: 1148px)', 'a media rule inside a supports or layer block');
  assert.equal(imported.media.mediaText, '(min-width: 1404px)', 'an import rule’s own media list');
  assert.equal(imported.styleSheet.cssRules[0].media.mediaText, '(min-width: 1020px)', 'the rules of an imported sheet');
});

test('a sheet the page does not expose is skipped without stopping the other sheets', async () => {
  const shell = await loadShellPreload();
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const readable = media('(min-width: 768px)');
  shell.sheets.push({ get cssRules() { throw new Error('SecurityError'); } }, sheet(readable));

  shell.mutate();
  assert.equal(readable.media.mediaText, '(min-width: 1148px)', 'the readable sheet still shifts');
});

test('stylesheets that arrive while docked are shifted: a direct style, a nested style, replaced text and a loaded link', async () => {
  const shell = await loadShellPreload();
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  shell.mutate();
  const head = { nodeName: 'HEAD' };

  const direct = { nodeName: 'STYLE', cssRules: [media('(min-width: 768px)')] };
  shell.sheets.push(direct);
  shell.mutate([{ target: head, addedNodes: [direct] }]);
  assert.equal(direct.cssRules[0].media.mediaText, '(min-width: 1148px)', 'a style added directly to the head');

  const nested = { nodeName: 'STYLE', cssRules: [media('(min-width: 768px)')] };
  const wrapper = { nodeName: 'DIV', querySelector: selector => (selector === 'style' ? nested : null) };
  shell.sheets.push(nested);
  shell.mutate([{ target: head, addedNodes: [wrapper] }]);
  assert.equal(nested.cssRules[0].media.mediaText, '(min-width: 1148px)', 'a style inside an added subtree');

  const replaced = { nodeName: 'STYLE', cssRules: [media('(min-width: 768px)')] };
  shell.sheets.push(replaced);
  shell.mutate([{ target: replaced, addedNodes: [{ nodeName: '#text' }] }]);
  assert.equal(replaced.cssRules[0].media.mediaText, '(min-width: 1148px)', 'a style whose text is replaced in place');

  const link = { nodeName: 'LINK' };
  const linked = sheet();
  shell.sheets.push(linked);
  shell.mutate([{ target: head, addedNodes: [link] }]);
  linked.cssRules.push(media('(min-width: 768px)'));
  shell.load(link);
  assert.equal(linked.cssRules[0].media.mediaText, '(min-width: 1148px)', 'a link’s rules are shifted once it loads');
});

test('media rules that style the player bar keep the window width while docked', async () => {
  const shell = await loadShellPreload();
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const bar = {
    media: { mediaText: '(min-width: 1024px)' },
    cssRules: [{ selectorText: ':root .dn-player__tools', cssText: ':root .dn-player__tools { gap: 1rem; }' }]
  };
  const page = media('(min-width: 1024px)');
  shell.sheets.push(sheet(bar, page));

  shell.mutate();
  assert.equal(bar.media.mediaText, '(min-width: 1024px)', 'a rule sizing the service player bar is not shifted with the drawer');
  assert.equal(page.media.mediaText, '(min-width: 1404px)', 'page rules beside it still shift');
});

test('the page keeps its own widths without the enhanced player or below the 1216px dock breakpoint', async () => {
  const shell = await loadShellPreload();
  const rule = media('(min-width: 768px)');
  shell.sheets.push(sheet(rule));

  shell.sideDrawers.push({});
  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'a drawer alone does not shift the page');

  shell.classes.add('dn-enhanced-player');
  shell.windowWidth = 1215;
  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'one pixel short of the dock breakpoint leaves the drawer as an overlay');

  shell.windowWidth = 1216;
  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 1148px)', 'the dock starts at 1216px');

  shell.windowWidth = 900;
  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'a window below 1216px has no docked layout to match');
});

test('the shift follows the window across the 1216px dock breakpoint and the measured drawer width on resize', async () => {
  const shell = await loadShellPreload({ windowWidth: 1280, drawerWidth: 448 });
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const rule = media('(min-width: 768px)');
  shell.sheets.push(sheet(rule));
  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 1216px)', 'docked at 1280px');

  shell.windowWidth = 900;
  shell.resize();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'resizing below 1216px restores the page');

  shell.windowWidth = 1215;
  shell.resize();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'a window one pixel below the dock keeps the page at full width');

  shell.windowWidth = 1280;
  shell.drawerWidth = 400;
  shell.resize();
  assert.equal(rule.media.mediaText, '(min-width: 1168px)', 'resizing back applies the drawer width as measured now');
});

test('the shift is published for the page-world matchMedia override only when it changes', async () => {
  const shell = await loadShellPreload({ windowWidth: 1280, drawerWidth: 380 });
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  shell.sheets.push(sheet(media('(min-width: 768px)')));

  shell.mutate();
  assert.equal(shell.events.length, 1, 'opening the drawer announces the new shift once');
  assert.equal(shell.dataset.dnPageShift, '380', 'the published shift is the measured drawer width');
  shell.mutate();
  assert.equal(shell.events.length, 1, 'repeated mutations do not re-announce an unchanged shift');

  shell.resize();
  assert.equal(shell.events.length, 1, 'a resize that keeps the same drawer width does not re-announce it');

  shell.sideDrawers.length = 0;
  shell.mutate();
  assert.equal(shell.events.length, 2, 'closing the drawer announces the restored shift');
  assert.deepEqual(shell.events, ['dn-page-shift', 'dn-page-shift']);
});

test('opening a docked drawer shifts the page after its first paint, not inside the observer callback', async () => {
  const shell = await loadShellPreload({ windowWidth: 1280, drawerWidth: 380 });
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const rule = media('(min-width: 768px)');
  shell.sheets.push(sheet(rule));

  shell.mutateNow();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'the observer callback does not rewrite the page width rules');
  assert.equal(shell.events.length, 0, 'the observer callback does not announce the shift');

  shell.frame();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'the first frame lets the drawer paint before the shift');

  shell.frame();
  assert.equal(rule.media.mediaText, '(min-width: 1148px)', 'the shift applies on the following frame');
  assert.equal(shell.dataset.dnPageShift, '380', 'the published shift is the measured drawer width');
});

test('the docked layout waits for the Enhanced Player bar or its stand-in to mount', async () => {
  const shell = await loadShellPreload({ windowWidth: 1280, drawerWidth: 380, player: false });
  shell.classes.add('dn-enhanced-player');
  shell.sideDrawers.push({});
  const rule = media('(min-width: 768px)');
  shell.sheets.push(sheet(rule));

  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 768px)', 'a drawer with no bar beside it does not dock the page');

  shell.player = true;
  shell.mutate();
  assert.equal(rule.media.mediaText, '(min-width: 1148px)', 'the page docks once the bar is mounted');
});

test('entering the Listening Room closes an open side drawer once, and the card can reopen it', async () => {
  const shell = await loadShellPreload();
  shell.sideDrawers.push({});
  shell.tab = 'queue';

  shell.setRootAttribute('data-dn-listening-room', true);
  assert.equal(shell.closes, 1, 'entering the room closes the drawer');
  assert.equal(shell.sideDrawers.length, 0);

  shell.sideDrawers.push({});
  shell.tab = 'queue';
  shell.mutate();
  assert.equal(shell.closes, 1, 'a drawer the card reopens stays open while the room is entered');
});

test('inside the Listening Room the drawer closes when the Enhanced Player starts to drop', async () => {
  for (const tab of ['queue', 'lyrics', 'eq']) {
    const shell = await loadShellPreload();
    shell.setRootAttribute('data-dn-listening-room', true);
    shell.sideDrawers.push({});
    shell.tab = tab;

    shell.setRootAttribute('data-dn-player-dropping', true);
    assert.equal(shell.closes, 1, `the ${tab} drawer closes when the bar drops`);
    assert.equal(shell.sideDrawers.length, 0);
  }
});

test('a drop outside the Listening Room leaves the side drawer open', async () => {
  const shell = await loadShellPreload();
  shell.sideDrawers.push({});
  shell.tab = 'queue';

  shell.setRootAttribute('data-dn-player-dropping', true);
  assert.equal(shell.closes, 0, 'the drawer stays open outside the room');
  assert.equal(shell.sideDrawers.length, 1);
});

test('the shell preload loads before the document root exists and defers its root work to DOM ready', async () => {
  const shell = await loadShellPreload({ rootless: true });
  assert.ok(shell.domReady.length > 0, 'the DOM-ready work is registered');
  assert.equal(shell.classes.has('dn-side-drawer-open'), false);
});
