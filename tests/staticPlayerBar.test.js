'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function configFixture(initial = {}) {
  let contents = JSON.stringify(initial);
  let temporary;
  const fakeFs = {
    readFileSync: () => contents,
    writeFileSync: (_path, data) => { temporary = data; },
    chmodSync() {},
    renameSync: () => { contents = temporary; },
    existsSync: () => Boolean(contents),
    unlinkSync: () => { contents = ''; }
  };
  function load() {
    const module = { exports: {} };
    vm.runInNewContext(read('lib/serverConfig.js'), {
      module,
      require: name => name === 'electron' ? { app: { getPath: () => '/data' } }
        : name === 'fs' ? fakeFs : require(name)
    });
    return module.exports;
  }
  return { load, data: () => contents ? JSON.parse(contents) : {} };
}

function playerBarBlock(source) {
  const start = source.indexOf('// The static bar pins');
  const end = source.indexOf('function setupOverlayScrollbar()');
  assert.ok(start > 0 && end > start, 'player bar block should be extractable');
  return source.slice(start, end);
}

function styledNode() {
  return { style: { setProperty(name, value) { this[name] = value; } } };
}

test('enhanced player overrides Listening Room inset controls while preserving Colour the Record', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /data-dn-listening-room-inset\] \{ display: none !important; \}/);
  assert.match(block, /data-dn-listening-room-colour\] \{ display: inline-flex !important; \}/);
  assert.match(block, /data-dn-listening-room-sound\] \{ display: none !important; \}/);
  assert.match(block, /hasVolume[\s\S]*hasBass[\s\S]*hasTreble/);
  assert.match(block, /append\(colour\)/, 'the Colour the Record control is moved outside the hidden inset');
});

test('Listening Room only suppresses the empty stand-in when media is queued', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /function listeningRoomHasQueue\(controls\)/);
  assert.match(block, /const effectiveStandIn = standIn && !listeningRoom/);
  assert.match(block, /syncEmptyPlayerBar\(effectiveStandIn\)/);
  assert.match(block, /audio\[src\], video\[src\]/);
});

function contentNode(initialClasses = []) {
  const classes = new Set(initialClasses);
  const node = {
    adds: 0,
    classList: {
      contains: name => classes.has(name),
      add: name => {
        if (!classes.has(name)) node.adds += 1;
        classes.add(name);
      },
      remove: name => { classes.delete(name); }
    }
  };
  return node;
}

function playerBarContext({ enabled, signedIn = () => false, hasPlayer = () => true, onRefresh = () => {} }) {
  const listeners = {};
  const insertions = new Map();
  const removals = [];
  let emptyPlayer = null;
  let mainContent = null;
  let sidebarFooter = null;
  const context = {
    ipcRenderer: {
      sendSync: () => enabled,
      on: (channel, handler) => { listeners[channel] = handler; }
    },
    webFrame: {
      insertCSS: css => {
        const key = `css-${insertions.size + removals.length + 1}`;
        insertions.set(key, css);
        return key;
      },
      removeInsertedCSS: key => {
        removals.push(key);
        insertions.delete(key);
      }
    },
    document: {
      // The preload runs before the service renders, so the document root may not exist yet.
      documentElement: null,
      body: {
        append: element => { emptyPlayer = element; }
      },
      createElement: () => ({
        attributes: {},
        handlers: {},
        children: {},
        // The browser parses the stand-in markup; the fake only models the nodes that are styled through CSSOM.
        set innerHTML(_html) {
          this.children = {
            '[data-testid="cover-placeholder"]': styledNode(),
            'input[aria-label="Seek"]': styledNode(),
            'input[aria-label="Volume"]': styledNode()
          };
        },
        querySelector(selector) { return this.children[selector] || null; },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, handler) { this.handlers[type] = handler; },
        remove() { if (emptyPlayer === this) emptyPlayer = null; }
      }),
      querySelector: selector => {
        if (selector === '[data-dn-empty-player]') return emptyPlayer;
        if (selector === '[data-part="sidebar"]') return signedIn() ? {} : null;
        if (selector === '[data-part="player-bar"]') return hasPlayer() ? {
          querySelector: () => null
        } : null;
        if (selector === '.droppedneedle-main-content') return mainContent;
        if (selector === '.dn-rail__footer') return sidebarFooter;
        return null;
      }
    },
    onRefresh
  };
  vm.createContext(context);
  vm.runInContext(playerBarBlock(read('preload/primary-remote-preload.js')), context);
  return {
    run: code => vm.runInContext(code, context),
    context,
    insertions,
    removals,
    emptyPlayer: () => emptyPlayer,
    setMainContent: node => { mainContent = node; },
    setSidebarFooter: node => { sidebarFooter = node; },
    send: (channel, value) => listeners[channel](null, value)
  };
}

test('static player bar preference defaults on and persists only explicit changes', () => {
  const fixture = configFixture({ url: 'https://one.test/' });
  let config = fixture.load();
  assert.equal(config.getStaticPlayerBarEnabled(), true);

  config.setStaticPlayerBarEnabled(false);
  config = fixture.load();
  assert.equal(config.getStaticPlayerBarEnabled(), false);
  assert.equal(fixture.data().url, 'https://one.test/');

  config.setStaticPlayerBarEnabled(true);
  assert.equal(fixture.load().getStaticPlayerBarEnabled(), true);
});

test('static player bar CSS is inserted during preload, before any document root exists', () => {
  const bar = playerBarContext({ enabled: true });
  assert.equal(bar.insertions.size, 1, 'the preference applies at preload');
  const [css] = bar.insertions.values();
  assert.match(css, /:root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\) \{/);
  assert.equal(bar.context.document.documentElement, null, 'no DOM was needed for the first paint');
});

test('static player bar removes its standalone controls when the preference is off', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /function removeStaticFavouriteButton\(\)/, 'turning static mode off removes the standalone Favourite overlay');
  assert.match(block, /removeStaticFavouriteButton\(\)/, 'the player sync removes the standalone Favourite in floating mode');
  assert.match(block, /button && button\.parentElement\) button\.remove\(\)/, 'only the injected standalone Favourite is removed');
});

test('static player bar CSS is not inserted when the preference is off at startup', () => {
  const bar = playerBarContext({ enabled: false });
  assert.equal(bar.insertions.size, 0);
  assert.equal(bar.removals.length, 0);
});

