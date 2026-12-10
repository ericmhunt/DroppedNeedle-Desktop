const path = require('path');
const {
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  shell: electronShell
} = require('electron');

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

const { Client } = require('@xhayper/discord-rpc');
const axios = require('axios');
const serverConfig = require('./serverConfig');
const { registerLinuxDesktopEntry } = require('./linuxDesktopIntegration');

// Main-process responsibilities are grouped below: Discord, verification,
// view lifecycle, IPC authorization, and application shutdown.

// Linux overlay scrollbars draw above content and fade without resizing the page.
if (hasSingleInstanceLock && process.platform === 'linux') {
  // Ozone must be selected by the executable wrapper before Chromium starts.
  app.commandLine.appendSwitch('enable-features', 'OverlayScrollbar');
}

// Discord DroppedNeedle appID
const clientId = '1578537704897908776';
const applicationTitle = 'DroppedNeedle Desktop';
const desktopEntryId = 'io.github.ericmhunt.droppedneedle-desktop';
const desktopEntryName = `${desktopEntryId}.desktop`;
const topBarHeight = 40;
const serverHealthCheckInterval = 15000;
const serverErrorTransitionDuration = 700;

let mainWindow = null;
let shellView = null;
let launchView = null;
let remoteView = null;
let settingsView = null;
let activeContentView = null;
let rpc = null;
let latestTrack = null;
let serverErrorView = null;
let serverHealthTimer = null;
let serverHealthGeneration = 0;
let recoveryRemoteView = null;
let recoveryTransitionTimer = null;
let currentServerErrorState = null;
let isServerErrorState = false;
let isRecoveringServer = false;
const serverHealthChecks = new Set();
let hasCreatedMainWindow = false;
let pendingSecondInstanceFocus = false;

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function handleSecondInstance() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = null;
    pendingSecondInstanceFocus = true;

    if (hasCreatedMainWindow) {
      createWindow();
    }

    return;
  }

  focusMainWindow();
}

if (hasSingleInstanceLock) {
  app.on('second-instance', handleSecondInstance);
}

// Only these schemes may be handed to the operating system. Remote content
// never receives direct access to Electron's shell API.
const externalProtocols = new Set([
  'http:',
  'https:',
  'mailto:',
  'tel:',
  'discord:'
]);

function openExternalUrl(rawUrl) {
  try {
    const parsedUrl = new URL(rawUrl);

    if (!externalProtocols.has(parsedUrl.protocol)) {
      console.warn('Blocked unsupported external link:', rawUrl);
      return;
    }

    electronShell.openExternal(parsedUrl.toString()).catch(error => {
      console.error('Unable to open external link:', error);
    });
  } catch {
    console.warn('Blocked malformed external link:', rawUrl);
  }
}

// Connect lazily so Rich Presence can be disabled without maintaining an IPC
// connection to Discord.
async function initializeDiscord() {
  if (!serverConfig.getDiscordRichPresenceEnabled() || rpc) {
    return false;
  }

  const client = new Client({
    clientId
  });

  try {
    await client.login();
    rpc = client;
    console.log('=== DISCORD LOGIN SUCCESS ===');
    return true;
  } catch (err) {
    console.error('=== DISCORD LOGIN FAILED ===');
    console.error(err);

    try {
      await client.destroy();
    } catch (destroyError) {
      console.error('=== DISCORD CLEANUP FAILED ===');
      console.error(destroyError);
    }

    return false;
  }
}

async function clearDiscordActivity() {
  if (!rpc?.user) return;

  try {
    await rpc.user.clearActivity();
  } catch (err) {
    console.error('Unable to clear Discord activity:', err);
  }
}

async function disableDiscord() {
  if (!rpc) return;

  await clearDiscordActivity();

  try {
    await rpc.destroy();
  } catch (err) {
    console.error('Unable to disconnect Discord Rich Presence:', err);
  } finally {
    rpc = null;
  }
}

