const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSenderGuards } = require('../ipcSenders');

function makeViews() {
  return {
    shell: { webContents: { id: 'shell' } },
    launch: { webContents: { id: 'launch' } },
    settings: { webContents: { id: 'settings' } },
    serverError: { webContents: { id: 'server-error' } }
  };
}

function guardsFor(views) {
  return createSenderGuards(() => views);
}

test('only the shell view is a shell sender', () => {
  const views = makeViews();
  const guards = guardsFor(views);
  assert.equal(guards.isShellSender(views.shell.webContents), true);
  assert.equal(guards.isShellSender(views.launch.webContents), false);
  assert.equal(guards.isShellSender(views.settings.webContents), false);
});

test('only the launch view is a launch sender', () => {
  const views = makeViews();
  const guards = guardsFor(views);
  assert.equal(guards.isLaunchSender(views.launch.webContents), true);
  assert.equal(guards.isLaunchSender(views.shell.webContents), false);
  assert.equal(guards.isLaunchSender(views.settings.webContents), false);
});

test('launch, settings, and server-error views are local content; the shell is not', () => {
  const views = makeViews();
  const guards = guardsFor(views);
  assert.equal(guards.isLocalContentSender(views.launch.webContents), true);
  assert.equal(guards.isLocalContentSender(views.settings.webContents), true);
  assert.equal(guards.isLocalContentSender(views.serverError.webContents), true);
  assert.equal(guards.isLocalContentSender(views.shell.webContents), false);
});

test('a WebContents that is not one of the views is rejected by every guard', () => {
  const guards = guardsFor(makeViews());
  const stranger = { id: 'remote-page' };
  assert.equal(guards.isShellSender(stranger), false);
  assert.equal(guards.isLaunchSender(stranger), false);
  assert.equal(guards.isLocalContentSender(stranger), false);
});

test('missing views reject every sender, including an undefined one', () => {
  const guards = guardsFor({ shell: null, launch: undefined, settings: null, serverError: { } });
  assert.equal(guards.isShellSender(undefined), false);
  assert.equal(guards.isLaunchSender(undefined), false);
  assert.equal(guards.isLocalContentSender(undefined), false);
});

test('guards read the current views on each call', () => {
  let views = { shell: null, launch: null, settings: null, serverError: null };
  const guards = createSenderGuards(() => views);
  const shell = { webContents: { id: 'shell' } };
  assert.equal(guards.isShellSender(shell.webContents), false);
  views = { ...views, shell };
  assert.equal(guards.isShellSender(shell.webContents), true);
});
