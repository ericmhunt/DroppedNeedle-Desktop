const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createViewManager } = require('../main/views');

const ROOT = path.join(__dirname, '..');

function fakeWebContents({ loadError = null } = {}) {
  return {
    sent: [],
    loaded: [],
    focused: 0,
    destroyed: false,
    once() {},
    send(channel, payload) { this.sent.push([channel, payload]); },
    focus() { this.focused++; },
    isDestroyed() { return this.destroyed; },
    destroy() { this.destroyed = true; },
    loadFile(file) {
      this.loaded.push(file);
      return loadError ? Promise.reject(loadError) : Promise.resolve();
    }
  };
}

function setup({ configured = true, loadError = null } = {}) {
  const created = [];
  class WebContentsView {
    constructor(options) {
      this.options = options;
      this.webContents = fakeWebContents({ loadError });
      created.push(this);
    }
    setBackgroundColor() {}
    setBounds(bounds) { this.bounds = bounds; }
  }

  const children = [];
  const mainWebContents = fakeWebContents();
  const state = {
    mainWindow: {
      webContents: mainWebContents,
      contentView: {
        addChildView: view => children.push(view),
        removeChildView: view => {
          const index = children.indexOf(view);
          if (index !== -1) children.splice(index, 1);
        }
      },
      getContentSize: () => [800, 600]
    },
    shellView: { webContents: fakeWebContents() },
    settingsView: null
  };

  const views = createViewManager({
    WebContentsView,
    state,
    topBarHeight: 40,
    callbacks: {
      hasServerUrl: () => configured,
      returnToLauncherSignIn() {},
      showServerErrorView() {},
      sendStaticPlayerBarPreference() {},
      onServerLoginComplete() {}
    }
  });

  return { ...views, state, created, children, mainWebContents, shellWebContents: state.shellView.webContents };
}

test('settings view does nothing without a configured server', () => {
  const env = setup({ configured: false });

  env.openSettingsView();

  assert.equal(env.created.length, 0);
  assert.equal(env.state.settingsView, null);
  assert.deepEqual(env.mainWebContents.sent, []);
});

test('settings view opens from the settings HTML and toggles closed', () => {
  const env = setup();

  env.openSettingsView();

  const [view] = env.created;
  assert.equal(env.state.settingsView, view);
  assert.deepEqual(env.children, [view]);
  assert.deepEqual(view.webContents.loaded, [path.join(ROOT, 'assets', 'settings.html')]);
  assert.deepEqual(view.bounds, { x: 16, y: 40, width: 768, height: 544 });
  assert.deepEqual(env.mainWebContents.sent, [['primary-settings-state', { open: true }]]);
  assert.deepEqual(env.shellWebContents.sent, [['settings-state', { open: true }]]);

  env.openSettingsView();

  assert.equal(env.created.length, 1);
  assert.equal(env.state.settingsView, null);
  assert.deepEqual(env.children, []);
  assert.equal(view.webContents.destroyed, true);
  assert.equal(env.mainWebContents.focused, 1);
  assert.deepEqual(env.mainWebContents.sent.at(-1), ['primary-settings-state', { open: false }]);
  assert.deepEqual(env.shellWebContents.sent.at(-1), ['settings-state', { open: false }]);
});

test('settings view closes when its HTML fails to load', async t => {
  t.mock.method(console, 'error', () => {});
  const env = setup({ loadError: new Error('missing settings') });

  env.openSettingsView();
  await new Promise(resolve => setImmediate(resolve));

  const [view] = env.created;
  assert.equal(env.state.settingsView, null);
  assert.deepEqual(env.children, []);
  assert.equal(view.webContents.destroyed, true);
  assert.deepEqual(env.shellWebContents.sent.at(-1), ['settings-state', { open: false }]);
});