async function updateDiscordActivity(track) {
  if (!track || !serverConfig.getDiscordRichPresenceEnabled() || !rpc?.user) {
    return;
  }

  const releaseGroupId = extractReleaseGroupId(track.artwork);
  const coverArtUrl = buildCoverArtUrl(releaseGroupId);

  if (track.paused) {
    await rpc.user.clearActivity();
    return;
  }

  await rpc.user.setActivity({
    details: track.title,
    state: track.artist || 'Unknown Artist',
    largeImageKey: coverArtUrl || 'logo',
    largeImageText: track.album || 'Dropped Needle',
    type: 2,
    instance: false
  });
}

// Cover Art Archive URLs contain the MusicBrainz release-group identifier.
function extractReleaseGroupId(url) {
  if (!url) return null;

  const match = url.match(
    /release-group\/([0-9a-f-]+)/i
  );

  return match ? match[1] : null;
}

function buildCoverArtUrl(releaseGroupId) {
  if (!releaseGroupId) return null;

  return `https://coverartarchive.org/release-group/${releaseGroupId}/front-500`;
}

// Stored URLs are treated as untrusted input even though the setup UI verifies
// them before saving.
function isSupportedServerUrl(rawUrl) {
  try {
    const parsedUrl = new URL(rawUrl);
    return ['http:', 'https:'].includes(parsedUrl.protocol);
  } catch {
    return false;
  }
}

// Verification checks that the address serves the DroppedNeedle application,
// not merely that the host responds successfully.
async function verifyDroppedNeedleUrl(rawUrl) {
  let parsedUrl;

  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return {
      valid: false,
      message: 'Please enter a valid URL.'
    };
  }

  if (!isSupportedServerUrl(parsedUrl.toString())) {
    return {
      valid: false,
      message: 'The URL must use HTTP or HTTPS.'
    };
  }

  try {
    const response = await axios.get(parsedUrl.toString(), {
      timeout: 10000,
      maxRedirects: 5,
      maxContentLength: 2 * 1024 * 1024,
      maxBodyLength: 2 * 1024 * 1024,
      responseType: 'text',
      validateStatus: status => status >= 200 && status < 400,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'DroppedNeedle Desktop'
      }
    });

    const html = typeof response.data === 'string' ? response.data : '';
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    const hasHtmlContentType =
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml');
    const hasDroppedNeedleBranding = /DroppedNeedle/i.test(html);
    const hasExpectedAppShell =
      /id=["']app-root["']/i.test(html) ||
      /_app\/immutable/i.test(html) ||
      /site\.webmanifest/i.test(html);

    if (!hasHtmlContentType || !hasDroppedNeedleBranding || !hasExpectedAppShell) {
      return {
        valid: false,
        message: 'DroppedNeedle server not found.',
        statusCode: response.status
      };
    }

    return {
      valid: true,
      url: parsedUrl.toString(),
      statusCode: response.status
    };
  } catch (error) {
    if (
      error.code === 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED' ||
      /maxContentLength|maxBodyLength/i.test(error.message || '')
    ) {
      return {
        valid: false,
        message: 'The site response is too large.'
      };
    }

    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return {
        valid: false,
        message: 'The site took too long to respond.'
      };
    }

    if (error.response) {
      return {
        valid: false,
        message: `The site returned HTTP ${error.response.status}.`,
        statusCode: error.response.status
      };
    }

    return {
      valid: false,
      message: 'Unable to reach that address.'
    };
  }
}

function getServerState() {
  return {
    configured: Boolean(serverConfig.getServerUrl()) && !isServerErrorState,
    title: applicationTitle
  };
}

// The native window title feeds taskbar previews; the custom title bar stays static.
function getNativeWindowTitle() {
  const url = serverConfig.getServerUrl();
  if (!url) return applicationTitle;

  try {
    const parsedUrl = new URL(url);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) return applicationTitle;

    const pathname = parsedUrl.pathname.replace(/\/+$/, '');
    return `${parsedUrl.host}${pathname}`;
  } catch {
    return applicationTitle;
  }
}

function isShellSender(sender) {
  return Boolean(shellView && sender === shellView.webContents);
}

function isLocalContentSender(sender) {
  return Boolean(
    (launchView && sender === launchView.webContents) ||
    (settingsView && sender === settingsView.webContents) ||
    (serverErrorView && sender === serverErrorView.webContents)
  );
}