test('static player bar CSS follows the preference and re-measures the scrollbar on visibility changes', () => {
  let signedIn = false;
  let hasPlayer = true;
  let refreshes = 0;
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => signedIn,
    hasPlayer: () => hasPlayer,
    onRefresh: () => { refreshes += 1; }
  });
  bar.run('refreshOverlayScrollbar = onRefresh;');
  bar.context.document.documentElement = {
    dataset: { theme: 'dark' },
    classList: { toggle() {} }
  };
  const shown = () => bar.insertions.size === 1;
  const barVisible = () => bar.run('playerBarVisible');

  bar.run('syncPlayerBar()');
  assert.equal(shown(), true);
  assert.equal(barVisible(), false, 'the login page is not the service shell');
  assert.equal(bar.emptyPlayer(), null, 'the login page gets no stand-in');
  assert.equal(refreshes, 0);

  signedIn = true;
  bar.run('syncPlayerBar()');
  assert.equal(barVisible(), true);
  assert.equal(refreshes, 1, 'scrollbar is re-measured when the bar becomes visible');
  assert.equal(bar.emptyPlayer(), null, 'a real player is never doubled by a stand-in');

  bar.run('syncPlayerBar()');
  assert.equal(refreshes, 1, 'unchanged visibility does not re-measure the scrollbar');

  hasPlayer = false;
  bar.run('syncPlayerBar()');
  assert.notEqual(bar.emptyPlayer(), null, 'an empty service shell gets the stand-in');
  assert.equal(barVisible(), true, 'the stand-in keeps the scrollbar reservation');
  assert.equal(refreshes, 1, 'visibility is unchanged when the stand-in replaces the player');

  hasPlayer = true;
  bar.context.document.documentElement.dataset.theme = 'unknown';
  bar.run('syncPlayerBar()');
  assert.equal(barVisible(), false, 'unsupported themes are not treated as the service shell');
  assert.equal(bar.emptyPlayer(), null, 'the stand-in is removed outside the service shell');
  assert.equal(refreshes, 2);

  bar.context.document.documentElement.dataset.theme = 'midnight';
  bar.run('syncPlayerBar()');
  assert.equal(barVisible(), true);
  assert.equal(refreshes, 3);

  bar.send('primary-player-bar-preference', false);
  assert.equal(shown(), false, 'turning the preference off removes the static CSS');
  assert.equal(bar.removals.length, 1);
  assert.equal(barVisible(), false);
  assert.equal(bar.emptyPlayer(), null);

  bar.send('primary-player-bar-preference', true);
  assert.equal(shown(), true, 'turning the preference back on inserts the CSS again');
  bar.send('primary-player-bar-preference', true);
  assert.equal(bar.insertions.size, 1, 'repeating the same preference does not stack CSS');
});

test('the enhanced player root class follows the preference so the docked drawer applies only with the bar', () => {
  const bar = playerBarContext({ enabled: true });
  const classes = new Set();
  bar.context.document.documentElement = {
    dataset: { theme: 'dark' },
    classList: {
      toggle: (name, force) => {
        if (force) classes.add(name);
        else classes.delete(name);
      }
    }
  };
  bar.run('syncEnhancedPlayerRootClass()');
  assert.equal(classes.has('dn-enhanced-player'), true, 'an enabled preference marks the root');

  bar.send('primary-player-bar-preference', false);
  assert.equal(classes.has('dn-enhanced-player'), false, 'turning the preference off clears the root class live');

  bar.send('primary-player-bar-preference', true);
  assert.equal(classes.has('dn-enhanced-player'), true, 'turning the preference back on restores the root class');

  assert.match(read('preload/primary-remote-preload.js'), /refreshOverlayScrollbar = setupOverlayScrollbar\(\);\s*syncEnhancedPlayerRootClass\(\);/,
    'the root class is also applied once the document exists');
});

