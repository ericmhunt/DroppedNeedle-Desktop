const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createServerHealth } = require('../main/serverHealth');
const { createServerPages } = require('../main/serverPages');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function fakeView() {
  return {
    webContents: {
      isDestroyed: () => false,
      loadURL: () => Promise.resolve(),
      loadFile: () => Promise.resolve()
    }
  };
}

function createStartupPages(savedUrl, calls) {
  return createServerPages({
    state: {
      mainWindow: null,
      shellView: null,
      activeContentView: null,
      launchView: null,
      remoteView: null,
      remoteServerIdentity: null,
      latestTrack: null,
      focusedPlayOpen: false
    },
    serverConfig: {
      getServerUrl() {
        return savedUrl;
      }
    },
    applicationTitle: 'DroppedNeedle',
    getServerIdentity: url => url,
    selectAppearanceServer(url) {
      calls.push(['appearance', url]);
    },
    getNativeWindowTitle: () => 'music.example.com',
    views: {
      closeSettingsView() {
        calls.push(['close-settings']);
      },
      createLaunchView() {
        calls.push(['launcher']);
        return fakeView();
      },
      createRemoteView(url) {
        calls.push(['remote', url]);
        return fakeView();
      },
      destroyContentView() {},
      showContentView() {}
    },
    health: {
      hasServerError: () => false,
      resetServerHealthState() {
        calls.push(['reset-health']);
      },
      showServerErrorView() {},
      startServerHealthMonitoring(url, options) {
        calls.push(['health', url, options]);
      },
      stopServerHealthMonitoring() {
        calls.push(['stop-health']);
      }
    },
    callbacks: {
      sendFocusedPlayState() {},
      clearDiscordPresence() {}
    }
  });
}

test('startup restores a saved remote session without loading the launcher first', () => {
  const calls = [];
  createStartupPages('https://music.example.com/', calls).loadConfiguredContent();

  assert.ok(calls.some(call => call[0] === 'remote'), 'saved server should load in the remote view');
  assert.ok(!calls.some(call => call[0] === 'launcher'), 'startup should not show the launcher for a saved server');
  const healthCall = calls.find(call => call[0] === 'health');
  assert.equal(healthCall[1], 'https://music.example.com/');
  assert.equal(healthCall[2].loadInitially, false);
  assert.equal(healthCall[2].checkImmediately, false);
});

test('startup shows the launcher when no server is saved', () => {
  const calls = [];
  createStartupPages('', calls).loadConfiguredContent();

  assert.ok(calls.some(call => call[0] === 'launcher'), 'startup should show the launcher without a saved server');
  assert.ok(!calls.some(call => call[0] === 'remote'), 'startup should not load a remote view without a saved server');
  assert.ok(!calls.some(call => call[0] === 'health'), 'startup should not monitor health without a saved server');
});

test('server health monitoring can start without an immediate startup verification', () => {
  let immediateChecks = 0;
  const health = createServerHealth({
    state: {},
    serverConfig: { getServerUrl: () => 'https://music.example.com/' },
    async verifyDroppedNeedleUrl() {
      immediateChecks++;
      return { valid: true };
    },
    getServerIdentity: url => url,
    views: {},
    callbacks: {}
  });

  try {
    health.startServerHealthMonitoring('https://music.example.com/', { loadInitially: false, checkImmediately: false });
    assert.equal(immediateChecks, 0, 'startup should not wait for or trigger an immediate preflight');
    health.stopServerHealthMonitoring();

    health.startServerHealthMonitoring('https://music.example.com/');
    assert.equal(immediateChecks, 1, 'other health-monitor starts should retain immediate checking by default');
  } finally {
    health.stopServerHealthMonitoring();
  }
});

test('Discord initialization does not block window creation or showing', () => {
  const lifecycleSource = fs.readFileSync(path.join(__dirname, '..', 'main', 'lifecycle.js'), 'utf8');
  assert.match(lifecycleSource, /app\.whenReady\(\)\.then\(onReady\)/);
  assert.match(mainSource, /void enqueueDiscordWork\(initializeDiscord\);/);
  assert.doesNotMatch(mainSource, /await enqueueDiscordWork\(initializeDiscord\)/);

  const windowSource = fs.readFileSync(path.join(__dirname, '..', 'main', 'window.js'), 'utf8');
  const start = windowSource.indexOf('function createWindow()');
  const end = windowSource.indexOf('\n  return { createWindow', start);
  const createWindow = windowSource.slice(start, end);
  assert.match(createWindow, /show: false/);
  assert.match(createWindow, /mainWindow\.once\('ready-to-show'/);
  assert.match(createWindow, /mainWindow\.show\(\)/);
});
