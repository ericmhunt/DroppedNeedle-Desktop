const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-settings-test-'));
app.setPath('userData', scratch);
app.disableHardwareAcceleration();

const calls = [];
let failDiscordSave = false;
let failFocusedPlaySave = false;
let failUpdateCheck = false;
let failRepositoryOpen = false;
let updateAvailable = false;
let releaseNotesRequests = 0;
let pendingReleaseNotes;
let finishVerification;
let finishAppearance;
let finishDiscordStatus;
let window;
let appUpdateState = { supported: false, status: 'unsupported', version: null, percent: null, error: null };
let failAppUpdateDownload = false;
let failAppUpdateInstall = false;

const handlers = {
  'get-app-version': () => '1.6.1',
  'get-app-package-kind': () => 'app',
  'get-server-url': () => 'https://music.example.com/',
  'get-discord-rich-presence': () => true,
  'get-static-player-bar': () => true,
  'set-static-player-bar': (_event, enabled) => enabled,
  'get-focused-play-view': () => 'album-art',
  'set-focused-play-view': (_event, view) => {
    calls.push(['focused-play', view]);
    if (failFocusedPlaySave) throw new Error('Simulated Focused Play write failure');
    return view;
  },
  'get-server-appearance-preferences': () => new Promise(resolve => { finishAppearance = resolve; }),
  'get-discord-rpc-status': () => new Promise(resolve => { finishDiscordStatus = resolve; }),
  'set-discord-rich-presence': (_event, enabled) => {
    calls.push(['discord', enabled]);
    if (failDiscordSave) throw new Error('Simulated preference write failure');
    window.webContents.send('discord-rpc-status', enabled ? 'connecting' : 'disabled');
  },
  'check-latest-version': () => {
    if (failUpdateCheck) throw new Error('Simulated update check failure');
    return { updateAvailable, latestVersion: '1.6.2' };
  },
  'open-release-notes': () => { calls.push(['release']); },
  'get-app-update-state': () => appUpdateState,
  'check-app-update': () => {
    calls.push(['app-update', 'check']);
    return appUpdateState;
  },
  'download-app-update': () => {
    calls.push(['app-update', 'download']);
    if (failAppUpdateDownload) throw new Error('Simulated download transport failure');
    appUpdateState = { ...appUpdateState, status: 'downloaded', percent: 100, error: null };
    return appUpdateState;
  },
  'install-app-update': () => {
    calls.push(['app-update', 'install']);
    if (failAppUpdateInstall) {
      appUpdateState = { ...appUpdateState, error: 'Unable to install the update. The current version is unchanged.' };
    } else {
      appUpdateState = { ...appUpdateState, status: 'installing', error: null };
    }
    return appUpdateState;
  },
  'get-current-release-notes': () => {
    releaseNotesRequests += 1;
    return new Promise((resolve, reject) => { pendingReleaseNotes = { resolve, reject }; });
  },
  'open-project-repository': () => {
    calls.push(['repository']);
    if (failRepositoryOpen) throw new Error('Simulated browser launch failure');
  },
  'verify-server-url': (_event, url) => {
    calls.push(['verify', url]);
    return new Promise(resolve => { finishVerification = resolve; });
  },
  'set-server-url': (_event, url) => { calls.push(['save', url]); },
  'clear-server-url': () => { calls.push(['remove']); }
};

for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);
ipcMain.on('close-settings', () => { calls.push(['close']); });
ipcMain.on('reload-app', () => { calls.push(['reload']); });

async function evaluate(fn, ...args) {
  return window.webContents.executeJavaScript(`(${fn})(${args.map(arg => JSON.stringify(arg)).join(',')})`);
}