test('empty player stand-in mirrors the real player bar with dashes, placeholder art and disabled controls', () => {
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => true,
    hasPlayer: () => false
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  bar.run('syncPlayerBar()');

  const stand = bar.emptyPlayer();
  assert.ok(stand, 'the stand-in is added to the service shell');
  assert.equal(stand.attributes['data-dn-empty-player'], '');
  assert.equal(stand.attributes['aria-label'], 'Player, nothing playing');
  assert.equal(stand.querySelector('[data-testid="cover-placeholder"]').style.backgroundImage, 'linear-gradient(315deg, var(--color-cover-3), var(--color-cover-2))', 'placeholder art is set through CSSOM');
  assert.equal(stand.querySelector('input[aria-label="Seek"]').style['--fill'], '0%', 'Seek fill is set through CSSOM');
  assert.equal(stand.querySelector('input[aria-label="Volume"]').style['--fill'], '100%', 'Volume fill is set through CSSOM');

  const html = bar.run('emptyPlayerBarHtml');
  const tags = [...html.matchAll(/<(?:button|input|span)\b(?:[^>"]|"[^"]*")*>/g)].map(match => match[0]);
  const tagFor = label => tags.find(tag => tag.includes(`aria-label="${label}"`));
  const isInert = label => /\sinert(\s|>)/.test(tagFor(label) || '');

  assert.match(html, /data-testid="cover-placeholder"[\s\S]*<circle cx="50" cy="50" r="46"/, 'missing artwork uses the service record icon');
  assert.doesNotMatch(html, /\sstyle=/, 'inline style attributes in HTML are blocked by the service CSP; the stand-in sets them through CSSOM');
  assert.match(html, /<p class="truncate text-\[0\.9375rem\][^"]*">-<\/p>/, 'title shows a dash');
  assert.match(html, /<a class="dn-player__link">-<\/a><span class="px-1" aria-hidden="true">\u00b7<\/span><a class="dn-player__link">-<\/a>/, 'album and artist show dashes as placeholder links, in the live element order');
  assert.doesNotMatch(html, />Track - of -</, 'track position is removed');
  assert.match(html, /dn-player__grid[\s\S]*dn-player__transport[\s\S]*dn-player__tools/, 'uses the real player layout');
  assert.equal((html.match(/class="[^"]*dn-player__rule/g) || []).length, 2, 'both rules are kept');
  assert.equal((html.match(/>0:00</g) || []).length, 2, 'both times read 0:00');
  assert.doesNotMatch(html, /dn-empty-player__|dn-player__tabs|Close player/, 'no stand-in-only classes and no tabs above the bar');

  for (const label of ['Previous', 'Play', 'Next', 'Favourite', 'Ratings', '1 star', '5 stars', 'Toggle queue', 'Toggle lyrics', 'Toggle sound', 'Toggle shuffle', 'Repeat: off', 'Skip by rating', 'More player options']) {
    assert.ok(tagFor(label), `${label} is rendered`);
    assert.match(tagFor(label), /\sdisabled[\s>]/, `${label} is disabled, so the service dims it`);
  }
  assert.ok(tagFor('Seek'), 'Seek is rendered');
  assert.ok(isInert('Seek'), 'Seek is inert');
  assert.ok(tagFor('Volume'), 'Volume is rendered');
  assert.ok(!isInert('Volume') && !/\sdisabled[\s>]/.test(tagFor('Volume')), 'Volume keeps its normal appearance');
  assert.doesNotMatch(html, /data-dn-toggle/, 'settings buttons keep no local state');
  assert.equal((html.match(/data-dn-static-favourite/g) || []).length, 1, 'one standalone Favourite button is rendered');
  assert.match(html, /data-dn-static-favourite[\s\S]*?Toggle queue/, 'the standalone Favourite button is placed before the Playlist button');
  const trackMetadata = html.slice(html.indexOf('data-part="player-bar-now"'), html.indexOf('data-part="player-bar-controls"'));
  assert.doesNotMatch(trackMetadata, /aria-label="Favourite"/, 'the Favourite button is removed from under the track metadata');
  assert.equal((html.match(/aria-disabled="true"/g) || []).length, 0, 'source details live only in the popup');
  assert.doesNotMatch(html, /Track details|data-dn-static-details/, 'the stand-in has no duplicate Track details control');
  assert.equal((html.match(/\sdisabled[\s>]/g) || []).length, 17, 'playback, favourite, stars, Ratings, Queue, Lyrics, Sound, Shuffle, Repeat, Skip by rating and the three-dot menu are native disabled; the service dims them');
});

test('the empty-player stand-in pads the service content only while it owns the padding class', () => {
  let signedIn = true;
  let hasPlayer = false;
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => signedIn,
    hasPlayer: () => hasPlayer
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  const padded = node => node.classList.contains('droppedneedle-player-visible');

  const content = contentNode();
  bar.setMainContent(content);
  bar.run('syncPlayerBar()');
  assert.equal(padded(content), true, 'the stand-in claims the padding class so rows clear the bar');
  assert.equal(content.adds, 1);

  bar.run('syncPlayerBar()');
  assert.equal(content.adds, 1, 're-syncing while the stand-in is shown does not write the class again');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(content), false, 'turning the bar off releases the class the stand-in added');

  bar.send('primary-player-bar-preference', true);
  assert.equal(padded(content), true, 'turning the bar back on claims the class again');

  const replaced = contentNode();
  bar.setMainContent(replaced);
  bar.run('syncPlayerBar()');
  assert.equal(padded(replaced), true, 'a re-rendered content element is claimed by the stand-in');

  hasPlayer = true;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'the live player replaces the stand-in');
  assert.equal(padded(replaced), true, 'the live player keeps the class, which the service owns');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(replaced), true, 'a claim released to the live player is not removed by the stand-in path');

  const serviceOwned = contentNode(['droppedneedle-player-visible']);
  bar.setMainContent(serviceOwned);
  bar.send('primary-player-bar-preference', true);
  hasPlayer = false;
  bar.run('syncPlayerBar()');
  assert.equal(serviceOwned.adds, 0, 'a class the service already set is not claimed again');
  assert.notEqual(bar.emptyPlayer(), null, 'the stand-in still appears');
  signedIn = false;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'leaving the service shell removes the stand-in');
  assert.equal(padded(serviceOwned), true, 'the class the service set is not removed when the stand-in did not add it');
});

test('the empty-player stand-in clears the sidebar footer with the same ownership as the content', () => {
  let signedIn = true;
  let hasPlayer = false;
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => signedIn,
    hasPlayer: () => hasPlayer
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  const padded = node => node.classList.contains('dn-rail__footer--player');

  const footer = contentNode();
  bar.setSidebarFooter(footer);
  bar.run('syncPlayerBar()');
  assert.equal(padded(footer), true, 'the stand-in claims the footer padding so sidebar links clear the bar');
  assert.equal(footer.adds, 1);

  bar.run('syncPlayerBar()');
  assert.equal(footer.adds, 1, 're-syncing while the stand-in is shown does not write the class again');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(footer), false, 'turning the bar off releases the footer class the stand-in added');

  bar.send('primary-player-bar-preference', true);
  assert.equal(padded(footer), true, 'turning the bar back on claims the footer class again');

  hasPlayer = true;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'the live player replaces the stand-in');
  assert.equal(padded(footer), true, 'the live player keeps the footer class, which the service owns');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(footer), true, 'a claim released to the live player is not removed by the stand-in path');

  const serviceOwned = contentNode(['dn-rail__footer--player']);
  bar.setSidebarFooter(serviceOwned);
  bar.send('primary-player-bar-preference', true);
  hasPlayer = false;
  bar.run('syncPlayerBar()');
  assert.equal(serviceOwned.adds, 0, 'a footer class the service already set is not claimed again');
  assert.notEqual(bar.emptyPlayer(), null, 'the stand-in still appears');
  signedIn = false;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'leaving the service shell removes the stand-in');
  assert.equal(padded(serviceOwned), true, 'the footer class the service set is not removed by the stand-in path');
});

test('volume reads label and value over its slider, with the same markup in the live bar and the stand-in', () => {
  const bar = playerBarContext({ enabled: true });
  const volumeBlock = markup => markup.match(/<div class="flex flex-col gap-1">[\s\S]*?<\/div>/)[0];
  const shape = markup => volumeBlock(markup).replace(/\svalue="[^"]*"/g, '').replace(/>[^<]+</g, '>_<');

  assert.equal(shape(bar.run('emptyPlayerBarHtml')), shape(read('tests/fixtures/service-player-bar.html')), 'the stand-in volume block uses the same elements and classes as the live bar');
  assert.ok(playerBarBlock(read('preload/primary-remote-preload.js')).includes('.dn-player__tools .items-baseline.justify-between { gap: .5rem; }'), 'the Volume label and value are spaced in both bars by the shared CSS');
});