// Each WebContentsView occupies a different region of the frameless window.
// The shell spans only the title bar; launch/error/settings span the full window.
function layoutView(view) {
  if (!mainWindow || !view) return;

  const [width, height] = mainWindow.getContentSize();
  const isShell = view === shellView;
  const isLaunch = view === launchView;
  const isSettings = view === settingsView;
  const isServerError = view === serverErrorView;
  const y = isShell || isLaunch || isSettings || isServerError ? 0 : topBarHeight;
  const viewHeight = isShell
    ? topBarHeight
    : isLaunch || isSettings || isServerError
      ? height
      : height - topBarHeight;

  view.setBounds({
    x: 0,
    y,
    width,
    height: Math.max(0, viewHeight)
  });
}

function layoutViews() {
  layoutView(shellView);
  layoutView(activeContentView);
  layoutView(recoveryRemoteView);
  layoutView(serverErrorView);
  layoutView(settingsView);
}

function ensureShellView() {
  if (shellView) return shellView;

  shellView = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'shell-preload.js')
    }
  });
  shellView.setBackgroundColor('#00000000');

  return shellView;
}

function createLocalContentView() {
  return new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'local-preload.js')
    }
  });
}

function createLaunchView() {
  return createLocalContentView();
}

// Remote content is isolated from local settings APIs. Navigation is limited
// to the verified origin, while intentional external links use the system browser.
function createRemoteView(url) {
  const view = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  const remoteOrigin = new URL(url).origin;
  const isSameOrigin = navigationUrl => {
    try {
      return new URL(navigationUrl).origin === remoteOrigin;
    } catch {
      return false;
    }
  };

  view.webContents.on('will-navigate', (event, navigationUrl) => {
    if (isSameOrigin(navigationUrl)) return;

    event.preventDefault();
    openExternalUrl(navigationUrl);
  });

  view.webContents.on('will-redirect', (event, navigationUrl) => {
    if (isSameOrigin(navigationUrl)) return;
    event.preventDefault();
    console.warn('Blocked cross-origin redirect from DroppedNeedle server:', navigationUrl);
  });

  view.webContents.setWindowOpenHandler(({ url: navigationUrl }) => {
    openExternalUrl(navigationUrl);
    return { action: 'deny' };
  });

  view.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || remoteView !== view) return;

    console.warn('DroppedNeedle server page failed to load:', errorDescription);
    showServerErrorView({ statusCode: null });
  });

  return view;
}

function removeContentView(view) {
  if (!mainWindow || !view) return;

  mainWindow.contentView.removeChildView(view);
}

// Destroying inactive views stops renderer timers, media polling, and stale IPC
// events instead of merely removing the view from the visual hierarchy.
function destroyContentView(view) {
  if (!view) return;

  removeContentView(view);

  if (activeContentView === view) activeContentView = null;
  if (launchView === view) launchView = null;
  if (remoteView === view) remoteView = null;
  if (serverErrorView === view) {
    serverErrorView = null;
    currentServerErrorState = null;
  }
  if (recoveryRemoteView === view) recoveryRemoteView = null;

  if (!view.webContents.isDestroyed()) {
    view.webContents.destroy();
  }
}

function showContentView(view) {
  if (!mainWindow || !view) return;

  if (activeContentView && activeContentView !== view) {
    destroyContentView(activeContentView);
  }

  mainWindow.contentView.addChildView(view);
  activeContentView = view;

  if (settingsView) {
    mainWindow.contentView.removeChildView(settingsView);
    mainWindow.contentView.addChildView(settingsView);
  }

  const shell = ensureShellView();
  mainWindow.contentView.removeChildView(shell);
  mainWindow.contentView.addChildView(shell);
  layoutViews();
}

function loadLaunchView() {
  const view = createLaunchView();
  launchView = view;
  showContentView(view);
  view.webContents.loadFile(path.join(__dirname, 'assets', 'launch.html'));
}

function loadRemoteView(url) {
  const view = createRemoteView(url);
  remoteView = view;
  showContentView(view);
  view.webContents.loadURL(url).catch(error => {
    console.error('Unable to load DroppedNeedle server:', error);
    if (remoteView === view) showServerErrorView({ statusCode: null });
  });
}