async function waitFor(fn, ...args) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await evaluate(fn, ...args)) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${fn}`);
}

async function click(id) {
  await evaluate(id => document.getElementById(id).click(), id);
}

async function key(id, key) {
  await evaluate((id, key) => {
    document.getElementById(id).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  }, id, key);
}

async function setViewport(width, height) {
  window.setContentSize(width, height);
  await window.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: false
  });
}

// Mirrors the state object the main process publishes for AppImage builds.
function appImageUpdateState(status, changes = {}) {
  return { supported: true, status, version: '1.6.2', percent: null, error: null, ...changes };
}

async function setAppUpdateState(state) {
  appUpdateState = state;
  window.webContents.send('app-update-state', state);
}

async function run() {
  await app.whenReady();
  window = new BrowserWindow({
    show: false,
    width: 1100,
    height: 760,
    useContentSize: true,
    webPreferences: {
      preload: path.join(root, 'preload', 'local-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: true
    }
  });
  const rendererErrors = [];
  const outboundRequests = [];
  window.webContents.session.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      outboundRequests.push(details.url);
      callback({ cancel: true });
    }
  );
  window.webContents.on('console-message', details => {
    if (details.level === 'error' && !details.message.includes('Simulated')) {
      rendererErrors.push(details.message);
    }
  });
  await window.loadFile(path.join(root, 'assets/settings.html'));
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await setViewport(1100, 760);
  const fontLoads = await evaluate(async () => {
    const results = [];
    for (const [family, weights] of [['Anton', [400]], ['Inter', [400, 600, 700]], ['IBM Plex Mono', [400, 600]]]) {
      for (const weight of weights) {
        for (const text of ['Settings', '\u0100']) {
          const faces = await document.fonts.load(`${weight} 16px "${family}"`, text);
          results.push({ family, weight, text, loaded: faces.length > 0 && faces.every(face => face.status === 'loaded') });
        }
      }
    }
    await document.fonts.ready;
    return results;
  });
  assert.ok(fontLoads.every(result => result.loaded), `Bundled service fonts failed to load: ${JSON.stringify(fontLoads)}`);
  console.log('PASS: bundled display, body, and mono fonts load locally, including extended Latin and supported weights');
  await waitFor(() => document.getElementById('app-version').textContent === 'v1.6.1-app' &&
    !document.getElementById('discord-presence-toggle').disabled &&
    document.getElementById('version-status-message').textContent === "You're on the latest version.");

  const footerStatus = await evaluate(() => {
    const version = document.getElementById('version-status');
    const icon = version.querySelector('svg');
    return {
      beforeVersion: version.getBoundingClientRect().right <= document.getElementById('app-version').getBoundingClientRect().left,
      iconColor: getComputedStyle(icon).color,
      aboutIconColor: getComputedStyle(document.querySelector('#about-update-status svg')).color,
      iconPath: document.getElementById('version-status-symbol').getAttribute('d'),
      aboutPath: document.getElementById('about-update-symbol').getAttribute('d'),
      hiddenText: getComputedStyle(document.getElementById('version-status-message')).clipPath,
      title: version.title,
      about: document.getElementById('about-update-message').textContent
    };
  });
  assert.equal(footerStatus.beforeVersion, true);
  assert.equal(footerStatus.iconColor, footerStatus.aboutIconColor);
  assert.equal(footerStatus.iconPath, footerStatus.aboutPath);
  assert.equal(footerStatus.hiddenText, 'inset(50%)');
  assert.equal(footerStatus.title, footerStatus.about);
  assert.equal(footerStatus.about, "You're on the latest version.");

  finishAppearance({ noDecorations: true, largerText: true, squareCorners: true });
  finishDiscordStatus('disconnected');
  await waitFor(() => document.documentElement.classList.contains('server-appearance-larger-text') &&
    document.getElementById('discord-connection-state').textContent === 'Not connected');
  assert.equal(await evaluate(() => getComputedStyle(document.documentElement).fontSize), '18px');
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.settings-card')).borderRadius), '0px');
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.settings-header'), '::before').content), 'none');
  window.webContents.send('server-appearance-preferences', {});
  await waitFor(() => !document.documentElement.classList.contains('server-appearance-larger-text'));
  assert.equal(await evaluate(() => getComputedStyle(document.documentElement).fontSize), '16px');
  assert.notEqual(await evaluate(() => getComputedStyle(document.querySelector('.settings-card')).borderRadius), '0px');
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.settings-header'), '::before').content), 'none');
  console.log('PASS: initial server appearance hints and live reset restore default typography and corners without header decoration');

  const disabledSaveStyle = await evaluate(() => {
    const button = document.getElementById('save-button');
    const style = getComputedStyle(button);
    const reference = document.createElement('span');
    reference.style.background = 'color-mix(in oklab, var(--white) 10%, transparent)';
    reference.style.color = 'var(--muted)';
    reference.style.borderColor = 'var(--border)';
    document.body.appendChild(reference);
    const expected = getComputedStyle(reference);
    const result = {
      disabled: button.disabled,
      background: style.backgroundColor,
      color: style.color,
      border: style.borderColor,
      expectedBackground: expected.backgroundColor,
      expectedColor: expected.color,
      expectedBorder: expected.borderColor
    };
    reference.remove();
    return result;
  });
  assert.equal(disabledSaveStyle.disabled, true);
  assert.equal(disabledSaveStyle.background, disabledSaveStyle.expectedBackground);
  assert.equal(disabledSaveStyle.color, disabledSaveStyle.expectedColor);
  assert.equal(disabledSaveStyle.border, disabledSaveStyle.expectedBorder);

  assert.equal(await evaluate(() => document.activeElement === document.querySelector('[role="dialog"]')), true);
  assert.equal(await evaluate(() => getComputedStyle(document.getElementById('server-tab')).textDecorationLine), 'none');
  await evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true })));
  assert.equal(await evaluate(() => document.activeElement.id), 'app-version');
  await evaluate(() => document.querySelector('[role="dialog"]').focus());
  await evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })));
  assert.equal(await evaluate(() => document.activeElement.id), 'close-settings-button');
  assert.equal(releaseNotesRequests, 0, 'release notes must load only when About is opened');
  await evaluate(() => {
    const input = document.getElementById('server-url');
    input.value = 'https://replacement.example.com/';
    input.dispatchEvent(new Event('input'));
  });
  await click('integrations-tab');
  assert.equal(await evaluate(() => document.getElementById('server-panel').hidden), true);
  assert.equal(await evaluate(() => document.getElementById('integrations-panel').hidden), false);
  await key('integrations-tab', 'ArrowDown');
  assert.equal(await evaluate(() => document.activeElement.id), 'about-tab');
  assert.equal(await evaluate(() => document.getElementById('about-tab').textContent.trim()), 'About');
  assert.equal(await evaluate(() => document.querySelector('#about-panel h2').textContent), 'About');
  await key('about-tab', 'Home');
  assert.equal(await evaluate(() => document.activeElement.id), 'server-tab');
  assert.equal(await evaluate(() => getComputedStyle(document.getElementById('server-tab')).textDecorationLine), 'none');
  assert.notEqual(await evaluate(() => getComputedStyle(document.getElementById('server-tab')).boxShadow), 'none');
  assert.equal(await evaluate(() => document.getElementById('server-url').value), 'https://replacement.example.com/');
  assert.equal(await evaluate(() => document.getElementById('save-button').disabled), false);
  assert.notEqual(await evaluate(() => getComputedStyle(document.getElementById('save-button')).backgroundColor), disabledSaveStyle.background);
  console.log('PASS: Server save button changes from muted disabled styling to its active accent');
  assert.deepEqual(calls, [], 'changing sections must not persist a pending server edit');
  console.log('PASS: section navigation, keyboard selection, and pending URL preservation');

  await click('integrations-tab');
  for (const [state, label] of [
    ['connecting', 'Connecting...'], ['connected', 'Connected'],
    ['disconnected', 'Not connected'], ['disabled', 'Disabled'], ['unexpected', 'Unavailable']
  ]) {
    window.webContents.send('discord-rpc-status', state);
    await waitFor(label => document.getElementById('discord-connection-state').textContent === label, label);
    assert.equal(await evaluate(() => document.getElementById('discord-connection-state').textContent), label);
  }
  window.webContents.send('discord-rpc-status', 'connected');
  await waitFor(() => document.getElementById('discord-connection-state').textContent === 'Connected');
  failDiscordSave = true;
  await click('discord-presence-toggle');
  await waitFor(() => !document.getElementById('discord-presence-toggle').disabled);
  assert.equal(await evaluate(() => document.getElementById('discord-presence-toggle').checked), true);
  assert.match(await evaluate(() => document.getElementById('discord-status-message').textContent), /Unable to update/);
  assert.equal(await evaluate(() => document.getElementById('discord-status-message').hidden), false);
  assert.equal(await evaluate(() => document.getElementById('discord-connection-state').textContent), 'Connected');
  failDiscordSave = false;
  await click('discord-presence-toggle');
  await waitFor(() => document.getElementById('discord-status-message').textContent === 'Preference saved.');
  assert.equal(await evaluate(() => document.getElementById('discord-presence-toggle').checked), false);
  assert.equal(await evaluate(() => document.getElementById('discord-connection-state').textContent), 'Disabled');
  console.log('PASS: live Discord IPC states, immediate save, independent errors, and rollback');

  await click('player-tab');
  assert.equal(await evaluate(() => document.getElementById('focused-play-view-album-art').checked), true);
  assert.equal(await evaluate(() => document.getElementById('focused-play-view-visualizer').checked), false);
  failFocusedPlaySave = true;
  await click('focused-play-view-visualizer');
  await waitFor(() => document.getElementById('focused-play-status-message').textContent === 'Unable to update Focused Play. Please try again.');
  assert.equal(await evaluate(() => document.getElementById('focused-play-view-album-art').checked), true, 'a failed save rolls back to the saved view');
  assert.equal(await evaluate(() => document.getElementById('focused-play-view-visualizer').checked), false);
  failFocusedPlaySave = false;
  await click('focused-play-view-visualizer');
  await waitFor(() => document.getElementById('focused-play-status-message').textContent === 'Preference saved.');
  assert.equal(await evaluate(() => document.getElementById('focused-play-view-visualizer').checked), true);
  assert.deepEqual(calls.filter(([type]) => type === 'focused-play'), [['focused-play', 'visualizer'], ['focused-play', 'visualizer']]);
  console.log('PASS: Focused Play first view saves immediately, keeps the saved choice on failure, and reports success');

  await click('server-tab');
  await evaluate(() => document.getElementById('settings-form').requestSubmit());
  await waitFor(() => document.getElementById('server-url').disabled);
  await evaluate(() => document.getElementById('settings-form').dispatchEvent(new Event('submit', { cancelable: true })));
  assert.equal(calls.filter(([type]) => type === 'verify').length, 1);
  await click('integrations-tab');
  finishVerification({ valid: false, message: 'Not a DroppedNeedle server.' });
  await waitFor(() => !document.getElementById('server-url').disabled);
  assert.equal(await evaluate(() => document.getElementById('integrations-panel').hidden), false);
  assert.notEqual(await evaluate(() => document.activeElement.id), 'server-url');
  await click('server-tab');
  assert.match(await evaluate(() => document.getElementById('status-message').textContent), /Not a DroppedNeedle/);
  await evaluate(() => document.getElementById('settings-form').requestSubmit());
  await waitFor(() => document.getElementById('server-url').disabled);
  finishVerification({ valid: true, url: 'https://replacement.example.com/' });
  await waitFor(() => !document.getElementById('server-url').disabled);
  assert.ok(calls.some(([type, url]) => type === 'save' && url === 'https://replacement.example.com/'));
  assert.ok(calls.some(([type]) => type === 'reload'));
  console.log('PASS: verified URL persistence, duplicate-submit guard, and navigation during failure');

  await key('remove-button', ' ');
  await click('integrations-tab');
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(calls.some(([type]) => type === 'remove'), false);
  await click('server-tab');
  await key('remove-button', ' ');
  await evaluate(() => document.getElementById('remove-button').dispatchEvent(new Event('blur')));
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(calls.some(([type]) => type === 'remove'), false);
  await key('remove-button', ' ');
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(calls.filter(([type]) => type === 'remove').length, 1);
  console.log('PASS: remove hold cancels on section change/focus loss and completes after two seconds');

  await click('about-tab');
  assert.equal(releaseNotesRequests, 1);
  assert.equal(await evaluate(() => document.getElementById('release-notes-card').getAttribute('aria-busy')), 'true');
  await click('server-tab');
  await click('about-tab');
  assert.equal(releaseNotesRequests, 1, 'section switching must not duplicate an in-flight notes request');
  pendingReleaseNotes.reject(new Error('Simulated GitHub request failure'));
  await waitFor(() => document.getElementById('release-notes-message').classList.contains('error'));
  assert.equal(await evaluate(() => document.getElementById('release-notes-retry-button').hidden), false);
  assert.equal(await evaluate(() => document.getElementById('version-status-message').textContent), "You're on the latest version.");
  await click('release-notes-retry-button');
  assert.equal(releaseNotesRequests, 2);
  pendingReleaseNotes.resolve(null);
  await waitFor(() => document.getElementById('release-notes-card').getAttribute('aria-busy') === 'false');
  assert.match(await evaluate(() => document.getElementById('release-notes-message').textContent), /No release notes/);
  await click('release-notes-retry-button');
  assert.equal(releaseNotesRequests, 3);
  pendingReleaseNotes.resolve({
    version: '1.6.1',
    publishedAt: '2026-12-17T18:14:48.000Z',
    body: '# DroppedNeedle Desktop 1.6.1\n\n## Highlights\n\n- **Verified server changes.** More details.\n' +
      '- Run `npm test`.\n\n[Release discussion](https://untrusted.example/)\n\n' +
      '| Artifact | Status | Fingerprint |\n| --- | --- | --- |\n' +
      `| APP | ![Pass](https://untrusted.example/badge.svg) | \`${'a'.repeat(128)}\` |\n\n` +
      '```sh\nnpm test\n```\n\n<script>window.releaseNotesInjected = true</script>\n' +
      '<img src="https://untrusted.example/image" onerror="window.releaseNotesInjected = true">\n' +
      '<a href="javascript:window.releaseNotesInjected=true">Unsafe link</a>\n' +
      '<p style="position:fixed" onclick="window.releaseNotesInjected=true">Plain text only</p>\n' +
      '<form><input autofocus></form><svg onload="window.releaseNotesInjected=true"></svg>\n\n' +
      '## Details\n\n' + Array.from({ length: 20 }, (_, i) => `- Additional change ${i + 1}.`).join('\n')
  });
  await waitFor(() => !document.getElementById('release-notes-content').hidden);
  const renderedNotes = await evaluate(() => {
    const content = document.getElementById('release-notes-content');
    return {
      title: content.querySelector('h4')?.textContent,
      section: content.querySelector('h5')?.textContent,
      strong: content.querySelector('li strong')?.textContent,
      code: content.querySelector('code')?.textContent,
      badge: content.querySelector('td:nth-child(2)')?.textContent.trim(),
      discussion: content.textContent.includes('Release discussion'),
      unsafeElements: Boolean(content.querySelector('script, style, a, img, iframe, svg, form, input, object')),
      unsafeAttributes: Boolean(content.querySelector('[style], [onclick], [onerror], [autofocus], [href], [src]')),
      injected: Boolean(window.releaseNotesInjected),
      metadata: document.getElementById('release-notes-meta').textContent,
      busy: document.getElementById('release-notes-card').getAttribute('aria-busy')
    };
  });
  assert.deepEqual(renderedNotes, {
    title: 'DroppedNeedle Desktop 1.6.1',
    section: 'Highlights',
    strong: 'Verified server changes.',
    code: 'npm test',
    badge: 'Pass',
    discussion: true,
    unsafeElements: false,
    unsafeAttributes: false,
    injected: false,
    metadata: renderedNotes.metadata,
    busy: 'false'
  });
  assert.match(renderedNotes.metadata, /^v1\.6\.1 - Published /);
  await click('release-notes-github-button');
  await click('server-tab');
  await click('about-tab');
  assert.equal(releaseNotesRequests, 3, 'completed notes must survive section switching');
  assert.deepEqual(outboundRequests, [], 'rendered notes must not request remote media or navigate');
  console.log('PASS: lazy release notes, single-flight loading, errors/empty/retry, sanitized Markdown, and fixed GitHub action');
  assert.equal(await evaluate(() => document.getElementById('about-update-message').textContent), "You're on the latest version.");
  failUpdateCheck = true;
  await click('check-updates-button');
  await waitFor(() => document.getElementById('version-status-message').textContent === 'Unable to check for updates');
  assert.equal(await evaluate(() => document.getElementById('version-status').classList.contains('up-to-date')), false);
  assert.equal(await evaluate(() => document.getElementById('about-update-status').classList.contains('error')), true);
  assert.equal(await evaluate(() => document.getElementById('about-update-message').textContent), 'Unable to check for updates');
  assert.equal(await evaluate(() => document.getElementById('version-status-symbol').getAttribute('d')),
    await evaluate(() => document.getElementById('about-update-symbol').getAttribute('d')));
  failUpdateCheck = false;
  updateAvailable = true;
  await click('check-updates-button');
  await waitFor(() => document.getElementById('about-update-status').classList.contains('update-available'));
  assert.equal(await evaluate(() => document.getElementById('about-update-message').textContent), 'DroppedNeedle Desktop 1.6.2 is available');
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('#version-status svg')).color),
    await evaluate(() => getComputedStyle(document.querySelector('#about-update-status svg')).color));
  assert.notEqual(await evaluate(() => getComputedStyle(document.querySelector('#version-status svg')).color),
    footerStatus.iconColor);
  assert.notEqual(await evaluate(() => document.getElementById('version-status-symbol').getAttribute('d')),
    footerStatus.iconPath);
  assert.equal(await evaluate(() => document.getElementById('version-status-symbol').getAttribute('d')),
    await evaluate(() => document.getElementById('about-update-symbol').getAttribute('d')));
  assert.equal(await evaluate(() => document.getElementById('version-status-message').textContent), 'DroppedNeedle Desktop 1.6.2 is available');
  for (const theme of ['dark', 'light', 'midnight']) {
    window.webContents.send('server-appearance-preferences', { theme });
    await waitFor(expected => document.documentElement.dataset.theme === expected, theme);
    const snapshot = () => evaluate(() => {
      const icon = document.querySelector('#version-status svg');
      const background = getComputedStyle(document.querySelector('.settings-card')).backgroundColor;
      const color = getComputedStyle(icon).color;
      const luminance = value => {
        const channels = value.match(/\d+/g).slice(0, 3).map(number => {
          const v = Number(number) / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const levels = [luminance(background), luminance(color)].sort((a, b) => a - b);
      return {
        color,
        path: document.getElementById('version-status-symbol').getAttribute('d'),
        aboutColor: getComputedStyle(document.querySelector('#about-update-status svg')).color,
        contrast: (levels[1] + 0.05) / (levels[0] + 0.05)
      };
    });
    const available = await snapshot();
    updateAvailable = false;
    await click('check-updates-button');
    await waitFor(() => document.getElementById('version-status').classList.contains('up-to-date'));
    const latest = await snapshot();
    assert.notEqual(available.path, latest.path, `${theme}: distinct icons`);
    assert.notEqual(available.color, latest.color, `${theme}: distinct colors`);
    assert.equal(available.color, available.aboutColor);
    assert.equal(latest.color, latest.aboutColor);
    assert.ok(available.contrast >= 3 && latest.contrast >= 3, `${theme}: footer icon contrast`);
    updateAvailable = true;
    await click('check-updates-button');
    await waitFor(() => document.getElementById('version-status').classList.contains('update-available'));
  }
  updateAvailable = false;
  await click('check-updates-button');
  await waitFor(() => document.getElementById('version-status-message').textContent === "You're on the latest version.");
  assert.equal(await evaluate(() => document.getElementById('about-update-message').textContent), "You're on the latest version.");
  assert.equal(await evaluate(() => document.getElementById('about-update-status').classList.contains('error')), false);
  failRepositoryOpen = true;
  await click('project-repository-button');
  await waitFor(() => !document.getElementById('repository-message').hidden);
  assert.match(await evaluate(() => document.getElementById('repository-message').textContent), /Unable to open/);
  failRepositoryOpen = false;
  await click('project-repository-button');
  assert.equal(await evaluate(() => document.getElementById('repository-message').hidden), true);
  await click('app-version');
  assert.equal(calls.filter(([type]) => type === 'repository').length, 2);
  assert.equal(calls.filter(([type]) => type === 'release').length, 2);
  console.log('PASS: About update states/retry, GitHub failure/retry, and footer release notes');

  const appUpdateCalls = () => calls.filter(([type]) => type === 'app-update').map(([, action]) => action);
  const flushIpc = () => evaluate(() => window.serverAPI.getAppVersion());
  const appUpdateMessageText = () => evaluate(() => document.getElementById('about-update-message').textContent);
  const appUpdateButtonHidden = id => evaluate(id => document.getElementById(id).hidden, id);
  const appUpdateErrorText = () => evaluate(() => document.getElementById('app-update-error').textContent);

  await click('check-updates-button');
  await flushIpc();
  assert.deepEqual(appUpdateCalls(), [], 'builds that cannot self-update never call the updater');

  await setAppUpdateState(appImageUpdateState('available'));
  await waitFor(() => !document.getElementById('app-update-download-button').hidden);
  assert.equal(await appUpdateMessageText(), 'DroppedNeedle Desktop 1.6.2 is available');
  assert.equal(await appUpdateButtonHidden('app-update-install-button'), true);
  assert.equal(await evaluate(() => document.getElementById('app-update-progress').hidden), true);
  assert.equal(await evaluate(() => document.body.textContent.includes('Update inside DroppedNeedle')), false);

  await click('check-updates-button');
  await flushIpc();
  assert.deepEqual(appUpdateCalls(), ['check']);

  await setAppUpdateState(appImageUpdateState('downloading', { percent: 42 }));
  await waitFor(() => document.getElementById('app-update-progress').value === 42);
  assert.equal(await appUpdateMessageText(), 'Downloading DroppedNeedle Desktop 1.6.2 (42%)...');
  assert.equal(await evaluate(() => document.getElementById('app-update-progress').hidden), false);
  assert.equal(await appUpdateButtonHidden('app-update-download-button'), true);

  failAppUpdateDownload = true;
  await setAppUpdateState(appImageUpdateState('available'));
  await click('app-update-download-button');
  await waitFor(() => !document.getElementById('app-update-error').hidden);
  assert.equal(await appUpdateErrorText(), 'Unable to download the update. Please try again.');
  assert.equal(await evaluate(() => document.getElementById('app-update-download-button').disabled), false);
  failAppUpdateDownload = false;

  await click('app-update-download-button');
  await waitFor(() => !document.getElementById('app-update-install-button').hidden);
  assert.equal(await appUpdateMessageText(), 'DroppedNeedle Desktop 1.6.2 is ready to install');
  assert.equal(await appUpdateButtonHidden('app-update-download-button'), true);
  assert.equal(await evaluate(() => document.getElementById('app-update-error').hidden), true);
  assert.deepEqual(appUpdateCalls(), ['check', 'download', 'download']);
  failAppUpdateInstall = true;
  await click('app-update-install-button');
  await waitFor(() => !document.getElementById('app-update-error').hidden);
  assert.equal(await appUpdateErrorText(), 'Unable to install the update. The current version is unchanged.');
  assert.equal(await evaluate(() => document.getElementById('app-update-install-button').disabled), false);
  failAppUpdateInstall = false;

  await click('app-update-install-button');
  await waitFor(() => document.getElementById('about-update-message').textContent.startsWith('Installing'));
  assert.equal(await appUpdateMessageText(), 'Installing DroppedNeedle Desktop 1.6.2...');
  assert.equal(await evaluate(() => document.getElementById('app-update-install-button').disabled), true);
  assert.deepEqual(appUpdateCalls(), ['check', 'download', 'download', 'install', 'install']);

  await setAppUpdateState({ ...appImageUpdateState('error'), error: 'Unable to check for updates' });
  await waitFor(() => document.getElementById('about-update-message').textContent === 'Unable to check for updates');
  assert.equal(await appUpdateButtonHidden('app-update-download-button'), true);
  assert.equal(await appUpdateButtonHidden('app-update-install-button'), true);

  await setAppUpdateState({ supported: false, status: 'unsupported', version: null, percent: null, error: null });
  await flushIpc();
  await click('check-updates-button');
  await waitFor(() => document.getElementById('about-update-message').textContent === "You're on the latest version.");
  assert.deepEqual(appUpdateCalls(), ['check', 'download', 'download', 'install', 'install'], 'unsupported builds fall back to GitHub without calling the updater');
  assert.equal(await appUpdateButtonHidden('app-update-download-button'), true);
  assert.equal(await appUpdateButtonHidden('app-update-install-button'), true);
  assert.equal(await evaluate(() => document.getElementById('app-update-progress').hidden), true);
  console.log('PASS: AppImage status bar states, progress, download/install actions, and unsupported GitHub fallback');

  await evaluate(() => {
    document.getElementById('app-version').focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
  });
  assert.equal(await evaluate(() => document.activeElement.id), 'close-settings-button');
  await evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true })));
  assert.equal(await evaluate(() => document.activeElement.id), 'app-version');
  await key('about-tab', 'Escape');
  await click('close-settings-button');
  await click('server-tab');
  await click('cancel-button');
  // Flush IPC sends before inspecting main-process call history.
  await evaluate(() => window.serverAPI.getAppVersion());
  assert.equal(calls.filter(([type]) => type === 'close').length, 3);
  console.log('PASS: focus containment, Escape, close, and Cancel');

  for (const preferences of [
    {},
    { noDecorations: true, largerText: true, squareCorners: true }
  ]) {
    window.webContents.send('server-appearance-preferences', preferences);
    for (const [width, height] of [[1100, 760], [800, 500]]) {
      await setViewport(width, height);
      for (const section of ['server', 'integrations', 'about']) {
        await click(`${section}-tab`);
        await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const layout = await evaluate(() => {
          const footer = document.querySelector('.settings-footer').getBoundingClientRect();
          const content = document.querySelector('.settings-content');
          const nav = document.querySelector('.settings-nav');
          const close = document.getElementById('close-settings-button').getBoundingClientRect();
          const closeTarget = document.elementFromPoint(close.left + close.width / 2, close.top + close.height / 2);
          content.scrollTop = content.scrollHeight;
          const last = document.querySelector('.settings-panel:not([hidden]) > :last-child').getBoundingClientRect();
          return {
            viewport: [innerWidth, innerHeight],
            footerVisible: footer.top >= 0 && footer.bottom <= innerHeight,
            closeVisible: close.top >= 0 && close.right <= innerWidth,
            closeUnobstructed: closeTarget?.closest('button')?.id === 'close-settings-button',
            noHeaderDecoration: getComputedStyle(document.querySelector('.settings-header'), '::before').content === 'none',
            noHorizontalOverflow: content.scrollWidth <= content.clientWidth && nav.scrollWidth <= nav.clientWidth,
            lastContentReachable: last.bottom <= content.getBoundingClientRect().bottom + 1
          };
        });
        assert.deepEqual(layout, {
          viewport: [width, height],
          footerVisible: true,
          closeVisible: true,
          closeUnobstructed: true,
          noHeaderDecoration: true,
          noHorizontalOverflow: true,
          lastContentReachable: true
        }, `${section} layout at ${width}x${height} with ${JSON.stringify(preferences)}`);
      }
    }
  }
  finishAppearance = null;
  finishDiscordStatus = null;
  await window.loadFile(path.join(root, 'assets/settings.html'));
  await waitFor(() => document.getElementById('app-version').textContent === 'v1.6.1-app');
  window.webContents.send('server-appearance-preferences', { largerText: true, theme: 'midnight' });
  window.webContents.send('discord-rpc-status', 'connected');
  await waitFor(() => document.documentElement.classList.contains('server-appearance-larger-text') &&
    document.getElementById('discord-connection-state').textContent === 'Connected');
  finishAppearance({});
  finishDiscordStatus('disconnected');
  await evaluate(() => new Promise(resolve => setTimeout(resolve, 30)));
  assert.equal(await evaluate(() => document.documentElement.classList.contains('server-appearance-larger-text')), true);
  assert.equal(await evaluate(() => document.documentElement.dataset.theme), 'midnight');
  assert.equal(await evaluate(() => document.getElementById('discord-connection-state').textContent), 'Connected');
  console.log('PASS: newer live appearance and Discord states are not overwritten by delayed snapshots');
  ipcMain.removeHandler('get-server-appearance-preferences');
  ipcMain.removeHandler('get-discord-rpc-status');
  ipcMain.handle('get-server-appearance-preferences', () => { throw new Error('Simulated appearance failure'); });
  ipcMain.handle('get-discord-rpc-status', () => { throw new Error('Simulated diagnostic failure'); });
  await window.loadFile(path.join(root, 'assets/settings.html'));
  await waitFor(() => document.getElementById('discord-connection-state').textContent === 'Unavailable');
  assert.equal(await evaluate(() => getComputedStyle(document.documentElement).fontSize), '16px');
  window.webContents.send('discord-rpc-status', 'connected');
  await waitFor(() => document.getElementById('discord-connection-state').textContent === 'Connected');
  console.log('PASS: unavailable diagnostics fail safely and recover on subsequent live updates');
  assert.deepEqual(rendererErrors, []);
  assert.deepEqual(outboundRequests, []);
  console.log('PASS: every section fits at 1100x760 and 800x500 with default/enlarged square styling and reachable controls');
}

const deadline = setTimeout(() => {
  console.error('Settings renderer checks timed out');
  app.exit(1);
}, 45000);

run().then(() => {
  clearTimeout(deadline);
  window.destroy();
  app.quit();
}).catch(error => {
  console.error(error);
  app.exit(1);
});

app.on('will-quit', () => fs.rmSync(scratch, { recursive: true, force: true }));