test('volume slider width and divider follow the live bar breakpoints in both states', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const bar = playerBarContext({ enabled: true });
  const standIn = bar.run('emptyPlayerBarHtml');
  const service = read('tests/fixtures/service-player-bar.html');
  assert.match(standIn, /<input type="range" class="dn-range w-20 lg:w-28" min="0" max="100" value="100" aria-label="Volume">/, 'the stand-in slider uses the live width classes');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__tools input\[aria-label="Volume"\] \{ width: 5rem; \}/, 'the Volume slider is 5rem below lg in both bars');
  assert.match(block, /@media \(min-width: 1024px\) \{[\s\S]*?\$\{playerBarScope\} \.dn-player__tools input\[aria-label="Volume"\] \{ width: 7rem; \}/, 'the Volume slider is 7rem from lg up in both bars');
  assert.match(standIn, /<span class="dn-player__volume-head items-baseline justify-between" aria-hidden="true">/, 'the stand-in Volume label carries the live class, so the shared CSS shows it at 80rem like the live bar');
  assert.match(service, /<span class="dn-player__volume-head items-baseline justify-between" aria-hidden="true">/, 'the active fixture Volume label uses the live class');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__volume-head \{ display: none; \}/, 'the Volume label is hidden below 80rem in both states, as in the live bar');
  assert.match(block, /@media \(min-width: 1280px\) \{[\s\S]*?\$\{playerBarScope\} \.dn-player__tools \{ gap: 1\.25rem; \}\n\s*\$\{playerBarScope\} \.dn-player__volume-head \{ display: flex; \}/, 'the Volume label shows at 80rem and up in both states');
  assert.match(block, /@media \(min-width: 768px\) and \(max-width: 1279\.98px\) \{\n\s*\$\{playerBarScope\} \.dn-player__rule \{ display: none; \}\n\s*\$\{playerBarScope\} \.dn-player__tool-buttons \{ gap: \.25rem; \}/, 'between 48rem and 80rem the live bar hides every rule and tightens the tool buttons, and the stand-in does the same');
  assert.match(standIn, /<div class="dn-player__tool-buttons flex items-center gap-2">/, 'the stand-in tool buttons carry the live class the shared CSS targets');
  assert.match(service, /<div class="dn-player__tool-buttons flex items-center gap-2">/, 'the active fixture tool buttons carry the live class');
});

test('pending empty player volume is applied when the live player mounts', () => {
  const bar = playerBarContext({ enabled: true });
  const liveVolume = styledNode();
  liveVolume.dispatchEvent = () => {};
  const standIn = styledNode();
  let live = null;
  bar.context.Event = class { constructor(type, options = {}) { this.type = type; this.bubbles = options.bubbles; this.composed = options.composed; } };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-part="player-bar"]') return live;
    if (selector === '[data-dn-empty-player]') return standIn.parentElement ? standIn : null;
    return null;
  };

  bar.run(`
    playerVolume = 63;
    emptyPlayerVolumeDirty = true;
  `);
  live = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? liveVolume : null };
  bar.run('syncPlayerVolume()');

  assert.equal(liveVolume.value, '63');
  assert.equal(liveVolume.style['--fill'], '63%');
  assert.equal(bar.run('emptyPlayerVolumeDirty'), false);
});

test('empty player volume mirrors the last live player volume', () => {
  const bar = playerBarContext({ enabled: true });
  const liveVolume = styledNode();
  liveVolume.value = '42';
  const emptyVolume = styledNode();
  const live = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? liveVolume : null };
  const standIn = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? emptyVolume : null };
  let empty = false;
  bar.context.document.querySelector = selector => {
    if (selector === '[data-part="player-bar"]') return empty ? null : live;
    if (selector === '[data-dn-empty-player]') return empty ? standIn : null;
    return null;
  };

  bar.run('syncPlayerVolume()');
  empty = true;
  bar.run('syncPlayerVolume()');

  assert.equal(emptyVolume.value, '42');
  assert.equal(emptyVolume.style['--fill'], '42%');
});

test('empty player volume adjustments sync to the live player', () => {
  const bar = playerBarContext({ enabled: true });
  const liveVolume = styledNode();
  const emptyVolume = styledNode();
  const dispatched = [];
  const liveVolumePrototype = {};
  Object.defineProperty(liveVolumePrototype, 'value', {
    get() { return this._value; },
    set(value) { this._value = String(value); }
  });
  Object.setPrototypeOf(liveVolume, liveVolumePrototype);
  liveVolume.dispatchEvent = event => { dispatched.push(event.type); };
  emptyVolume.parentElement = { querySelector: () => ({ textContent: '' }) };
  const live = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? liveVolume : null };
  const standIn = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? emptyVolume : null };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-part="player-bar"]') return live;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };

  bar.context.Event = class { constructor(type, options = {}) { this.type = type; this.bubbles = options.bubbles; this.composed = options.composed; } };
  bar.run(`
    emptyVolume = document.querySelector('[data-dn-empty-player]').querySelector('input[aria-label="Volume"]');
    emptyVolume.value = '37';
    playerVolume = readPlayerVolume(emptyVolume);
    applyPlayerVolume(emptyVolume);
    emptyPlayerVolumeDirty = true;
    setLivePlayerVolume(playerVolume);
    emptyPlayerVolumeDirty = false;
  `);

  assert.equal(liveVolume.value, '37');
  assert.equal(liveVolume.style['--fill'], '37%');
  assert.deepEqual(dispatched, ['input', 'change']);
  assert.equal(bar.run('playerVolume'), 37);
  assert.equal(bar.run('emptyPlayerVolumeDirty'), false);
});

test('the divider after Volume is the only rule marked, found by document order', () => {
  const bar = playerBarContext({ enabled: true });
  const rule = position => ({
    position,
    attrs: {},
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; }
  });
  const left = rule(2);
  const right = rule(4);
  const volume = { compareDocumentPosition: node => node.position };
  const tools = {
    querySelector: selector => (selector === 'input[aria-label="Volume"]' ? volume : null),
    querySelectorAll: selector => (selector === '.dn-player__rule' ? [left, right] : [])
  };
  const player = { querySelector: selector => (selector === '.dn-player__tools' ? tools : null) };
  bar.context.Node = { DOCUMENT_POSITION_FOLLOWING: 4 };
  bar.context.document.querySelector = selector => (selector === '[data-part="player-bar"], [data-dn-empty-player]' ? player : null);

  bar.run('syncStaticVolumeDivider()');
  assert.equal(right.attrs['data-dn-volume-divider-hidden'], '');
  assert.equal(left.attrs['data-dn-volume-divider-hidden'], undefined, 'the divider left of Volume stays visible');
});

test('the Skip by rating wrapper is tagged once, so its popover centring rule matches without :has()', () => {
  const bar = playerBarContext({ enabled: true });
  let sets = 0;
  const wrapper = {
    attrs: {},
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { sets += 1; this.attrs[name] = value; }
  };
  const skip = { parentElement: wrapper };
  const player = { querySelector: selector => (selector === 'button[aria-label="Skip by rating"]' ? skip : null) };
  bar.context.document.querySelector = selector => (selector === '[data-part="player-bar"], [data-dn-empty-player]' ? player : null);

  bar.run('syncStaticSkipRating()');
  bar.run('syncStaticSkipRating()');
  assert.equal(wrapper.attrs['data-dn-skip-rating'], '');
  assert.equal(sets, 1, 'repeat passes leave the tag alone, so the document observer settles');
});