// Keep the outage screen and shell above the candidate remote until it verifies.
function addRecoveryViewUnderError(view) {
  if (!mainWindow || !view) return;

  mainWindow.contentView.addChildView(view);

  for (const overlay of [serverErrorView, settingsView, ensureShellView()]) {
    if (!overlay) continue;
    mainWindow.contentView.removeChildView(overlay);
    mainWindow.contentView.addChildView(overlay);
  }

  layoutViews();
}

function cancelServerRecovery() {
  if (recoveryTransitionTimer) {
    clearTimeout(recoveryTransitionTimer);
    recoveryTransitionTimer = null;
  }

  if (recoveryRemoteView) {
    const view = recoveryRemoteView;
    recoveryRemoteView = null;
    destroyContentView(view);
  }

  isRecoveringServer = false;

  if (serverErrorView && !serverErrorView.webContents.isDestroyed()) {
    serverErrorView.webContents.send('server-recovery-cancelled');
  }
}

function stopServerHealthMonitoring() {
  if (serverHealthTimer) {
    clearInterval(serverHealthTimer);
    serverHealthTimer = null;
  }

  // Invalidate results from any asynchronous checks started by the old monitor.
  serverHealthGeneration += 1;
  cancelServerRecovery();
}

function getServerErrorState(result) {
  const hasHttpStatus = Number.isInteger(result?.statusCode) &&
    result.statusCode >= 400 && result.statusCode <= 599;
  const statusCode = hasHttpStatus ? result.statusCode : 503;
  const labels = {
    502: 'BAD GATEWAY',
    503: 'SERVICE UNAVAILABLE',
    504: 'GATEWAY TIMEOUT'
  };

  return {
    statusCode,
    label: labels[statusCode] || (statusCode >= 500 ? 'SERVER ERROR' : 'SERVER RESPONSE ERROR'),
    message: statusCode === 502
      ? 'A gateway could not reach DroppedNeedle.'
      : 'DroppedNeedle is temporarily unavailable.'
  };
}

function showServerErrorView(result) {
  if (isRecoveringServer) cancelServerRecovery();

  const errorState = getServerErrorState(result);
  const wasAlreadyShowingError = isServerErrorState;
  currentServerErrorState = errorState;
  isServerErrorState = true;

  if (!wasAlreadyShowingError) {
    closeSettingsView();
  }

  if (!wasAlreadyShowingError || latestTrack) {
    latestTrack = null;
    void clearDiscordActivity();
  }

  if (serverErrorView && !serverErrorView.webContents.isDestroyed()) {
    serverErrorView.webContents.send('server-error-state', errorState);
  } else {
    const view = createLocalContentView();
    view.setBackgroundColor('#00000000');
    serverErrorView = view;
    view.webContents.on('did-finish-load', () => {
      if (serverErrorView === view && currentServerErrorState) {
        view.webContents.send('server-error-state', currentServerErrorState);
      }
    });
    showContentView(view);
    view.webContents.loadFile(
      path.join(__dirname, 'assets', 'server-error.html'),
      {
        query: {
          statusCode: String(errorState.statusCode),
          label: errorState.label,
          message: errorState.message
        }
      }
    ).catch(error => {
      console.error('Unable to load server recovery screen:', error);
    });
  }

  console.warn('DroppedNeedle server is unavailable:', errorState.statusCode);
  sendServerState();
}

function finishServerRecovery(url, generation, errorView, view) {
  if (generation !== serverHealthGeneration ||
    serverConfig.getServerUrl() !== url ||
    !isServerErrorState ||
    serverErrorView !== errorView ||
    recoveryRemoteView !== view) {
    return;
  }

  recoveryTransitionTimer = null;
  recoveryRemoteView = null;
  isRecoveringServer = false;
  destroyContentView(errorView);
  activeContentView = view;
  isServerErrorState = false;
  console.info('DroppedNeedle server connection restored.');
  sendServerState();
}

