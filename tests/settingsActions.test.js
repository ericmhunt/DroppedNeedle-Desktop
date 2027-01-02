const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { createSenderGuards } = require('../lib/ipcSenders');
const { createDiscordPresence } = require('../lib/discordPresence');
const { registerAppIpcHandlers } = require('../main/ipc/app');
const { registerAppearanceIpcHandlers } = require('../main/ipc/appearance');
const { registerDiscordIpcHandlers } = require('../main/ipc/discord');
const { createServerAppearance } = require('../main/serverAppearance');

const releaseResponse = {
  data: {
    tag_name: 'v1.6.1',
    draft: false,
    body: '# DroppedNeedle Desktop 1.6.1\n\n- Verified server changes.',
    published_at: '2026-12-17T18:14:48Z'
  }
};

function createFakeUpdateService() {
  const calls = [];
  const state = { supported: true, status: 'idle', version: null, percent: null, error: null };
  const action = name => async () => {
    calls.push(name);
    return { ...state, lastAction: name };
  };
  return {
    calls,
    getState: () => {
      calls.push('getState');
      return { ...state };
    },
    checkForUpdate: action('check'),
    downloadUpdate: action('download'),
    installUpdate: action('install')
  };
}

function setup({ fetchRelease = async () => releaseResponse, updateService = createFakeUpdateService() } = {}) {
  const views = {
    settings: { webContents: { mainFrame: { url: 'file:///app/settings.html' } } },
    launch: { webContents: { mainFrame: { url: 'file:///app/launch.html' } } },
    serverError: { webContents: { mainFrame: { url: 'file:///app/server-error.html' } } },
    shell: { webContents: { mainFrame: { url: 'file:///app/shell.html' } } }
  };
  const guards = createSenderGuards(() => views, {
    settings: 'file:///app/settings.html',
    launch: 'file:///app/launch.html',
    serverError: 'file:///app/server-error.html',
    shell: 'file:///app/shell.html'
  });
  const handlers = new Map();
  const opened = [];
  const requests = [];
  const electronShell = { openExternal: async url => { opened.push(url); } };
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), on() {} };
  const senders = {
    isShellSender: guards.isShellSender,
    isLaunchSender: guards.isLaunchSender,
    isSettingsSender: guards.isSettingsSender,
    isLocalContentSender: guards.isLocalContentSender
  };
  registerAppIpcHandlers({
    ipcMain,
    app: { getVersion: () => '1.6.1' },
    shell: electronShell,
    axios: {
      get: async (url, options) => {
        requests.push({ url, options });
        return fetchRelease();
      }
    },
    senders,
    getAppImageUpdateService: () => updateService,
    openExternalUrl() { throw new Error('Unexpected external URL in this test.'); }
  });
  registerAppearanceIpcHandlers({
    ipcMain,
    senders,
    serverConfig: {},
    state: {},
    getServerIdentity: () => null,
    getServerAppearancePreferences: () => ({ noDecorations: true, largerText: true, squareCorners: true }),
    notifyServerAppearancePreferences() {}
  });
  registerDiscordIpcHandlers({
    ipcMain,
    senders,
    serverConfig: {},
    state: {},
    getDiscordConnectionStatus: () => 'connected',
    enqueueDiscordWork() {},
    initializeDiscord() {},
    disableDiscord() {},
    updateDiscordActivity() {},
    notifyDiscordConnectionStatus() {}
  });
  return {
    handler: handlers.get('open-project-repository'),
    versionHandler: handlers.get('check-latest-version'),
    notesHandler: handlers.get('get-current-release-notes'),
    appearanceHandler: handlers.get('get-server-appearance-preferences'),
    discordStatusHandler: handlers.get('get-discord-rpc-status'),
    updateStateHandler: handlers.get('get-app-update-state'),
    checkUpdateHandler: handlers.get('check-app-update'),
    downloadUpdateHandler: handlers.get('download-app-update'),
    installUpdateHandler: handlers.get('install-app-update'),
    updateService,
    requests,
    electronShell,
    opened,
    event: {
      sender: views.settings.webContents,
      senderFrame: views.settings.webContents.mainFrame
    },
    launcherEvent: {
      sender: views.launch.webContents,
      senderFrame: views.launch.webContents.mainFrame
    },
    errorEvent: {
      sender: views.serverError.webContents,
      senderFrame: views.serverError.webContents.mainFrame
    },
    shellEvent: {
      sender: views.shell.webContents,
      senderFrame: views.shell.webContents.mainFrame
    }
  };
}