test('empty player stand-in styles reuse the real player breakpoints under its own scope', () => {
  const bar = playerBarContext({ enabled: true });
  const [css] = bar.insertions.values();
  assert.match(css, /:root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\) \.dn-player__tools \{[^}]*display: none; \}/, 'tools are hidden below 768px');
  assert.match(css, /@media \(min-width: 768px\) \{[\s\S]*?\[data-dn-empty-player\]\) \.dn-player__tools \{ display: flex;/);
  assert.match(css, /dn-empty-player\]\) \.dn-player__grid \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\)/, 'the base grid keeps three columns at every width so the transport stays centered');
  assert.doesNotMatch(css.slice(css.indexOf('@media (min-width: 1280px)')), /grid-template-columns/, 'no breakpoint overrides the grid columns');
  assert.match(css, /\[data-dn-empty-player\]\) \.dn-range::-webkit-slider-thumb \{/, 'the seek and volume thumbs match the real player');
  assert.doesNotMatch(css, /dn-empty-player__/);
  assert.doesNotMatch(read('preload/primary-remote-preload.js'), /dn-empty-player__/, 'the old stand-in class names are gone');
});

test('the track metadata reads song, artist, then album, with the separator hidden', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(read('tests/fixtures/service-player-bar.html'), /<p class="truncate[^"]*"><a class="dn-player__link" href="\/album\/id">Album<\/a><span class="px-1" aria-hidden="true">·<\/span><a class="dn-player__link" href="\/artist\/id">Artist<\/a><\/p>/, 'the service metadata line is album link, separator, then artist link');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now > \.min-w-0 > p:nth-of-type\(2\) \{ display: flex !important; flex-direction: column; \}/, 'the metadata line stacks its children');
  assert.match(block, /> p:nth-of-type\(2\) > a:first-of-type \{ order: 1; \}/, 'the album link is ordered after the artist link, so the artist sits on the second line');
  assert.match(block, /> p:nth-of-type\(2\) > span\[aria-hidden="true"\] \{ display: none; \}/, 'the middle dot separator is hidden');
});

test('empty player stand-in metadata mirrors the live metadata structure without a link target', () => {
  const bar = playerBarContext({ enabled: true });
  const metadataLine = markup => markup.match(/<p class="truncate text-xs[^"]*">[\s\S]*?<\/p>/)[0];
  const shape = markup => metadataLine(markup).replace(/\shref="[^"]*"/g, '').replace(/>[^<]+</g, '>_<');
  const live = read('tests/fixtures/service-player-bar.html');
  const standIn = bar.run('emptyPlayerBarHtml');

  assert.equal(shape(standIn), shape(live), 'the stand-in uses the same elements and order as the live bar, so the shared CSS stacks them alike');
  assert.doesNotMatch(metadataLine(standIn), /href/, 'the album and artist placeholders are not navigable links');
});