async function recoverServer(url, generation) {
  if (isRecoveringServer || !serverErrorView || !mainWindow) return;

  isRecoveringServer = true;
  const errorView = serverErrorView;
  const view = createRemoteView(url);
  recoveryRemoteView = view;
  remoteView = view;
  addRecoveryViewUnderError(view);

  try {
    await view.webContents.loadURL(url);
  } catch (error) {
    console.warn('Unable to reload DroppedNeedle after recovery:', error);
    if (generation === serverHealthGeneration) {
      showServerErrorView({ statusCode: null });
    }
    return;
  }

  if (generation !== serverHealthGeneration ||
    serverConfig.getServerUrl() !== url ||
    recoveryRemoteView !== view) {
    return;
  }

  // Recheck identity after each await so an obsolete recovery cannot replace a newer state.
  const verification = await verifyDroppedNeedleUrl(url);
  if (generation !== serverHealthGeneration ||
    serverConfig.getServerUrl() !== url ||
    recoveryRemoteView !== view) {
    return;
  }

  if (!verification.valid) {
    showServerErrorView(verification);
    return;
  }

  errorView.webContents.send('server-recovered');
  recoveryTransitionTimer = setTimeout(() => {
    finishServerRecovery(url, generation, errorView, view);
  }, serverErrorTransitionDuration);
}

async function checkServerHealth(url, generation) {
  if (serverHealthChecks.has(generation) || isRecoveringServer) return;
  serverHealthChecks.add(generation);

  try {
    const result = await verifyDroppedNeedleUrl(url);
    if (generation !== serverHealthGeneration || serverConfig.getServerUrl() !== url) return;

    if (!result.valid) {
      showServerErrorView(result);
      return;
    }

    if (isServerErrorState) {
      await recoverServer(url, generation);
    }
  } catch (error) {
    console.error('Unexpected server health-check failure:', error);
    if (generation === serverHealthGeneration && serverConfig.getServerUrl() === url) {
      showServerErrorView({ statusCode: null });
    }
  } finally {
    serverHealthChecks.delete(generation);
  }
}

function startServerHealthMonitoring(url) {
  serverHealthGeneration += 1;
  const generation = serverHealthGeneration;

  serverHealthTimer = setInterval(() => {
    void checkServerHealth(url, generation);
  }, serverHealthCheckInterval);
  void checkServerHealth(url, generation);
}

function closeSettingsView() {
  if (!mainWindow || !settingsView) return;

  const view = settingsView;
  settingsView = null;
  removeContentView(view);
  if (!view.webContents.isDestroyed()) {
    view.webContents.destroy();
  }
  sendSettingsState(false);
}

function openSettingsView() {
  if (!mainWindow || !serverConfig.getServerUrl()) return;

  if (settingsView) {
    closeSettingsView();
    return;
  }

  settingsView = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'local-preload.js')
    }
  });
  settingsView.setBackgroundColor('#00000000');

  mainWindow.contentView.addChildView(settingsView);
  const shell = ensureShellView();
  mainWindow.contentView.removeChildView(shell);
  mainWindow.contentView.addChildView(shell);
  layoutViews();
  settingsView.webContents.loadFile(path.join(__dirname, 'assets', 'settings.html'));
  sendSettingsState(true);
}

function sendSettingsState(open) {
  if (shellView && !shellView.webContents.isDestroyed()) {
    shellView.webContents.send('settings-state', { open });
  }
}

function sendServerState() {
  const state = getServerState();

  if (mainWindow) {
    mainWindow.setTitle(getNativeWindowTitle());
  }

  if (shellView && !shellView.webContents.isDestroyed()) {
    shellView.webContents.send('server-state', state);
  }
}

function loadConfiguredContent() {
  stopServerHealthMonitoring();
  isServerErrorState = false;
  closeSettingsView();
  currentServerErrorState = null;
  latestTrack = null;
  void clearDiscordActivity();

  const url = serverConfig.getServerUrl();
  if (url && isSupportedServerUrl(url)) {
    loadRemoteView(url);
    startServerHealthMonitoring(url);
  } else {
    loadLaunchView();
  }

  sendServerState();
}