test('version checks allow only the trusted launcher and settings main frames', async () => {
  const { versionHandler, event, launcherEvent, errorEvent, shellEvent, requests } = setup();
  for (const sender of [event, launcherEvent]) {
    assert.equal((await versionHandler(sender)).updateAvailable, false);
  }
  const remoteFrame = { url: 'https://untrusted.example/' };
  for (const sender of [
    errorEvent,
    shellEvent,
    { sender: { mainFrame: remoteFrame }, senderFrame: remoteFrame },
    { sender: launcherEvent.sender, senderFrame: { url: 'file:///app/launch.html' } },
    { sender: event.sender, senderFrame: { url: 'file:///app/settings.html' } }
  ]) {
    await assert.rejects(versionHandler(sender), /Unauthorized version check request/);
  }
  assert.equal(requests.length, 2);
});

test('Settings opens only the fixed desktop repository, ignoring renderer-supplied URLs', async () => {
  const { handler, event, opened } = setup();
  assert.equal(await handler(event, 'https://untrusted.example/'), true);
  assert.deepEqual(opened, ['https://github.com/ericmhunt/DroppedNeedle-Desktop']);
});

test('the repository action rejects launchers, remote senders, and settings subframes', async () => {
  const { handler, event, launcherEvent, opened } = setup();
  const remoteFrame = { url: 'https://untrusted.example/' };
  const rejected = [
    launcherEvent,
    { sender: { mainFrame: remoteFrame }, senderFrame: remoteFrame },
    { sender: event.sender, senderFrame: { url: 'file:///app/settings.html' } }
  ];
  for (const sender of rejected) {
    await assert.rejects(handler(sender), /Unauthorized project repository request/);
  }
  assert.deepEqual(opened, []);
});

test('browser launch failures propagate to Settings for visible feedback', async () => {
  const { handler, event, electronShell } = setup();
  electronShell.openExternal = async () => { throw new Error('Browser launch failed'); };
  await assert.rejects(handler(event), /Browser launch failed/);
});

test('release notes use the installed version and a fixed, bounded GitHub request', async () => {
  const { notesHandler, event, requests } = setup();
  const notes = await notesHandler(event, 'https://untrusted.example/', 'v9.9.9');
  assert.equal(requests[0].url, 'https://api.github.com/repos/ericmhunt/DroppedNeedle-Desktop/releases/tags/v1.6.1');
  assert.equal(requests[0].options.timeout, 10000);
  assert.equal(requests[0].options.maxRedirects, 0);
  assert.equal(requests[0].options.maxContentLength, 1024 * 1024);
  assert.equal(notes.version, '1.6.1');
  assert.equal(notes.body, releaseResponse.data.body);
  assert.equal(notes.publishedAt, '2026-12-17T18:14:48.000Z');
});

test('release notes reject unauthorized senders even after caching a successful response', async () => {
  const { notesHandler, event, launcherEvent, requests } = setup();
  const remoteFrame = { url: 'https://untrusted.example/' };
  const rejected = [
    launcherEvent,
    { sender: { mainFrame: remoteFrame }, senderFrame: remoteFrame },
    { sender: event.sender, senderFrame: { url: 'file:///app/settings.html' } }
  ];
  for (const sender of rejected) {
    await assert.rejects(notesHandler(sender), /Unauthorized release notes content request/);
  }
  assert.equal(requests.length, 0);
  await notesHandler(event);
  for (const sender of rejected) {
    await assert.rejects(notesHandler(sender), /Unauthorized release notes content request/);
  }
  assert.equal(requests.length, 1);
});

test('concurrent release-note requests share one fetch and successful notes are cached', async () => {
  let finish;
  const { notesHandler, event, requests } = setup({
    fetchRelease: () => new Promise(resolve => { finish = resolve; })
  });
  const first = notesHandler(event);
  const second = notesHandler(event);
  assert.equal(requests.length, 1);
  finish(releaseResponse);
  assert.equal((await first).body, releaseResponse.data.body);
  assert.equal((await second).body, releaseResponse.data.body);
  assert.equal((await notesHandler(event)).body, releaseResponse.data.body);
  assert.equal(requests.length, 1);
});

test('missing releases, rate limits, and network failures remain retryable', async () => {
  for (const status of [404, 403, 'ECONNABORTED']) {
    let attempts = 0;
    const { notesHandler, event, requests } = setup({
      fetchRelease: async () => {
        if (++attempts === 1) throw { response: { status } };
        return releaseResponse;
      }
    });
    if (status === 404) assert.equal(await notesHandler(event), null);
    else await assert.rejects(notesHandler(event), /Unable to retrieve release notes from GitHub/);
    assert.equal((await notesHandler(event)).body, releaseResponse.data.body);
    assert.equal(requests.length, 2);
  }
});