test('static player bar removes the file-format badge and keeps the playing bar tools in place', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now \.flex-wrap \{\n\s*display: none !important;/, 'the real and stand-in file-format badge is hidden in static mode');
  assert.match(block, /:root \[data-part="player-bar-now"\] \.dn-player__mono \{\n\s*display: none !important;/, 'the live track-position line is hidden under the track metadata');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now > \.min-w-0 \{ display: block !important; visibility: visible !important; opacity: 1 !important; \}/, 'live track metadata remains visible after playback starts');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now > \.min-w-0 > p \{ display: block !important;/, 'artist, album and track title paragraphs stay visible');
  assert.match(block, /:root \[data-dn-empty-player\] \[data-testid="cover-placeholder"\] \{ color: var\(--color-base-content\) !important; opacity: \.72; \}/, 'empty artwork remains visible in dark and midnight themes');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__transport > div:first-child \{\n\s*width: 100%; justify-content: center;/, 'the media controls are centered over the scrubber');
  assert.match(block, /@media \(min-width: 768px\) \{[\s\S]*?\.dn-player__transport > div:first-child \{\n\s*box-sizing: border-box; padding-right: 2\.5rem;/, 'desktop controls reserve the details-icon width so the combined cluster stays centered over the scrubber');
  assert.match(block, /button\[aria-label\*="avourite" i\][^}]*display: none !important;/, 'the real metadata and mobile Favourite buttons are hidden');
  assert.match(block, /function syncStaticFavouriteButton\(\)/, 'a live standalone Favourite control is synchronized');
  assert.match(block, /cluster\.prepend\(button\)/, 'the live standalone Favourite control is placed at the start of the tools cluster');
  assert.match(block, /current\.click\(\)/, 'the live standalone Favourite control activates the service Favourite button');
  assert.doesNotMatch(block, /dn-player__tools > div > span:first-child/, 'the queue slot has no reserved width, so the count pill cannot push the Lyrics and Sound buttons; the service positions the pill absolutely, so the gaps stay 0.5rem in both states');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__source \{\n\s*display: none !important;/, 'Local and FLAC move out of the bar and into the details popup');
  assert.match(block, /\$\{playerBarScope\} \[data-dn-volume-divider-hidden\] \{\n\s*display: none !important;/, 'the divider to the right of volume is hidden through a marker, not a sibling selector that depends on the service nesting');
  assert.match(block, /function syncStaticDetailsButton\(\)/, 'a live Track details control and popup are synchronized');
  assert.match(block, /if \(!player\) \{\n\s*removeStaticDetails\(\);\n\s*return;/, 'a missing player bar and stand-in removes the fixed details overlays');
  assert.match(block, /data-dn-static-details-live/, 'the live details control is identified as the static music control');
  assert.match(block, /panel\.offsetWidth \|\| 160/, 'the popup is measured to center it over the music icon');
  assert.match(block, /rect\.left \+ \(rect\.width \/ 2\)/, 'popup horizontal position is derived from the music icon center');
  assert.match(block, /repeatRect\.right \+ 8/, 'the live details control is positioned next to Repeat without mutating the service player DOM');
  assert.match(block, /window\.addEventListener\('resize', positionStaticDetailsOverlays\)/, 'the details icon follows window resizing');
  assert.match(block, /button\._dnStaticDetailsResizeObserver\.observe\(repeat\)/, 'the details icon follows the Repeat control layout');
  assert.match(block, /button\._dnStaticDetailsResizeObserver\.observe\(controls\)/, 'the details icon follows the media controls layout');
  assert.doesNotMatch(block, /insertAdjacentElement\('afterend', button\)/, 'details never mutate the service player control row');
  assert.match(block, /\[data-dn-details-source\]/, 'the popup consolidates the Local and FLAC source');
  assert.match(block, /<span>Format<\/span><strong data-dn-details-format>-<\/strong>/, 'Format is shown on a separate row below Source');
  assert.match(block, /sourceFormat = \(sourceParts\[1\] \|\| '-'\)\.toUpperCase\(\)/, 'Format values are uppercase');
  assert.match(block, /<span>Details<\/span><strong data-dn-details-file>-<\/strong>/, 'file details are shown on a row below Format');
  assert.match(block, /Lossless\|Mbps\|kHz\|Stereo/, 'Details use the remaining format badge tooltip values');
  assert.match(block, /formatText = \[sourceFormat !== '-' \? sourceFormat : '', losslessLabel\]/, 'Format combines the uppercase file format with Lossless');
  assert.match(block, /width: max-content; min-width: 12rem; max-width: calc\(100vw - 1rem\)/, 'popup grows horizontally without wrapping');
  assert.match(block, /grid-template-columns: auto minmax\(0, 1fr\)/, 'popup rows use a compact label/value grid');
  assert.match(block, /<span>Scrobble<\/span><strong data-dn-details-tracking>-<\/strong>/, 'Scrobble is shown below Details');
  assert.match(block, /data-dn-source-icon/, 'the popup renders the service source-specific icon next to the source name');
  assert.match(block, /const sourceSvg = source\?\.querySelector\?\.\('svg'\);\n\s*const sourceIcon = sourceSvg\?\.outerHTML/, 'the popup copies the original source SVG instead of replacing it');
  assert.match(block, /getComputedStyle\(sourceSvg\)/, 'the popup colours the icon from its own computed colour, not the label');
  assert.match(block, /setStyleIfChanged\(copiedIcon, 'color', sourceStyle\.color\);\n\s*setStyleIfChanged\(copiedIcon, 'stroke', sourceStyle\.stroke\);/, 'the copied SVG gets the resolved pill colour through CSSOM, since the service CSP blocks style attributes in HTML');
  assert.doesNotMatch(block, /sourceIconMarkup/, 'the colour is no longer applied through a wrapper span');
  assert.doesNotMatch(block, /setStyleIfChanged\(sourceLabel, 'color', sourceColor\)/, 'the source name keeps the popup text color');
  assert.match(block, /data-dn-scrobble-confirmed/, 'TRACKING uses a checkmark icon');
  assert.match(block, /data-dn-scrobble-tracked/, 'fully scrobbled state uses a separate green checkmark state');
  assert.match(block, /color: var\(--color-success, #4ade80\)/, 'fully scrobbled state is green');
  assert.match(block, /trackingText = 'TRACKED'/, 'tracked state is TRACKED');
  assert.match(block, /trackingText = 'TRACKING'/, 'pending state is TRACKING');
  assert.match(block, /d="M20 6 9 17l-5-5"/, 'the scrobble confirmation uses a visible checkmark path');
  assert.match(block, /trackingNow\.querySelectorAll\('span\[data-tip\], span, p, div, button'\)/, 'tracking lookup includes the tooltip badge and is bounded to track metadata');
  assert.match(block, /TRACKED\|SCROBBLED\|SENT\|CONFIRMED/, 'completed Scrobble states are recognized');
  assert.match(block, /data-tip/, 'the service Scrobble tooltip wrapper is recognized');
  assert.match(block, /getAttribute\?\.\('data-tip'\)/, 'the service data-tip state is read directly');
  assert.match(block, /TRACKING\|PENDING\|WAITING/, 'pending Scrobble states are recognized');
  assert.match(block, /\^SCROBBLING TO/, 'the completed ListenBrainz badge is recognized');
  assert.match(block, /let trackingText = 'TRACKING'/, 'unknown state defaults to TRACKING rather than a dash');
  assert.match(block, /setAttrIfChanged\(badge, 'data-dn-scrobble-hidden', ''\)/, 'the bottom Tracking badge is marked for hiding only after moving into the popup');
  assert.match(block, /\$\{playerBarScope\} \[data-dn-scrobble-hidden\] \{\s*display: none !important;/, 'the badge hide is a scoped CSS rule that lifts when the static bar is turned off');
  assert.doesNotMatch(block, /setStyleIfChanged\((?:match|parent|badge)/, 'the sync never writes inline display styles onto the service player DOM');
  assert.doesNotMatch(block, /player\.querySelectorAll\('\*'\)/, 'the details sync does not scan the entire player DOM');

  const bar = playerBarContext({ enabled: true });
  const html = bar.run('emptyPlayerBarHtml');
  assert.doesNotMatch(html, /title="No file"|No file|border-base-300/, 'the stand-in has no file-format badge');
});

// The remote preload runs these syncs from a document-wide MutationObserver. Any write they make
// re-triggers the observer, so a second pass over an unchanged page must write nothing.
function countingDom(favouriteSelector, scrobbleTip = 'Tracking', emptyQueue = false) {
  const counter = { writes: 0 };
  class El {
    constructor(tag) {
      this.tag = tag;
      this.attrs = {};
      this.children = [];
      this.parentElement = null;
      this._class = '';
      this._html = '';
      this._text = '';
      this._disabled = false;
      this._hidden = false;
      this.found = {};
      this.style = new Proxy({}, { set(target, key, value) { counter.writes += 1; target[key] = value; return true; } });
    }
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
    hasAttribute(name) { return name in this.attrs; }
    setAttribute(name, value) { counter.writes += 1; this.attrs[name] = String(value); }
    removeAttribute(name) { counter.writes += 1; delete this.attrs[name]; }
    get className() { return this._class; }
    set className(value) { counter.writes += 1; this._class = value; }
    get innerHTML() { return this._html; }
    set innerHTML(value) { counter.writes += 1; this._html = value; }
    get textContent() { return this._text; }
    set textContent(value) { counter.writes += 1; this._text = value; }
    get disabled() { return this._disabled; }
    set disabled(value) { counter.writes += 1; this._disabled = value; }
    get hidden() { return this._hidden; }
    set hidden(value) { counter.writes += 1; this._hidden = value; }
    get firstElementChild() { return this.children[0] || null; }
    append(child) { counter.writes += 1; child.parentElement = this; this.children.push(child); }
    prepend(child) { counter.writes += 1; child.parentElement = this; this.children.unshift(child); }
    insertAdjacentElement(position, child) { counter.writes += 1; child.parentElement = this.parentElement; const index = this.parentElement ? this.parentElement.children.indexOf(this) : -1; if (index >= 0) this.parentElement.children.splice(index + 1, 0, child); return child; }
    remove() { counter.writes += 1; }
    addEventListener() {}
    click() {}
    getBoundingClientRect() { return { left: 0, right: 100, top: 10, width: 40, height: 40 }; }
    querySelectorAll(selector) { return this.found[selector] || this.found['*'] || []; }
    querySelector(selector) {
      if (selector in this.found) return this.found[selector];
      const attribute = /^\[([\w-]+)\]$/.exec(selector);
      if (attribute) {
        const search = element => {
          for (const child of element.children) {
            if (attribute[1] in child.attrs) return child;
            const nested = search(child);
            if (nested) return nested;
          }
          return null;
        };
        return search(this);
      }
      if (selector.includes('data-dn-details-source') || selector.includes('data-dn-details-format') || selector.includes('data-dn-details-file') || selector.includes('data-dn-details-tracking')) {
        this.found[selector] = this.found[selector] || new El('strong');
        return this.found[selector];
      }
      return null;
    }
  }

  const cluster = new El('div');
  const tools = new El('div');
  tools.children.push(cluster);
  const repeat = new El('button');
  repeat.attrs['aria-label'] = 'Repeat: off';
  const controls = new El('div');
  repeat.parentElement = controls;
  controls.children.push(repeat);
  controls.found['button[aria-label*="Repeat" i]'] = repeat;
  const original = new El('button');
  original.attrs['aria-label'] = 'Remove from favourites';
  original._class = 'btn text-error';
  const source = new El('span');
  source._text = 'Local \u00b7 FLAC';
  // The service's Scrobble tooltip sits in the metadata row, beside the rating stars.
  const pill = new El('span');
  pill.attrs['data-tip'] = scrobbleTip;
  pill._text = scrobbleTip;
  const pillRow = new El('div');
  pillRow._text = `flac ${scrobbleTip}`;
  pillRow.children.push(pill);
  pill.parentElement = pillRow;
  pillRow.found['span[data-tip], span, p, div, button'] = pill;
  const formatBadge = new El('span');
  formatBadge.attrs.title = 'Lossless · 3.1 Mbps · 96 kHz · Stereo';
  const now = new El('div');
  now.found['*'] = [pillRow, pill, formatBadge];
  now.found['[title]'] = [formatBadge];
  const player = new El('div');
  player.children.push(tools);
  player.found = {
    '.dn-player__tools': tools,
    '[data-part="player-bar-controls"]': controls,
    '[data-part="player-bar-now"]': now,
    '.dn-player__source': source,
    [favouriteSelector]: original
  };
  const body = new El('body');
  let liveButton = null;
  let detailsPanel = null;
  const document = {
    body,
    createElement: tag => new El(tag),
    querySelector: selector => {
      if (selector === '[data-part="player-bar"]') return emptyQueue ? null : player;
      if (selector === '[data-dn-static-details-live]') {
        if (!liveButton) {
          liveButton = new El('button');
          liveButton.attrs['data-dn-static-details-live'] = '';
        }
        return liveButton;
      }
      if (selector === '[data-dn-static-details-popover]') {
        if (!detailsPanel) {
          detailsPanel = new El('section');
          detailsPanel.attrs['data-dn-static-details-popover'] = '';
          detailsPanel.found['[data-dn-details-source]'] = new El('strong');
          detailsPanel.found['[data-dn-details-format]'] = new El('strong');
          detailsPanel.found['[data-dn-details-file]'] = new El('strong');
          detailsPanel.found['[data-dn-details-tracking]'] = new El('strong');
        }
        return detailsPanel;
      }
      return body.querySelector(selector);
    }
  };
  if (emptyQueue) {
    const standIn = new El('section');
    standIn.attrs['data-dn-empty-player'] = '';
    standIn.found['[data-part="player-bar-controls"]'] = controls;
    body.children.push(standIn);
  }
  return { counter, document, cluster, body, pill, pillRow };
}

test('the service Scrobble badge is hidden by a scoped CSS hook, never by inline styles on its ancestors', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'));
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);

  assert.equal(dom.pill.attrs['data-dn-scrobble-hidden'], '', 'the Scrobble badge itself is marked for hiding');
  assert.equal(dom.pillRow.attrs['data-dn-scrobble-hidden'], undefined, 'the metadata row holding the badge is not marked');
  assert.equal(dom.pillRow.style.display, undefined, 'no inline display:none is written onto the metadata row, so title and artist survive turning the static bar off');
  assert.equal(dom.pill.style.display, undefined, 'the badge is hidden by the CSS hook rather than an inline style');
});

test('a completed ListenBrainz Scrobble badge reads as TRACKED and is removed from the metadata row', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'), 'Scrobbling to ListenBrainz');
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);

  assert.equal(dom.pill.attrs['data-dn-scrobble-hidden'], '', 'the completed badge is hidden from the metadata row');
  const tracking = dom.document.querySelector('[data-dn-static-details-popover]').found['[data-dn-details-tracking]'];
  assert.match(tracking.innerHTML, /data-dn-scrobble-tracked/, 'the popup shows the green TRACKED state');
  assert.doesNotMatch(tracking.innerHTML, /data-dn-scrobble-confirmed/, 'the popup does not show the pending TRACKING state');
});

test('static player bar centers the Skip by rating popup over its button', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /\[data-dn-skip-rating\] > :not\(button\) \{\s*left: 50% !important; right: auto !important; translate: -50% 0 !important;/);
  assert.doesNotMatch(block, /div:has\(> button\[aria-label="Skip by rating"\]\)/, 'the popover is centred by a tagged wrapper, not a :has() selector');
});

test('static player bar syncs are idempotent so the document MutationObserver cannot loop', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'));
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);

  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);
  assert.ok(dom.counter.writes > 0, 'the first pass builds the controls');
  assert.equal(dom.cluster.children.length, 1, 'one standalone Favourite button is created');
  assert.equal(dom.body.children.length, 2, 'one details button and one popup are created as fixed overlays');

  dom.counter.writes = 0;
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);
  assert.equal(dom.counter.writes, 0, 'repeat passes over an unchanged page write nothing, so the observer settles');
  assert.equal(dom.cluster.children.length, 1, 'repeat passes do not duplicate the Favourite button');
  assert.equal(dom.body.children.length, 2, 'repeat passes do not duplicate the fixed details overlays');
});