// Every IPC handler validates its sender because local and remote views share
// the same main-process channel namespace.
function registerIpcHandlers() {
  ipcMain.handle('get-server-state', event => {
    if (!isShellSender(event.sender)) {
      throw new Error('Unauthorized server-state request.');
    }

    return getServerState();
  });

  ipcMain.handle('get-app-version', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized application version request.');
    }

    return app.getVersion();
  });

  ipcMain.handle('check-latest-version', async event => {
    if (!settingsView || event.sender !== settingsView.webContents) {
      throw new Error('Unauthorized version check request.');
    }

    const response = await axios.get(
      'https://api.github.com/repos/ericmhunt/DroppedNeedle-Desktop/releases/latest',
      {
        headers: { 'User-Agent': 'DroppedNeedle-Desktop', Accept: 'application/vnd.github+json' },
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: 1024 * 1024
      }
    );
    const versionPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
    const latest = typeof response.data?.tag_name === 'string'
      ? response.data.tag_name.match(versionPattern)
      : null;
    const current = app.getVersion().match(versionPattern);

    if (!latest || latest[4] || !current) {
      throw new Error('Invalid release version.');
    }

    const latestParts = latest.slice(1, 4).map(Number);
    const currentParts = current.slice(1, 4).map(Number);
    if (![...latestParts, ...currentParts].every(Number.isSafeInteger)) {
      throw new Error('Invalid release version.');
    }

    let comparison = 0;
    for (let i = 0; i < latestParts.length && comparison === 0; i++) {
      comparison = Math.sign(latestParts[i] - currentParts[i]);
    }

    return {
      latestVersion: latest.slice(1, 4).join('.'),
      updateAvailable: comparison > 0 || (comparison === 0 && Boolean(current[4]))
    };
  });

  ipcMain.handle('open-release-notes', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized release notes request.');
    }

    const releaseUrl = `https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/tag/v${encodeURIComponent(app.getVersion())}`;
    openExternalUrl(releaseUrl);
    return true;
  });

  ipcMain.handle('get-server-url', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server URL request.');
    }

    return serverConfig.getServerUrl();
  });

  ipcMain.handle('verify-server-url', (event, url) => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server verification request.');
    }

    return verifyDroppedNeedleUrl(url);
  });

  ipcMain.handle('set-server-url', (event, url) => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server URL update.');
    }

    serverConfig.setServerUrl(url);
    sendServerState();
    return true;
  });

  ipcMain.handle('clear-server-url', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized server URL removal.');
    }

    serverConfig.clearServerUrl();
    sendServerState();
    return true;
  });

  ipcMain.handle('get-discord-rich-presence', event => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized Discord Rich Presence request.');
    }

    return serverConfig.getDiscordRichPresenceEnabled();
  });

  ipcMain.handle('set-discord-rich-presence', async (event, enabled) => {
    if (!isLocalContentSender(event.sender)) {
      throw new Error('Unauthorized Discord Rich Presence update.');
    }

    const isEnabled = Boolean(enabled);
    serverConfig.setDiscordRichPresenceEnabled(isEnabled);

    if (isEnabled) {
      await initializeDiscord();

      try {
        await updateDiscordActivity(latestTrack);
      } catch (error) {
        console.error('Unable to publish the current Discord activity:', error);
      }
    } else {
      await disableDiscord();
    }

    return isEnabled;
  });

  ipcMain.handle('window-toggle-maximize', event => {
    if (!isShellSender(event.sender) || !mainWindow) {
      throw new Error('Unauthorized window control request.');
    }

    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }

    return mainWindow.isMaximized();
  });

  ipcMain.handle('window-is-maximized', event => {
    if (!isShellSender(event.sender) || !mainWindow) {
      throw new Error('Unauthorized window state request.');
    }

    return mainWindow.isMaximized();
  });

  ipcMain.on('reload-app', event => {
    if (!isLocalContentSender(event.sender)) return;
    loadConfiguredContent();
  });

  ipcMain.on('close-settings', event => {
    if (!isShellSender(event.sender) && !isLocalContentSender(event.sender)) return;
    closeSettingsView();
  });

  ipcMain.handle('open-settings', event => {
    if (!isShellSender(event.sender)) {
      throw new Error('Unauthorized settings request.');
    }

    openSettingsView();
    return Boolean(settingsView);
  });

  ipcMain.on('window-minimize', event => {
    if (!isShellSender(event.sender) || !mainWindow) return;
    mainWindow.minimize();
  });

  ipcMain.on('window-close', event => {
    if (!isShellSender(event.sender) || !mainWindow) return;
    mainWindow.close();
  });
}

