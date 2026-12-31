const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSenderGuards, isDisplayCaptureFromOrigin, isMainFrameFromOrigin } = require('../lib/ipcSenders');

const expectedDocuments = {
  shell: 'file:///app/shell.html',
  launch: 'file:///app/launch.html',
  settings: 'file:///app/settings.html',
  serverError: 'file:///app/server-error.html'
};

function makeView(name) {
  const mainFrame = { url: expectedDocuments[name] };
  return {
    webContents: {
      id: name,
      mainFrame
    }
  };
}

function makeViews() {
  return {
    shell: makeView('shell'),
    launch: makeView('launch'),
    settings: makeView('settings'),
    serverError: makeView('serverError')
  };
}

function eventFor(view, senderFrame = view.webContents.mainFrame) {
  return {
    sender: view.webContents,
    senderFrame
  };
}

function guardsFor(views) {
  return createSenderGuards(() => views, expectedDocuments);
}

test('only the trusted shell main frame is a shell sender', () => {
  const views = makeViews();
  const guards = guardsFor(views);
  assert.equal(guards.isShellSender(eventFor(views.shell)), true);
  assert.equal(guards.isShellSender(eventFor(views.launch)), false);
  assert.equal(guards.isShellSender(eventFor(views.settings)), false);
});

test('only the trusted launcher main frame is a launch sender', () => {
  const views = makeViews();
  const guards = guardsFor(views);
  assert.equal(guards.isLaunchSender(eventFor(views.launch)), true);
  assert.equal(guards.isLaunchSender(eventFor(views.shell)), false);
  assert.equal(guards.isLaunchSender(eventFor(views.settings)), false);
});

test('trusted launcher, settings, and recovery main frames are local content', () => {
  const views = makeViews();
  const guards = guardsFor(views);
  assert.equal(guards.isLocalContentSender(eventFor(views.launch)), true);
  assert.equal(guards.isLocalContentSender(eventFor(views.settings)), true);
  assert.equal(guards.isLocalContentSender(eventFor(views.serverError)), true);
  assert.equal(guards.isLocalContentSender(eventFor(views.shell)), false);
});

test('subframes and unexpected documents are rejected', () => {
  const views = makeViews();
  const guards = guardsFor(views);
  const subframe = { url: expectedDocuments.launch };
  const navigatedFrame = { url: 'https://untrusted.example/' };

  assert.equal(guards.isLaunchSender(eventFor(views.launch, subframe)), false);
  assert.equal(guards.isLaunchSender(eventFor(views.launch, navigatedFrame)), false);
  assert.equal(guards.isLocalContentSender(eventFor(views.settings, navigatedFrame)), false);
});

test('a WebContents that is not one of the views is rejected by every guard', () => {
  const guards = guardsFor(makeViews());
  const stranger = { id: 'remote-page', mainFrame: { url: expectedDocuments.launch } };
  const event = { sender: stranger, senderFrame: stranger.mainFrame };

  assert.equal(guards.isShellSender(event), false);
  assert.equal(guards.isLaunchSender(event), false);
  assert.equal(guards.isSettingsSender(event), false);
  assert.equal(guards.isLocalContentSender(event), false);
});

test('missing views or missing sender frames are rejected', () => {
  const guards = guardsFor({
    shell: null,
    launch: undefined,
    settings: null,
    serverError: {}
  });
  assert.equal(guards.isShellSender(undefined), false);
  assert.equal(guards.isLaunchSender(undefined), false);
  assert.equal(guards.isSettingsSender(undefined), false);
  assert.equal(guards.isLocalContentSender(undefined), false);

  const views = makeViews();
  assert.equal(guardsFor(views).isLaunchSender({ sender: views.launch.webContents }), false);
});

test('guards read the current views on each call', () => {
  let views = { shell: null, launch: null, settings: null, serverError: null };
  const guards = createSenderGuards(() => views, expectedDocuments);
  const shell = makeView('shell');
  assert.equal(guards.isShellSender(eventFor(shell)), false);
  views = { ...views, shell };
  assert.equal(guards.isShellSender(eventFor(shell)), true);
});

test('remote media IPC accepts the configured remote main frame and rejects subframes', () => {
  const mainFrame = { url: 'https://music.example.com/album/1' };
  const webContents = { mainFrame };

  assert.equal(
    isMainFrameFromOrigin(
      { sender: webContents, senderFrame: mainFrame },
      webContents,
      'https://music.example.com'
    ),
    true
  );
  assert.equal(
    isMainFrameFromOrigin(
      { sender: webContents, senderFrame: { url: 'https://music.example.com/frame' } },
      webContents,
      'https://music.example.com'
    ),
    false
  );
  assert.equal(
    isMainFrameFromOrigin(
      { sender: webContents, senderFrame: { url: 'https://attacker.example/' } },
      webContents,
      'https://music.example.com'
    ),
    false
  );
});

test('display capture accepts only the configured remote main frame', () => {
  const mainFrame = { url: 'https://music.example.com/album/1' };
  const webContents = { mainFrame };

  assert.equal(isDisplayCaptureFromOrigin({ frame: mainFrame }, webContents, 'https://music.example.com'), true);
  assert.equal(isDisplayCaptureFromOrigin({ frame: null }, webContents, 'https://music.example.com'), false);
  assert.equal(isDisplayCaptureFromOrigin({}, webContents, 'https://music.example.com'), false);
  assert.equal(
    isDisplayCaptureFromOrigin({ frame: { url: 'https://music.example.com/frame' } }, webContents, 'https://music.example.com'),
    false
  );
  assert.equal(
    isDisplayCaptureFromOrigin({ frame: { url: 'https://attacker.example/' } }, webContents, 'https://music.example.com'),
    false
  );
});