test('an active Favourite keeps the neutral button background and shows only a red filled heart', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'));
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);
  vm.runInContext('syncStaticFavouriteButton();', context);

  const favourite = dom.cluster.children[0];
  assert.equal(favourite.className, 'btn dn-btn-neutral dn-btn-md btn-square', 'the active button keeps the neutral class used by the other player buttons');
  assert.equal(favourite.attrs['aria-pressed'], undefined, 'aria-pressed is omitted so daisyUI does not tint the active button background');
  assert.match(favourite.innerHTML, /fill="currentColor"[^>]*text-error|text-error[^>]*fill="currentColor"/, 'the heart is filled and red when active');
});

test('the Track details icon stays on an empty queue as a disabled control that stays closed', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'), 'Tracking', true);
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);

  vm.runInContext('syncStaticDetailsButton();', context);
  const button = dom.body.children.find(child => 'data-dn-static-details-live' in child.attrs);
  const panel = dom.body.children.find(child => 'data-dn-static-details-popover' in child.attrs);
  assert.ok(button, 'the details icon is kept on the empty-queue stand-in');
  assert.equal(button.disabled, true, 'the details icon is disabled while nothing plays');
  assert.equal(panel.hidden, true, 'the details popup stays closed while nothing plays');
});

function classNames(markup) {
  return new Set([...markup.matchAll(/\sclass="([^"]*)"/g)].flatMap(([, value]) => value.split(/\s+/).filter(Boolean)));
}

test('empty player stand-in and its CSS only use classes the service player markup has', () => {
  const service = classNames(read('tests/fixtures/service-player-bar.html'));
  const bar = playerBarContext({ enabled: true });
  const [css] = bar.insertions.values();
  const standIn = classNames(bar.run('emptyPlayerBarHtml'));
  const styled = new Set([...css.matchAll(/\.(dn-[\w-]+)/g)].map(([, name]) => name));
  const missing = [...new Set([...standIn, ...styled])].filter(name => !service.has(name));
  assert.deepEqual(missing, [], 'classes the service player markup no longer has; refresh tests/fixtures/service-player-bar.html or update the stand-in');
});

test('static player bar CSS is injected through webFrame, not a style element the remote CSP can block', () => {
  const primary = read('preload/primary-remote-preload.js');
  assert.doesNotMatch(primary, /createElement\('style'\)/);
  assert.match(primary, /webFrame\.insertCSS\(staticPlayerBarCss\)/);
  assert.match(primary, /webFrame\.removeInsertedCSS\(staticPlayerBarCssKey\)/);
});

test('static player bar CSS pins the service player and hands page clearance to the service', () => {
  const primary = read('preload/primary-remote-preload.js');
  const block = playerBarBlock(primary);
  assert.match(block, /:root \{\s*--dn-static-bar-height: calc\(var\(--ms-player-height\) - 1\.5rem\);\s*--ms-player-clearance: calc\(var\(--dn-static-bar-height\) \+ var\(--ms-player-tabs-height\)\) !important;\s*\}/);
  assert.match(block, /const playerBarScope = ':root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\)';/, 'the service player and the stand-in share one selector scope');
  assert.match(block, /\$\{playerBarScope\} \{[\s\S]*?position: fixed !important;[\s\S]*?bottom: var\(--ms-bottom-nav-offset\) !important;[\s\S]*?transform: none !important;[\s\S]*?height: var\(--dn-static-bar-height\) !important;[\s\S]*?\}/);
  assert.match(block, /border-left: 0 !important; border-right: 0 !important; border-bottom: 0 !important;/);
  assert.doesNotMatch(block, /drawer-side|app-shell|padding-bottom|PLAYER_BAR_HEIGHT/);
  assert.match(primary, /const bottomInset = \(\) => \{\s*if \(!playerBarVisible\) return 14;\s*const bar = document\.querySelector\('\[data-part="player-bar"\], \[data-dn-empty-player\]'\);\s*return 14 \+ \(bar \? Math\.max\(0, window\.innerHeight - bar\.getBoundingClientRect\(\)\.top\) : 0\);\s*\};/);
});

test('static player bar follows the service breakpoints above and below the bottom nav', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /@media \(max-width: 767\.98px\) \{\s*:root \{ --dn-static-bar-height: calc\(var\(--ms-player-height\) - \.75rem\); \}\s*\}/);
  assert.doesNotMatch(block, /[\s;{]bottom: 0 !important/);
});