// The BrowserWindow is intentionally frameless; shellView supplies the custom
// title bar and window controls.
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    title: applicationTitle,
    icon: path.join(__dirname, 'assets', 'icon-square.png'),
    autoHideMenuBar: true,
    frame: false,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  hasCreatedMainWindow = true;

  mainWindow.on('resize', layoutViews);

  mainWindow.on('maximize', () => {
    shellView?.webContents.send('window-state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    shellView?.webContents.send('window-state', { maximized: false });
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    shellView = null;
    activeContentView = null;
    launchView = null;
    remoteView = null;
    settingsView = null;
  });

  const shell = ensureShellView();
  mainWindow.contentView.addChildView(shell);
  shell.webContents.loadFile(path.join(__dirname, 'assets', 'shell.html'));
  loadConfiguredContent();

  if (pendingSecondInstanceFocus) {
    pendingSecondInstanceFocus = false;
    focusMainWindow();
  }
}

// Register a per-user launcher for packaged Linux runs so desktop shells can
// resolve the runtime app ID to the friendly name and icon.
if (hasSingleInstanceLock && process.platform === 'linux') {
  app.setDesktopName(desktopEntryName);

  // APPIMAGE is the outer image path; process.execPath is the tar package binary.
  const executablePath = process.env.APPIMAGE
    ? path.resolve(process.env.APPIMAGE)
    : (app.isPackaged ? process.execPath : null);

  if (executablePath) {
    try {
      const xdgDataHome = process.env.XDG_DATA_HOME;
      const dataHome = xdgDataHome && path.isAbsolute(xdgDataHome)
        ? xdgDataHome
        : path.join(app.getPath('home'), '.local', 'share');
      const result = registerLinuxDesktopEntry({
        executablePath,
        dataHome,
        iconSource: path.join(__dirname, 'assets', 'icon-square.png'),
        desktopEntryId,
        displayName: applicationTitle,
        description: 'DroppedNeedle desktop music client',
        // A generated desktop launcher can pass this flag; direct file launches cannot.
        execArguments: process.env.APPIMAGE
          ? ['--appimage-extract-and-run']
          : []
      });

      if (!result.registered) {
        console.warn(
          'Unable to register the DroppedNeedle Linux desktop entry:',
          result.reason
        );
      }
    } catch (error) {
      console.warn('Unable to register the DroppedNeedle Linux desktop entry:', error);
    }
  }
}

// Register handlers before creating views so renderer startup cannot race IPC
// registration or Discord initialization.
let isQuitting = false;

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    registerIpcHandlers();
    await initializeDiscord();
    createWindow();
  });

  app.on('before-quit', event => {
    if (isQuitting) return;

    isQuitting = true;
    stopServerHealthMonitoring();
    event.preventDefault();

    disableDiscord()
      .catch(error => {
        console.error('Unable to clean up Discord Rich Presence:', error);
      })
      .finally(() => {
        app.exit(0);
      });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  // External-link requests originate in the remote preload, but are still
  // authorized against the currently active remote WebContentsView.
  ipcMain.on('open-external-url', (event, url) => {
    if (!remoteView || event.sender !== remoteView.webContents) return;
    openExternalUrl(url);
  });

  ipcMain.on('track-update', async (event, track) => {
    if (!remoteView || event.sender !== remoteView.webContents) return;
    if (!track || typeof track !== 'object') return;

    latestTrack = {
      title: typeof track.title === 'string' ? track.title : '',
      artist: typeof track.artist === 'string' ? track.artist : '',
      album: typeof track.album === 'string' ? track.album : '',
      artwork: typeof track.artwork === 'string' ? track.artwork : null,
      paused: track.paused !== false
    };

    try {
      await updateDiscordActivity(latestTrack);
    } catch (err) {
      console.error(
        'Discord activity error:',
        err
      );
    }
  });
}
