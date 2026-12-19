const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function extractFunction(name, nextBoundary) {
  const start = mainSource.indexOf(`function ${name}`);
  const end = mainSource.indexOf(nextBoundary, start);
  assert.notEqual(start, -1, `${name} should exist`);
  assert.ok(end > start, `${name} should have a function boundary`);
  return mainSource.slice(start, end);
}

test('startup restores a saved remote session without loading the launcher first', () => {
  const calls = [];
  const context = {
    stopServerHealthMonitoring() {
      calls.push(['stop-health']);
    },
    closeSettingsView() {
      calls.push(['close-settings']);
    },
    enqueueDiscordWork() {},
    clearDiscordActivity() {},
    serverConfig: {
      getServerUrl() {
        return 'https://music.example.com/';
      }
    },
    selectAppearanceServer(url) {
      calls.push(['appearance', url]);
    },
    isSupportedServerUrl(url) {
      return new URL(url).protocol === 'https:';
    },
    loadRemoteView(url) {
      calls.push(['remote', url]);
    },
    loadLaunchView() {
      calls.push(['launcher']);
    },
    startServerHealthMonitoring(url, options) {
      calls.push(['health', url, options]);
    },
    sendServerState() {
      calls.push(['server-state']);
    },
    isServerErrorState: false,
    currentServerErrorState: null,
    latestTrack: null,
    URL,
  };

  const source = extractFunction('loadConfiguredContent()', '\n// Every IPC handler');
  vm.runInNewContext(`${source}\nloadConfiguredContent();`, context);

  assert.ok(calls.some(call => call[0] === 'remote'), 'saved server should load in the remote view');
  assert.ok(!calls.some(call => call[0] === 'launcher'), 'startup should not show the launcher for a saved server');
  const healthCall = calls.find(call => call[0] === 'health');
  assert.equal(healthCall[1], 'https://music.example.com/');
  assert.equal(healthCall[2].loadInitially, false);
  assert.equal(healthCall[2].checkImmediately, false);
});

test('server health monitoring can start without an immediate startup verification', () => {
  let immediateChecks = 0;
  const context = {
    serverHealthGeneration: 0,
    pendingInitialServerLoadGeneration: null,
    serverHealthTimer: null,
    serverHealthCheckInterval: 15000,
    setInterval() {
      return 1;
    },
    checkServerHealth() {
      immediateChecks++;
    }
  };

  const source = extractFunction('startServerHealthMonitoring(', '\nfunction closeSettingsView');
  vm.runInNewContext(`${source}\nstartServerHealthMonitoring('https://music.example.com/', { loadInitially: false, checkImmediately: false });`, context);
  assert.equal(immediateChecks, 0, 'startup should not wait for or trigger an immediate preflight');

  vm.runInNewContext("startServerHealthMonitoring('https://music.example.com/');", context);
  assert.equal(immediateChecks, 1, 'other health-monitor starts should retain immediate checking by default');
});

test('Discord initialization does not block window creation or showing', () => {
  assert.match(mainSource, /app\.whenReady\(\)\.then\(\(\) => \{/);
  assert.doesNotMatch(mainSource, /await enqueueDiscordWork\(initializeDiscord\)/);

  const start = mainSource.indexOf('function createWindow()');
  const end = mainSource.indexOf('\n// Register a per-user launcher', start);
  const createWindow = mainSource.slice(start, end);
  assert.match(createWindow, /show: false/);
  assert.match(createWindow, /mainWindow\.once\('ready-to-show'/);
  assert.match(createWindow, /mainWindow\.show\(\)/);
});