test('static player bar hides the native Close player button only in static mode', () => {
  const primary = read('preload/primary-remote-preload.js');
  assert.match(primary, /:root \[data-part="player-bar"\] button\[aria-label="Close player"\] \{\s*display: none !important;\s*\}/);
});

test('static player bar no longer builds a duplicate player or hides the service player inline', () => {
  const primary = read('preload/primary-remote-preload.js');
  for (const removed of ['createPlayerBar', 'renderPlayerBarTrack', 'setServiceFloatingPlayerHidden', 'hiddenServicePlayers']) {
    assert.doesNotMatch(primary, new RegExp(removed));
  }
  assert.doesNotMatch(primary, /setProperty\('display', 'none', 'important'\)/);
});

test('primary preload wires the preference channel and keeps the scrollbar thumb styles intact', () => {
  const primary = read('preload/primary-remote-preload.js');
  assert.match(primary, /ipcRenderer\.on\('primary-player-bar-preference'/);
  assert.match(primary, /refreshOverlayScrollbar = setupOverlayScrollbar\(\)/);
  assert.match(primary, /opacity:0;' \+\n\s*'pointer-events:none;cursor:default;touch-action:none;' \+/);
  assert.match(read('main.js'), /send\('primary-player-bar-preference'/);
});

test('Settings exposes the Player toggle through the local preload and persists with rollback', () => {
  const html = read('assets/settings.html');
  const settings = read('assets/settings.js');
  const localPreload = read('preload/local-preload.js');

  assert.match(html, /id="player-tab"[^>]*aria-controls="player-panel"/);
  assert.match(html, /id="player-panel"[^>]*aria-labelledby="player-tab"/);
  assert.match(html, /id="static-player-toggle"/);
  assert.match(html, /id="static-player-status-message"/);
  assert.match(localPreload, /getStaticPlayerBarEnabled: \(\) => ipcRenderer\.invoke\('get-static-player-bar'\)/);
  assert.match(localPreload, /setStaticPlayerBarEnabled: enabled => ipcRenderer\.invoke\('set-static-player-bar', enabled\)/);
  assert.match(settings, /window\.serverAPI\.setStaticPlayerBarEnabled\(enabled\)/);
  assert.match(settings, /staticPlayerToggle\.checked = !enabled;/);
  assert.match(settings, /staticPlayerToggle\.checked = await window\.serverAPI\.getStaticPlayerBarEnabled\(\)/);
});
