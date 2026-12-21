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

test('cached theme survives restart, is server-scoped and is removed with the server', () => {
  const fixture = configFixture({ url: 'https://one.test/', discordRichPresence: false });
  let config = fixture.load();
  assert.equal(config.getServerTheme('https://one.test/'), 'dark');
  config.setServerTheme('https://one.test/', 'midnight');
  config = fixture.load();
  assert.equal(config.getServerTheme('https://one.test/'), 'midnight');
  assert.equal(config.getServerTheme('https://two.test/'), 'dark');
  config.setServerTheme('https://one.test/', 'arbitrary-css');
  assert.equal(config.getServerTheme('https://one.test/'), 'midnight');
  config.clearServerUrl();
  assert.deepEqual(fixture.data(), { discordRichPresence: false });
  assert.equal(config.getServerTheme('https://one.test/'), 'dark');
});

test('remote preloads install an overlay scrollbar below the desktop title bar', () => {
  for (const file of ['preload.js', 'primary-remote-preload.js']) {
    const source = read(file);
    assert.match(source, /id = 'dn-desktop-overlay-scrollbar'/);
    assert.match(source, /const topInset = 54/);
    assert.match(source, /width:4px/);
    assert.match(source, /right:3px/);
    assert.match(source, /cursor:default/);
    assert.match(source, /pointerenter/);
    assert.match(source, /rgba\(255,255,255,\.82\)/);
    assert.match(source, /window\.addEventListener\('scroll'/);
    assert.match(source, /thumb\.addEventListener\('pointerdown'/);
    assert.match(source, /setupOverlayScrollbar\(\)/);
  }
  const primary = read('primary-remote-preload.js');
  assert.match(read('preload.js'), /const bottomInset = 14/);
  assert.match(primary, /const bottomInset = \(\) => \{\s*if \(!playerBarVisible\) return 14;/);
  assert.match(primary, /scrollbar-width:\s*none\s*!important/);
  assert.match(primary, /html::-webkit-scrollbar/);
});

test('remote appearance reports only a supported root theme from the service shell', () => {
  const source = read('preload.js');
  const begin = source.indexOf('function readRemoteAppearancePreferences(');
  const end = source.indexOf("\nwindow.addEventListener('DOMContentLoaded'", begin);
  const rootElement = { dataset: { theme: 'light' } };
  let signedInShell = false;
  const context = {
    document: {
      documentElement: rootElement,
      querySelectorAll: () => [],
      querySelector: selector => selector === '[data-part="sidebar"]' && signedInShell ? {} : null
    },
    getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '16px' })
  };
  vm.createContext(context);
  vm.runInContext(source.slice(begin, end), context);
  const sample = () => context.readRemoteAppearancePreferences({});
  assert.equal(sample().theme, null);
  signedInShell = true;
  assert.equal(sample().theme, 'light');
  rootElement.dataset.theme = 'midnight';
  assert.equal(sample().theme, 'midnight');
  rootElement.dataset.theme = 'not-a-theme';
  assert.equal(sample().theme, null);
});

test('root theme changes are reported without waiting for the polling interval', () => {
  const source = read('preload.js');
  const readStart = source.indexOf('function readRemoteAppearancePreferences(');
  const readEnd = source.indexOf('\nfunction setupOverlayScrollbar()', readStart);
  const setupStart = source.lastIndexOf("window.addEventListener('DOMContentLoaded'");
  const rootElement = {
    dataset: { theme: 'dark' },
    append() {}
  };
  const reports = [];
  let observerCallback;
  let observed;
  let poll;
  let signedInShell = true;
  const context = {
    document: {
      documentElement: rootElement,
      createElement: () => ({ setAttribute() {}, style: { setProperty() {} } }),
      querySelectorAll: () => [],
      querySelector: selector => selector === '[data-part="sidebar"]' && signedInShell ? {} : null
    },
    window: { addEventListener: (type, callback) => {
      if (type === 'DOMContentLoaded') callback();
    } },
    ipcRenderer: { send: (channel, value) => {
      if (channel === 'remote-appearance-preferences') reports.push(value);
    } },
    MutationObserver: class {
      constructor(callback) { observerCallback = callback; }
      observe(target, options) { observed = { target, options }; }
    },
    getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '16px' }),
    setupAlbumArtworkPreview() {},
    setupOverlayScrollbar() {},
    handleExternalLink() {},
    navigator: {},
    setInterval: callback => { poll = callback; }
  };
  vm.runInNewContext(source.slice(readStart, readEnd) + source.slice(setupStart), context);
  assert.equal(observed.target, rootElement);
  assert.deepEqual(Array.from(observed.options.attributeFilter), ['data-theme']);
  assert.deepEqual(reports.map(report => report.theme), ['dark']);

  rootElement.dataset.theme = 'light';
  observerCallback();
  assert.deepEqual(reports.map(report => report.theme), ['dark', 'light']);
  observerCallback();
  assert.equal(reports.length, 2);
  signedInShell = false;
  rootElement.dataset.theme = 'midnight';
  observerCallback();
  assert.equal(reports.at(-1).theme, null);
  signedInShell = true;
  poll();
  assert.equal(reports.at(-1).theme, 'midnight');
});

test('remote updates are authorized, allowlisted, persisted and broadcast without clearing on missing theme', () => {
  const source = read('main.js');
  const start = source.indexOf("  ipcMain.on('remote-appearance-preferences'");
  const end = source.indexOf('\n  // External-link requests', start);
  assert.ok(start >= 0 && end > start);
  const saved = [];
  const order = [];
  let handler;
  let notifications = 0;
  const context = {
    ipcMain: { on: (_name, callback) => { handler = callback; } },
    isRemoteMainFrameSender: event => event.authorized,
    serverConfig: {
      getServerUrl: () => 'https://one.test/',
      setServerTheme: (...args) => { order.push('save'); saved.push(args); }
    },
    getServerIdentity: url => url,
    serverAppearanceServerIdentity: 'https://one.test/',
    serverAppearancePreferences: { noDecorations: false, largerText: false, squareCorners: false, theme: 'dark' },
    notifyServerAppearancePreferences: () => { order.push('notify'); notifications++; },
    console
  };
  vm.runInNewContext(source.slice(start, end), context);
  handler({ authorized: false }, { theme: 'light' });
  assert.equal(saved.length, 0);
  handler({ authorized: true }, { theme: 'light' });
  assert.deepEqual(saved, [['https://one.test/', 'light']]);
  assert.equal(notifications, 1);
  assert.deepEqual(order, ['notify', 'save']);
  handler({ authorized: true }, { theme: 'unexpected', largerText: true });
  assert.equal(context.serverAppearancePreferences.theme, 'light');
  assert.equal(saved.length, 1);
  context.serverAppearanceServerIdentity = 'https://other.test/';
  handler({ authorized: true }, { theme: 'midnight' });
  assert.equal(saved.length, 1);
});
