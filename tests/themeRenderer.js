'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, session } = require('electron');

const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-theme-test-'));
app.setPath('userData', scratch);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

let finishAppearance;
let updateResult = { updateAvailable: false };
let failUpdateCheck = false;
const handlers = {
  'get-server-appearance-preferences': () => new Promise(resolve => { finishAppearance = resolve; }),
  'get-app-version': () => '1.7.0',
  'get-app-package-kind': () => null,
  'get-server-url': () => null,
  'get-discord-rich-presence': () => true,
  'get-discord-rpc-status': () => 'disconnected',
  'check-latest-version': () => {
    if (failUpdateCheck) throw new Error('Simulated update check failure');
    return updateResult;
  },
  'get-server-state': () => ({ configured: true, launcher: false, title: 'DroppedNeedle Desktop' }),
  'window-is-maximized': () => false
};
for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);

let window;
async function evaluate(fn) {
  return window.webContents.executeJavaScript(`(${fn})()`);
}

async function waitFor(fn, ...args) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await window.webContents.executeJavaScript(
      `(${fn})(${args.map(arg => JSON.stringify(arg)).join(',')})`
    )) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting for the local theme');
}

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
    (_details, callback) => callback({ cancel: true }));
  window = new BrowserWindow({
    show: false,
    width: 1100,
    height: 760,
    webPreferences: {
      preload: path.join(root, 'preload', 'local-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const preload = fs.readFileSync(path.join(root, 'preload', 'primary-remote-preload.js'), 'utf8');
  const remoteStyles = preload.match(/webFrame\.insertCSS\(`([\s\S]*?)`\)/);
  assert.ok(remoteStyles);
  await window.loadURL(`data:text/html,${encodeURIComponent(
    '<!doctype html><style>html,body{margin:0}main{height:3200px}' +
    '#nested-scroll{width:200px;height:100px;overflow:auto}#nested-scroll div{height:500px}</style>' +
    '<main><div id="nested-scroll"><div>Scrollable drawer</div></div></main>'
  )}`);
  await window.webContents.insertCSS(remoteStyles[1]);
  assert.deepEqual(await evaluate(() => ({
    root: getComputedStyle(document.documentElement).scrollbarWidth,
    rootThumb: getComputedStyle(document.documentElement, '::-webkit-scrollbar').display,
    nested: getComputedStyle(document.getElementById('nested-scroll')).scrollbarWidth,
    overflow: getComputedStyle(document.documentElement).overflowY
  })), { root: 'none', rootThumb: 'none', nested: 'auto', overflow: 'visible' });
  assert.deepEqual(await evaluate(() => {
    window.scrollTo(0, 400);
    document.getElementById('nested-scroll').scrollTop = 100;
    return { root: window.scrollY, nested: document.getElementById('nested-scroll').scrollTop };
  }), { root: 400, nested: 100 });
  console.log('PASS: root scrollbar is hidden; document and nested scrolling remain enabled');

  for (const [result, fail, state, message, symbol] of [
    [{ updateAvailable: false }, false, 'up-to-date', "You're on the latest version.", 'm8 12 3 3 5-6'],
    [{ updateAvailable: true, latestVersion: '1.8.0' }, false, 'update-available', 'Version 1.8.0 is available', 'm8 12 4-4 4 4m-4 4V8'],
    [null, true, 'error', 'Unable to check for updates', 'M12 7v6m0 4h.01']
  ]) {
    updateResult = result;
    failUpdateCheck = fail;
    await window.loadFile(path.join(root, 'assets', 'launch.html'));
    await waitFor(expected => document.getElementById('version-status').classList.contains(expected) &&
      document.getElementById('app-version').textContent === 'v1.7.0', state);
    const status = await evaluate(() => ({
      message: document.getElementById('version-status-message').textContent,
      title: document.getElementById('version-status').title,
      symbol: document.getElementById('version-status-symbol').getAttribute('d'),
      version: document.getElementById('app-version').textContent
    }));
    assert.deepEqual(status, { message, title: message, symbol, version: 'v1.7.0' });
  }
  updateResult = { updateAvailable: false };
  failUpdateCheck = false;
  console.log('PASS: launcher update status reports current, available, and failed checks');

  for (const [page, selector, property, expected] of [
    ['launch.html', '.dn-card-paper', 'backgroundColor', {
      dark: 'rgb(246, 243, 232)', light: 'rgb(255, 253, 245)', midnight: 'rgb(34, 45, 36)'
    }],
    ['server-error.html', '#error-code', 'color', {
      dark: 'rgb(184, 239, 100)', light: 'rgb(7, 51, 30)', midnight: 'rgb(184, 239, 100)'
    }],
    ['settings.html', '.section-banner', 'backgroundColor', {
      dark: 'rgb(246, 243, 232)', light: 'rgb(255, 253, 245)', midnight: 'rgb(34, 45, 36)'
    }]
  ]) {
    finishAppearance = null;
    await window.loadFile(path.join(root, 'assets', page));
    while (!finishAppearance) await new Promise(resolve => setTimeout(resolve, 10));
    window.webContents.send('server-appearance-preferences', { theme: 'light' });
    await waitFor(() => document.documentElement.dataset.theme === 'light');
    finishAppearance({ theme: 'midnight' });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(await evaluate(() => document.documentElement.dataset.theme), 'light', `${page}: stale snapshot`);
    for (const theme of ['dark', 'light', 'midnight']) {
      window.webContents.send('server-appearance-preferences', { theme });
      await waitFor(expectedTheme => document.documentElement.dataset.theme === expectedTheme, theme);
      const actual = await window.webContents.executeJavaScript(
        `getComputedStyle(document.querySelector(${JSON.stringify(selector)}))[${JSON.stringify(property)}]`
      );
      assert.equal(actual, expected[theme], `${page}: ${theme} palette`);
      if (page === 'launch.html') {
        const button = await evaluate(() => {
          const style = getComputedStyle(document.getElementById('login-submit'));
          return [style.borderTopWidth, style.borderTopColor];
        });
        assert.deepEqual(button, ['1px', theme === 'light' ? 'rgb(30, 106, 56)' :
          theme === 'midnight' ? 'rgb(243, 245, 239)' : 'rgb(20, 32, 22)']);
      }
      if (page === 'settings.html') {
        const art = await evaluate(async () => {
          const element = document.querySelector('.settings-header-art');
          const image = new Image();
          image.src = document.documentElement.dataset.theme === 'light'
            ? 'settings-vinyl-light.png' : 'settings-vinyl-dark.png';
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
          let dark = false;
          let bright = false;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 3] < 200) continue;
            if (pixels[i + 1] < 95) dark = true;
            if (pixels[i + 1] > 170) bright = true;
          }
          return {
            hidden: element.getAttribute('aria-hidden'),
            visible: getComputedStyle(element).display !== 'none',
            background: getComputedStyle(element).backgroundImage,
            mask: getComputedStyle(element).maskImage,
            pointerEvents: getComputedStyle(element).pointerEvents,
            imageWidth: image.naturalWidth,
            dark,
            bright
          };
        });
        assert.equal(art.hidden, 'true');
        assert.equal(art.visible, true);
        assert.match(art.background, theme === 'light' ? /settings-vinyl-light\.png/ : /settings-vinyl-dark\.png/);
        assert.match(art.mask, /linear-gradient/);
        assert.equal(art.pointerEvents, 'none');
        assert.ok(art.imageWidth > 0);
        assert.equal(art.dark, true);
        assert.equal(art.bright, true);
        const banner = await evaluate(() => ({
          border: getComputedStyle(document.querySelector('.section-banner')).borderLeftWidth,
          shadow: getComputedStyle(document.querySelector('.section-banner-wrap')).filter
        }));
        assert.equal(banner.border, '0px');
        assert.equal(banner.shadow.startsWith('drop-shadow('), theme === 'light');
        if (theme === 'light') {
          const controls = await evaluate(() => {
            const toggle = document.getElementById('discord-presence-toggle');
            const track = document.querySelector('.toggle-track');
            const thumb = document.querySelector('.toggle-thumb');
            const action = document.getElementById('save-button');
            toggle.checked = false;
            const off = getComputedStyle(thumb).backgroundColor;
            toggle.checked = true;
            action.disabled = false;
            return {
              off,
              on: getComputedStyle(thumb).backgroundColor,
              track: getComputedStyle(track).borderTopColor,
              selected: getComputedStyle(document.getElementById('server-tab')).borderTopColor,
              action: getComputedStyle(action).borderTopColor
            };
          });
          assert.equal(controls.off, 'rgb(111, 133, 112)');
          assert.equal(controls.on, 'rgb(30, 106, 56)');
          assert.equal(controls.track, controls.on);
          assert.equal(controls.selected, controls.on);
          assert.equal(controls.action, controls.on);
        }
      }
      if (page === 'launch.html' && theme === 'midnight') {
        assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.http-acknowledgement')).color),
          'rgb(243, 245, 239)');
      }
    }
    window.webContents.send('server-appearance-preferences', { theme: 'untrusted' });
    await waitFor(() => document.documentElement.dataset.theme === 'dark');
    if (page === 'settings.html') {
      window.webContents.send('server-appearance-preferences', { noDecorations: true });
      await waitFor(() => document.documentElement.classList.contains('server-appearance-no-decorations'));
      assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.settings-header-art')).display), 'none');
      window.webContents.send('server-appearance-preferences', {});
      await waitFor(() => !document.documentElement.classList.contains('server-appearance-no-decorations'));
      window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
      });
      assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.settings-header-art')).animationName), 'none');
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }]
      });
      assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.settings-header-art')).display), 'none');
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
      window.webContents.debugger.detach();
    }
    console.log(`PASS: ${page} renders all three themes and ignores stale snapshots`);
  }

  window.destroy();
  window = new BrowserWindow({
    show: false,
    width: 1100,
    height: 760,
    webPreferences: {
      preload: path.join(root, 'preload', 'shell-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  finishAppearance = null;
  await window.loadFile(path.join(root, 'assets', 'shell.html'));
  while (!finishAppearance) await new Promise(resolve => setTimeout(resolve, 10));
  await waitFor(() => !document.getElementById('server-area').hidden);
  window.webContents.send('server-appearance-preferences', { theme: 'light' });
  await waitFor(() => document.documentElement.dataset.theme === 'light');
  finishAppearance({ theme: 'dark' });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate(() => document.documentElement.dataset.theme), 'light');
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.titlebar')).backgroundColor),
    'rgb(7, 51, 30)');
  window.webContents.send('server-state', { configured: false, launcher: true });
  await waitFor(() => document.body.classList.contains('is-launch-state'));
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.titlebar')).backgroundColor),
    'rgba(0, 0, 0, 0)');
  assert.equal(await evaluate(() => getComputedStyle(document.getElementById('minimize-button')).color),
    'rgb(63, 86, 73)');
  window.webContents.send('server-state', { configured: true, launcher: false, title: 'DroppedNeedle Desktop' });
  for (const theme of ['dark', 'midnight']) {
    window.webContents.send('server-appearance-preferences', { theme });
    await waitFor(expected => document.documentElement.dataset.theme === expected &&
      !document.body.classList.contains('is-launch-state'), theme);
    assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.titlebar')).backgroundColor),
      'rgb(11, 16, 13)');
  }
  for (const theme of ['dark', 'light', 'midnight']) {
    window.webContents.send('server-appearance-preferences', { theme });
    window.webContents.send('settings-state', { open: true });
    await waitFor(expected => document.documentElement.dataset.theme === expected &&
      document.body.classList.contains('is-settings-state'), theme);
    const bar = await evaluate(() => ({
      image: getComputedStyle(document.querySelector('.titlebar')).backgroundImage,
      color: getComputedStyle(document.querySelector('.titlebar')).backgroundColor,
      buttonDisabled: document.getElementById('minimize-button').disabled
    }));
    assert.equal(bar.image, 'linear-gradient(rgba(9, 14, 11, 0.76), rgba(9, 14, 11, 0.76)), none');
    assert.equal(bar.color, theme === 'light' ? 'rgb(7, 51, 30)' : 'rgb(11, 16, 13)');
    assert.equal(bar.buttonDisabled, false);
    window.webContents.send('settings-state', { open: false });
    await waitFor(() => !document.body.classList.contains('is-settings-state'));
    assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.titlebar')).backgroundImage), 'none');
  }
  console.log('PASS: title bar follows live themes and stays transparent over the launcher');
}

const deadline = setTimeout(() => {
  console.error('Theme renderer checks timed out');
  app.exit(1);
}, 30000);

run().then(() => {
  clearTimeout(deadline);
  window.destroy();
  app.quit();
}).catch(error => {
  console.error(error);
  app.exit(1);
});

app.on('will-quit', () => fs.rmSync(scratch, { recursive: true, force: true }));
