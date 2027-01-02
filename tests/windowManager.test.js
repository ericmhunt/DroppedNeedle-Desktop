const assert = require('node:assert/strict');
const test = require('node:test');
const { createWindowManager } = require('../main/window');

function setup() {
  const windows = [];
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.calls = [];
      this.handlers = {};
      this.onceHandlers = {};
      this.destroyed = false;
      this.minimized = false;
      windows.push(this);
    }
    on(event, handler) { (this.handlers[event] ||= []).push(handler); }
    once(event, handler) { (this.onceHandlers[event] ||= []).push(handler); }
    emit(event) {
      for (const handler of this.handlers[event] || []) handler();
      for (const handler of this.onceHandlers[event] || []) handler();
      delete this.onceHandlers[event];
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.minimized; }
    restore() { this.calls.push('restore'); this.minimized = false; }
    show() { this.calls.push('show'); }
    focus() { this.calls.push('focus'); }
  }

  const calls = {
    layout: 0,
    closeSettings: 0,
    stopHealth: 0,
    resetHealth: 0,
    focusedPlayState: 0,
    discord: 0,
    loaded: 0,
    removed: []
  };
  const state = {
    mainWindow: null,
    shellView: null,
    launchView: null,
    remoteView: null,
    remoteServerIdentity: null,
    settingsView: null,
    activeContentView: null,
    serverErrorView: null,
    recoveryRemoteView: null,
    latestTrack: { title: 'Track' },
    focusedPlayOpen: true
  };

  const manager = createWindowManager({
    BrowserWindow,
    state,
    applicationTitle: 'DroppedNeedle Desktop',
    views: {
      layoutViews() { calls.layout++; },
      closeSettingsView() { calls.closeSettings++; },
      removeContentView(view) { calls.removed.push(view); }
    },
    callbacks: {
      stopServerHealthMonitoring() { calls.stopHealth++; },
      resetServerHealthState() { calls.resetHealth++; },
      sendFocusedPlayState() { calls.focusedPlayState++; },
      clearDiscordPresence() { calls.discord++; },
      loadConfiguredContent() { calls.loaded++; }
    }
  });

  return { ...manager, BrowserWindow, calls, state, windows };
}

test('second instance before any window exists only marks a pending focus', () => {
  const env = setup();

  env.handleSecondInstance();

  assert.equal(env.windows.length, 0);
  assert.equal(env.state.mainWindow, null);

  env.createWindow();

  assert.equal(env.windows.length, 1);
  assert.deepEqual(env.windows[0].calls, ['show', 'focus']);
  assert.equal(env.calls.loaded, 1);
});

test('second instance restores, shows, and focuses an existing window', () => {
  const env = setup();
  env.createWindow();
  const [win] = env.windows;
  win.minimized = true;

  env.handleSecondInstance();

  assert.equal(env.windows.length, 1);
  assert.deepEqual(win.calls, ['restore', 'show', 'focus']);
});

test('second instance recreates the window after it was destroyed', () => {
  const env = setup();
  env.createWindow();
  env.windows[0].destroyed = true;

  env.handleSecondInstance();

  assert.equal(env.windows.length, 2);
  assert.equal(env.state.mainWindow, env.windows[1]);
});

test('ready-to-show reveals the window and close tears down settings and health checks', () => {
  const env = setup();
  env.createWindow();
  const [win] = env.windows;

  win.emit('ready-to-show');
  assert.deepEqual(win.calls, ['show']);

  win.emit('close');
  assert.equal(env.calls.closeSettings, 1);
  assert.equal(env.calls.stopHealth, 1);
});

test('closed removes content views and clears window-owned state', () => {
  const env = setup();
  const shellView = { id: 'shell' };
  const settingsView = { id: 'settings' };
  env.state.shellView = shellView;
  env.state.settingsView = settingsView;
  env.createWindow();

  env.windows[0].emit('closed');

  assert.deepEqual(env.calls.removed, [shellView, settingsView]);
  assert.equal(env.state.mainWindow, null);
  assert.equal(env.state.shellView, null);
  assert.equal(env.state.settingsView, null);
  assert.equal(env.state.latestTrack, null);
  assert.equal(env.state.focusedPlayOpen, false);
  assert.equal(env.calls.resetHealth, 1);
  assert.equal(env.calls.focusedPlayState, 1);
  assert.equal(env.calls.discord, 1);
});

test('maximize and unmaximize report window state to the shell view', () => {
  const env = setup();
  const sent = [];
  env.state.shellView = { webContents: { send: (channel, payload) => sent.push([channel, payload]) } };
  env.createWindow();

  env.windows[0].emit('maximize');
  env.windows[0].emit('unmaximize');

  assert.deepEqual(sent, [
    ['window-state', { maximized: true }],
    ['window-state', { maximized: false }]
  ]);
});

test('resize re-lays out the views', () => {
  const env = setup();
  env.createWindow();

  env.windows[0].emit('resize');

  assert.equal(env.calls.layout, 1);
});
