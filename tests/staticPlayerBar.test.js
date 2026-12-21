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
    vm.runInNewContext(read('serverConfig.js'), {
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

function playerBarContext({ enabled, signedIn = () => false, hasPlayer = () => true, onRefresh = () => {} }) {
  const listeners = {};
  const insertions = new Map();
  const removals = [];
  let emptyPlayer = null;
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
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, handler) { this.handlers[type] = handler; },
        remove() { if (emptyPlayer === this) emptyPlayer = null; }
      }),
      querySelector: selector => {
        if (selector === '[data-dn-empty-player]') return emptyPlayer;
        if (selector === '[data-part="sidebar"]') return signedIn() ? {} : null;
        if (selector === '[data-part="player-bar"]') return hasPlayer() ? {} : null;
        return null;
      }
    },
    onRefresh
  };
  vm.createContext(context);
  vm.runInContext(playerBarBlock(read('primary-remote-preload.js')), context);
  return {
    run: code => vm.runInContext(code, context),
    context,
    insertions,
    removals,
    emptyPlayer: () => emptyPlayer,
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
    dataset: { theme: 'dark' }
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

test('empty player stand-in mirrors the real player bar with dashes, placeholder art and disabled controls', () => {
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => true,
    hasPlayer: () => false
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' } };
  bar.run('syncPlayerBar()');

  const stand = bar.emptyPlayer();
  assert.ok(stand, 'the stand-in is added to the service shell');
  assert.equal(stand.attributes['data-dn-empty-player'], '');
  assert.equal(stand.attributes['aria-label'], 'Player, nothing playing');

  const html = bar.run('emptyPlayerBarHtml');
  const tags = [...html.matchAll(/<(?:button|input|span)\b(?:[^>"]|"[^"]*")*>/g)].map(match => match[0]);
  const tagFor = label => tags.find(tag => tag.includes(`aria-label="${label}"`));
  const isInert = label => /\sinert(\s|>)/.test(tagFor(label) || '');

  assert.match(html, /data-testid="cover-placeholder"[\s\S]*<circle cx="50" cy="50" r="46"/, 'missing artwork uses the service record icon');
  assert.match(html, /<p class="truncate text-\[0\.9375rem\][^"]*">-<\/p>/, 'title shows a dash');
  assert.match(html, />-<span class="px-1" aria-hidden="true">\u00b7<\/span>-</, 'artist and album show dashes');
  assert.match(html, />Track - of -</, 'track position shows dashes');
  assert.match(html, /dn-player__grid[\s\S]*dn-player__transport[\s\S]*dn-player__tools/, 'uses the real player layout');
  assert.equal((html.match(/class="[^"]*dn-player__rule/g) || []).length, 2, 'both rules are kept');
  assert.equal((html.match(/>0:00</g) || []).length, 2, 'both times read 0:00');
  assert.doesNotMatch(html, /dn-empty-player__|dn-player__tabs|Close player/, 'no stand-in-only classes and no tabs above the bar');

  for (const label of ['Previous', 'Play', 'Next', 'Favourite', '1 star', '5 stars', 'Toggle queue', 'Toggle lyrics', 'Toggle sound', 'Toggle shuffle', 'Repeat: off', 'Skip by rating']) {
    assert.ok(tagFor(label), `${label} is rendered`);
    assert.match(tagFor(label), /\sdisabled[\s>]/, `${label} is disabled, so the service dims it`);
  }
  assert.ok(tagFor('Seek'), 'Seek is rendered');
  assert.ok(isInert('Seek'), 'Seek is inert');
  assert.ok(tagFor('Volume'), 'Volume is rendered');
  assert.ok(!isInert('Volume') && !/\sdisabled[\s>]/.test(tagFor('Volume')), 'Volume keeps its normal appearance');
  assert.doesNotMatch(html, /data-dn-toggle/, 'settings buttons keep no local state');
  assert.equal((html.match(/aria-disabled="true"/g) || []).length, 2, 'source and file type are marked aria-disabled');
  assert.equal((html.match(/\sdisabled[\s>]/g) || []).length, 15, 'playback, favourite, stars, Queue, Lyrics, Sound, Shuffle, Repeat and Skip by rating are native disabled; the service dims them');
});

test('empty player stand-in styles reuse the real player breakpoints under its own scope', () => {
  const bar = playerBarContext({ enabled: true });
  const [css] = bar.insertions.values();
  assert.match(css, /:root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\) \.dn-player__tools \{ display: none; \}/, 'tools are hidden below 768px');
  assert.match(css, /@media \(min-width: 768px\) \{[\s\S]*?\[data-dn-empty-player\]\) \.dn-player__tools \{ display: flex;/);
  assert.match(css, /@media \(min-width: 1280px\) \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\)/);
  assert.match(css, /\[data-dn-empty-player\]\) \.dn-range::-webkit-slider-thumb \{/, 'the seek and volume thumbs match the real player');
  assert.doesNotMatch(css, /dn-empty-player__/);
  assert.doesNotMatch(read('primary-remote-preload.js'), /dn-empty-player__/, 'the old stand-in class names are gone');
});

test('empty player stand-in keeps the playing bar tools in the same slots', () => {
  const block = playerBarBlock(read('primary-remote-preload.js'));
  assert.doesNotMatch(block, /dn-player__tools > div > span:first-child/, 'the queue slot has no reserved width, so the count pill cannot push the Lyrics and Sound buttons; the service positions the pill absolutely, so the gaps stay 0.5rem in both states');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__source \{ min-width: 8rem; \}/, 'the source pill keeps its playing width from 1024px');
  assert.match(block, /:root \[data-dn-empty-player\] \.dn-player__now \.flex-wrap > span:first-child > span:first-child \{\n\s*min-width: 2\.75rem;/, 'the stand-in format pill holds the playing pill width, since its dash is narrower');
  assert.doesNotMatch(block, /\$\{playerBarScope\} \.dn-player__now \.flex-wrap/, 'the format pill width stays out of the shared rules, which would change the playing bar');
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
  // The "No file" badge state is not in the playing snapshot; its class exists in the service bundle.
  const unsnapshotted = new Set(['border-base-300']);
  const missing = [...new Set([...standIn, ...styled])].filter(name => !service.has(name) && !unsnapshotted.has(name));
  assert.deepEqual(missing, [], 'classes the service player markup no longer has; refresh tests/fixtures/service-player-bar.html or update the stand-in');
});

test('static player bar CSS is injected through webFrame, not a style element the remote CSP can block', () => {
  const primary = read('primary-remote-preload.js');
  assert.doesNotMatch(primary, /createElement\('style'\)/);
  assert.match(primary, /webFrame\.insertCSS\(staticPlayerBarCss\)/);
  assert.match(primary, /webFrame\.removeInsertedCSS\(staticPlayerBarCssKey\)/);
});

test('static player bar CSS pins the service player and hands page clearance to the service', () => {
  const primary = read('primary-remote-preload.js');
  const block = playerBarBlock(primary);
  assert.match(block, /:root \{\s*--dn-static-bar-height: calc\(var\(--ms-player-height\) - 1\.5rem\);\s*--ms-player-clearance: calc\(var\(--dn-static-bar-height\) \+ var\(--ms-player-tabs-height\)\) !important;\s*\}/);
  assert.match(block, /const playerBarScope = ':root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\)';/, 'the service player and the stand-in share one selector scope');
  assert.match(block, /\$\{playerBarScope\} \{[\s\S]*?position: fixed !important;[\s\S]*?bottom: var\(--ms-bottom-nav-offset\) !important;[\s\S]*?transform: none !important;[\s\S]*?height: var\(--dn-static-bar-height\) !important;[\s\S]*?\}/);
  assert.match(block, /border-left: 0 !important; border-right: 0 !important; border-bottom: 0 !important;/);
  assert.doesNotMatch(block, /drawer-side|app-shell|padding-bottom|PLAYER_BAR_HEIGHT/);
  assert.match(primary, /const bottomInset = \(\) => \{\s*if \(!playerBarVisible\) return 14;\s*const bar = document\.querySelector\('\[data-part="player-bar"\], \[data-dn-empty-player\]'\);\s*return 14 \+ \(bar \? Math\.max\(0, window\.innerHeight - bar\.getBoundingClientRect\(\)\.top\) : 0\);\s*\};/);
});

test('static player bar follows the service breakpoints above and below the bottom nav', () => {
  const block = playerBarBlock(read('primary-remote-preload.js'));
  assert.match(block, /@media \(max-width: 767\.98px\) \{\s*:root \{ --dn-static-bar-height: calc\(var\(--ms-player-height\) - \.75rem\); \}\s*\}/);
  assert.doesNotMatch(block, /[\s;{]bottom: 0 !important/);
});

test('static player bar hides the native Close player button only in static mode', () => {
  const primary = read('primary-remote-preload.js');
  assert.match(primary, /:root \[data-part="player-bar"\] button\[aria-label="Close player"\] \{\s*display: none !important;\s*\}/);
});

test('static player bar no longer builds a duplicate player or hides the service player inline', () => {
  const primary = read('primary-remote-preload.js');
  for (const removed of ['createPlayerBar', 'renderPlayerBarTrack', 'setServiceFloatingPlayerHidden', 'hiddenServicePlayers']) {
    assert.doesNotMatch(primary, new RegExp(removed));
  }
  assert.doesNotMatch(primary, /setProperty\('display', 'none', 'important'\)/);
});

test('primary preload wires the preference channel and keeps the scrollbar thumb styles intact', () => {
  const primary = read('primary-remote-preload.js');
  assert.match(primary, /ipcRenderer\.on\('primary-player-bar-preference'/);
  assert.match(primary, /refreshOverlayScrollbar = setupOverlayScrollbar\(\)/);
  assert.match(primary, /opacity:0;'\n\s*'pointer-events:none;cursor:default;touch-action:none;' \+/);
  assert.match(read('main.js'), /send\('primary-player-bar-preference'/);
});

test('Settings exposes the Player toggle through the local preload and persists with rollback', () => {
  const html = read('assets/settings.html');
  const settings = read('assets/settings.js');
  const localPreload = read('local-preload.js');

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