test('empty release bodies are not cached, and invalid release payloads are rejected', async () => {
  for (const data of [
    { ...releaseResponse.data, body: null },
    { ...releaseResponse.data, body: '  \n' },
    { ...releaseResponse.data, tag_name: 'v9.9.9' },
    { ...releaseResponse.data, draft: true },
    { ...releaseResponse.data, body: {} }
  ]) {
    let attempts = 0;
    const { notesHandler, event, requests } = setup({
      fetchRelease: async () => ++attempts === 1 ? { data } : releaseResponse
    });
    if (data.body == null || typeof data.body === 'string' && !data.body.trim()) {
      assert.equal((await notesHandler(event)).body.trim(), '');
    } else {
      await assert.rejects(notesHandler(event), /Unable to retrieve release notes from GitHub/);
    }
    assert.equal((await notesHandler(event)).body, releaseResponse.data.body);
    assert.equal(requests.length, 2);
  }
});

test('appearance snapshots allow only local pages; Discord diagnostics allow only Settings', () => {
  const { appearanceHandler, discordStatusHandler, event, launcherEvent, errorEvent, shellEvent } = setup();
  for (const localEvent of [event, launcherEvent, errorEvent, shellEvent]) {
    assert.equal(appearanceHandler(localEvent).largerText, true);
  }
  assert.equal(discordStatusHandler(event), 'connected');
  assert.throws(() => discordStatusHandler(launcherEvent), /Unauthorized/);
  const remoteFrame = { url: 'https://untrusted.example/' };
  for (const invalid of [
    { sender: { mainFrame: remoteFrame }, senderFrame: remoteFrame },
    { sender: event.sender, senderFrame: { url: 'file:///app/settings.html' } },
    { sender: launcherEvent.sender, senderFrame: { url: 'file:///app/launch.html' } },
    { sender: shellEvent.sender, senderFrame: { url: 'file:///app/shell.html' } }
  ]) {
    assert.throws(() => appearanceHandler(invalid), /Unauthorized/);
    assert.throws(() => discordStatusHandler(invalid), /Unauthorized/);
  }
});

test('appearance updates and server resets reach local views, skipping destroyed views', () => {
  const messages = [[], [], [], []];
  const view = index => ({
    webContents: {
      isDestroyed: () => false,
      send: (channel, preferences) => messages[index].push({ channel, preferences })
    }
  });
  let url = 'https://music.example.com/';
  const defaults = { noDecorations: false, largerText: false, squareCorners: false, theme: 'dark' };
  const state = {
    launchView: view(0),
    settingsView: view(1),
    serverErrorView: view(2),
    shellView: view(3)
  };
  const appearance = createServerAppearance({
    state,
    serverConfig: {
      getServerUrl: () => url,
      getServerTheme: identity => identity === 'https://other.example.com/' ? 'midnight' : 'dark'
    }
  });
  appearance.selectAppearanceServer(url);
  for (const sent of messages) sent.length = 0;
  appearance.stateBindings.serverAppearancePreferences.set({
    noDecorations: true, largerText: true, squareCorners: true, theme: 'dark'
  });

  appearance.notifyServerAppearancePreferences();
  assert.equal(messages[0][0].preferences.largerText, true);
  assert.equal(messages[1][0].preferences.squareCorners, true);
  url = 'https://other.example.com/';
  appearance.selectAppearanceServer(url);
  for (const sent of messages) {
    assert.equal(sent[1].channel, 'server-appearance-preferences');
    assert.deepEqual({ ...sent[1].preferences }, { ...defaults, theme: 'midnight' });
  }
  state.settingsView.webContents.isDestroyed = () => true;
  appearance.notifyServerAppearancePreferences();
  assert.equal(messages[0].length, 3);
  assert.equal(messages[1].length, 2);
});

function setupDiscord(t, { login = async () => {} } = {}) {
  let enabled = true;
  const clients = [];
  const statuses = [];
  const errors = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', (...args) => errors.push(args));
  class DiscordClient extends EventEmitter {
    constructor() {
      super();
      clients.push(this);
      this.isConnected = false;
      this.destroyed = false;
    }
    async login() {
      await login(this);
      this.isConnected = true;
      this.user = { clearActivity: async () => {} };
    }
    disconnect() {
      this.isConnected = false;
      this.user = undefined;
      this.emit('disconnected');
    }
    async destroy() {
      this.destroyed = true;
      this.disconnect();
    }
  }
  const presence = createDiscordPresence({
    clientId: 'test-client',
    serverConfig: { getDiscordRichPresenceEnabled: () => enabled },
    onStatusChange: () => statuses.push(presence.getDiscordConnectionStatus()),
    DiscordClient
  });
  return {
    api: presence, clients, statuses, errors,
    setEnabled(value) {
      enabled = value;
      statuses.push(presence.getDiscordConnectionStatus());
    }
  };
}

test('Discord diagnostics follow connection, loss, retry, and disable without stale-client updates', async t => {
  const { api, clients, statuses, setEnabled } = setupDiscord(t);
  assert.equal(api.getDiscordConnectionStatus(), 'disconnected');
  assert.equal(await api.initializeDiscord(), true);
  assert.deepEqual(statuses, ['connecting', 'connected']);
  clients[0].disconnect();
  assert.equal(api.getDiscordConnectionStatus(), 'disconnected');
  assert.equal(await api.initializeDiscord(), true);
  clients[0].emit('disconnected');
  assert.equal(api.getDiscordConnectionStatus(), 'connected');
  setEnabled(false);
  await api.disableDiscord();
  assert.equal(api.getDiscordConnectionStatus(), 'disabled');
  assert.equal(clients[1].destroyed, true);
  assert.ok(statuses.every(state => typeof state === 'string'));
});

test('failed Discord logins report disconnected, clean up, and remain retryable', async t => {
  let fail = true;
  const { api, clients, statuses } = setupDiscord(t, {
    login: async () => { if (fail) throw new Error('Simulated missing IPC channel'); }
  });
  assert.equal(await api.initializeDiscord(), false);
  assert.deepEqual(statuses, ['connecting', 'disconnected']);
  assert.equal(clients[0].destroyed, true);
  fail = false;
  assert.equal(await api.initializeDiscord(), true);
  assert.equal(api.getDiscordConnectionStatus(), 'connected');
});

test('disabling during a pending Discord login never reports connected', async t => {
  let finish;
  const { api, clients, statuses, setEnabled } = setupDiscord(t, {
    login: () => new Promise(resolve => { finish = resolve; })
  });
  const pending = api.initializeDiscord();
  setEnabled(false);
  finish();
  assert.equal(await pending, false);
  assert.equal(api.getDiscordConnectionStatus(), 'disabled');
  assert.equal(clients[0].destroyed, true);
  assert.equal(statuses.includes('connected'), false);
});

test('Discord shutdown tolerates the IPC channel closing while activity is being cleared', async t => {
  const { api, clients, errors } = setupDiscord(t);
  await api.initializeDiscord();
  clients[0].user.clearActivity = async () => clients[0].disconnect();
  await api.disableDiscord();
  assert.equal(clients[0].destroyed, true);
  assert.equal(api.getDiscordConnectionStatus(), 'disconnected');
  assert.deepEqual(errors, []);
});

test('application update IPC accepts only the Settings main frame', async () => {
  const { updateStateHandler, checkUpdateHandler, downloadUpdateHandler, installUpdateHandler, event, launcherEvent, errorEvent, shellEvent, updateService } = setup();
  const remoteFrame = { url: 'https://untrusted.example/' };
  const rejected = [
    launcherEvent,
    errorEvent,
    shellEvent,
    { sender: { mainFrame: remoteFrame }, senderFrame: remoteFrame },
    { sender: event.sender, senderFrame: { url: 'file:///app/settings.html' } }
  ];
  for (const handler of [updateStateHandler, checkUpdateHandler, downloadUpdateHandler, installUpdateHandler]) {
    for (const sender of rejected) {
      await assert.rejects(handler(sender), /Unauthorized application update request/);
    }
  }
  assert.deepEqual(updateService.calls, []);
});

test('application update IPC forwards Settings requests to the AppImage update service', async () => {
  const { updateStateHandler, checkUpdateHandler, downloadUpdateHandler, installUpdateHandler, event, updateService } = setup();
  assert.equal((await updateStateHandler(event)).supported, true);
  assert.equal((await checkUpdateHandler(event)).lastAction, 'check');
  assert.equal((await downloadUpdateHandler(event)).lastAction, 'download');
  assert.equal((await installUpdateHandler(event)).lastAction, 'install');
  assert.deepEqual(updateService.calls, ['getState', 'check', 'download', 'install']);
});
