const path = require('path');
const { pathToFileURL } = require('url');
const {
  app,
  BrowserWindow,
  WebContentsView,
  clipboard,
  ipcMain,
  session: electronSession,
  shell: electronShell
} = require('electron');

app.setName('DroppedNeedle Primary Prototype');
// Pin the profile folder so the display name above does not move cookies, settings, and cache.
app.setPath('userData', path.join(app.getPath('appData'), 'droppedneedle-desktop'));

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

const { Client } = require('@xhayper/discord-rpc');
const axios = require('axios');
const serverConfig = require('./lib/serverConfig');
const { registerLinuxDesktopEntry } = require('./lib/linuxDesktopIntegration');
const { detectPackageKind } = require('./lib/packageKind');
const { createServerUrlVerifications } = require('./lib/serverUrlVerifications');
const { getServerLoginUrl, inspectServerLoginNavigation } = require('./lib/serverLogin');
const { attachPageWidthOverride } = require('./lib/pageWidthOverride');
const {
  inspectServerResponse,
  describeRequestError,
  getSameOriginRedirectUrl
} = require('./lib/serverVerification');
const { createSenderGuards, isDisplayCaptureFromOrigin, isMainFrameFromOrigin } = require('./lib/ipcSenders');
const { createAppImageUpdateService, resolveAppImagePath } = require('./lib/appImageUpdate');

// Main-process responsibilities are grouped below: Discord, verification,
// view lifecycle, IPC authorization, and application shutdown.

// Linux overlay scrollbars draw above content and fade without resizing the page.
if (hasSingleInstanceLock && process.platform === 'linux') {
  // Ozone must be selected by the executable wrapper before Chromium starts.
  // Use Chromium's compositor-driven frame pacing on native Wayland.
  app.commandLine.appendSwitch('enable-features', 'OverlayScrollbar,WaylandExternalBeginFrameSource');
  // WaylandWpColorManagerV1 can report an SDR desktop with incorrect color
  // spaces, making browser UI and remote content look washed out.
  app.commandLine.appendSwitch('disable-features', 'WaylandWpColorManagerV1');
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
let remoteServerIdentity = null;
let settingsView = null;
let activeContentView = null;
let rpc = null;
let discordConnectionState = 'disconnected';
let latestTrack = null;
// The Enhanced Player deck's artist and album links, which Focused Play opens.
let nowPlayingLinks = { artistHref: '', albumHref: '' };
let focusedPlayOpen = false;
let serverErrorView = null;
let serverHealthTimer = null;
let serverHealthGeneration = 0;
let pendingInitialServerLoadGeneration = null;
let recoveryRemoteView = null;
let recoveryTransitionTimer = null;
let currentServerErrorState = null;
let isServerErrorState = false;
let isRecoveringServer = false;
const serverHealthChecks = new Set();
let hasCreatedMainWindow = false;
let pendingSecondInstanceFocus = false;
const serverUrlVerifications = createServerUrlVerifications();
let discordWork = Promise.resolve();
const defaultServerAppearancePreferences = Object.freeze({
  noDecorations: false,
  largerText: false,
  squareCorners: false,
  theme: 'dark'
});
let serverAppearanceServerIdentity = null;
let serverAppearancePreferences = { ...defaultServerAppearancePreferences };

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

function getDiscordConnectionStatus() {
  return serverConfig.getDiscordRichPresenceEnabled() ? discordConnectionState : 'disabled';
}

function notifyDiscordConnectionStatus() {
  if (!settingsView || settingsView.webContents.isDestroyed()) return;
  settingsView.webContents.send('discord-rpc-status', getDiscordConnectionStatus());
}

function setDiscordConnectionState(state) {
  if (state === discordConnectionState) return;
  discordConnectionState = state;
  notifyDiscordConnectionStatus();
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
  setDiscordConnectionState('connecting');
  client.on('disconnected', () => {
    if (rpc !== client) return;
    rpc = null;
    setDiscordConnectionState('disconnected');
  });

  try {
    await client.login();
    if (!serverConfig.getDiscordRichPresenceEnabled()) {
      await client.destroy();
      setDiscordConnectionState('disconnected');
      return false;
    }
    if (!client.isConnected) throw new Error('Discord IPC disconnected during login.');
    rpc = client;
    setDiscordConnectionState('connected');
    console.log('=== DISCORD LOGIN SUCCESS ===');
    return true;
  } catch (err) {
    setDiscordConnectionState('disconnected');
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
  const client = rpc;
  if (!client) {
    setDiscordConnectionState('disconnected');
    return;
  }

  await clearDiscordActivity();
  if (rpc === client) rpc = null;

  try {
    await client.destroy();
  } catch (err) {
    console.error('Unable to disconnect Discord Rich Presence:', err);
  } finally {
    setDiscordConnectionState('disconnected');
  }
}

function enqueueDiscordWork(work) {
  discordWork = discordWork.then(work, work).catch(error => {
    console.error('Discord Rich Presence operation failed:', error);
  });
  return discordWork;
}

async function updateDiscordActivity(track) {
  if (!track || !serverConfig.getDiscordRichPresenceEnabled() || !rpc?.user) {
    return;
  }

  const coverArtUrl = buildCoverArtUrl(track.releaseGroupId) || buildCoverArtUrl(extractReleaseGroupId(track.artwork));

  if (track.paused) {
    await rpc.user.clearActivity();
    return;
  }

  await rpc.user.setActivity({
    details: track.title,
    state: track.artist || 'Unknown Artist',
    // 1 = STATE: Discord shows the artist in place of the app name.
    statusDisplayType: 1,
    largeImageKey: coverArtUrl || 'logo',
    largeImageText: track.album || 'Dropped Needle',
    type: 2,
    instance: false
  });
}

const musicBrainzIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Cover Art Archive URLs contain the MusicBrainz release-group identifier.
function extractReleaseGroupId(url) {
  if (!url) return null;

  const match = url.match(
    /release-group\/([0-9a-f-]+)/i
  );

  return match ? match[1] : null;
}

function buildCoverArtUrl(releaseGroupId) {
  if (!musicBrainzIdPattern.test(releaseGroupId || '')) return null;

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

function getServerApiUrl(rawUrl, endpointPath) {
  try {
    const parsedUrl = new URL(rawUrl);
    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      return null;
    }

    const basePath = parsedUrl.pathname.replace(/\/+$/, '');
    parsedUrl.pathname = `${basePath}/${endpointPath}`;
    parsedUrl.search = '';
    parsedUrl.hash = '';
    return parsedUrl;
  } catch {
    return null;
  }
}

async function getServerAuthProviders(rawUrl) {
  const providersUrl = getServerApiUrl(rawUrl, 'api/v3/auth/providers');
  if (!providersUrl) {
    return {
      available: false,
      local: false,
      otherMethods: false,
      passwordRecovery: false,
      minPasswordLength: null
    };
  }

  try {
    const response = await axios.get(providersUrl.toString(), {
      timeout: 10000,
      maxRedirects: 0,
      maxContentLength: 64 * 1024,
      maxBodyLength: 64 * 1024,
      responseType: 'json',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'DroppedNeedle Desktop'
      }
    });
    const data = response.data;
    if (!data || typeof data.local !== 'boolean') {
      return {
        available: false,
        local: false,
        otherMethods: false,

        passwordRecovery: false,
        minPasswordLength: null
      };
    }

    const minPasswordLength = Number.isSafeInteger(data.min_password_length) &&
      data.min_password_length >= 1 &&
      data.min_password_length <= 4096
      ? data.min_password_length
      : null;

    return {
      available: true,
      local: data.local,
      otherMethods: Boolean(data.plex || data.jellyfin),
      passwordRecovery: data.password_recovery !== false,
      minPasswordLength
    };
  } catch {
    return {
      available: false,
      local: false,
      otherMethods: false,
      passwordRecovery: false,
      minPasswordLength: null
    };
  }
}

async function readLimitedResponseText(response, maximumBytes) {
  if (!response.body) return '';

  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
    await response.body.cancel();
    throw new Error('Authentication response is too large.');
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        throw new Error('Authentication response is too large.');
      }

      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

function loadServerLoginView(rawUrl) {
  const loginUrl = getServerLoginUrl(rawUrl);
  if (!loginUrl) {
    return { success: false, message: 'Verify the server URL before using the server login page.' };
  }

  stopServerHealthMonitoring();
  closeSettingsView();
  isServerErrorState = false;
  currentServerErrorState = null;

  if (activeContentView) destroyContentView(activeContentView);
  const view = createRemoteView(rawUrl, { serverLogin: true });
  showContentView(view);
  remoteView = view;
  remoteServerIdentity = getServerIdentity(rawUrl);
  sendServerState();

  view.webContents.loadURL(loginUrl).catch(error => {
    if (error.code === 'ERR_ABORTED') return;
    console.error('Unable to load the DroppedNeedle server login page:', error);
  });

  return { success: true };
}

function openServerLoginPage(rawUrl, allowInsecureHttp) {
  const loginUrl = getServerLoginUrl(rawUrl);
  if (!loginUrl) {
    return { success: false, message: 'Verify the server URL before using the server login page.' };
  }
  if (new URL(loginUrl).protocol === 'http:' && allowInsecureHttp !== true) {
    return {
      success: false,
      message: 'Confirm that you understand this HTTP connection is not encrypted.'
    };
  }

  return loadServerLoginView(rawUrl);
}

async function authenticateServer(rawUrl, username, password, allowInsecureHttp) {
  const loginUrl = getServerApiUrl(rawUrl, 'api/v3/auth/login');
  if (!loginUrl) return { success: false, message: 'Verify the server URL before signing in.' };

  if (
    typeof username !== 'string' ||
    !username.trim() ||
    username.length > 1024 ||
    typeof password !== 'string' ||
    !password ||
    password.length > 4096
  ) {
    return { success: false, message: 'Enter a valid username and password.' };
  }

  if (loginUrl.protocol === 'http:' && allowInsecureHttp !== true) {
    return {
      success: false,
      message: 'Confirm that you understand this HTTP connection is not encrypted.'
    };
  }

  const providers = await getServerAuthProviders(rawUrl);
  if (!providers.available) {
    return {
      success: false,
      message: 'Unable to reach the server or confirm sign-in options. Check that it is online and try again.'
    };
  }
  if (!providers.local) {
    return {
      success: false,
      message: 'Password sign-in is disabled for this server. Contact your server administrator.'
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await electronSession.defaultSession.fetch(loginUrl.toString(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ username: username.trim(), password }),
      credentials: 'include',
      redirect: 'error',
      signal: controller.signal
    });

    if (response.status === 401) {
      await response.body?.cancel();
      return { success: false, message: 'Invalid username or password.' };
    }
    if (response.status === 403) {
      await response.body?.cancel();
      return {
        success: false,
        message: 'Password sign-in is disabled for this server. Contact your server administrator.'
      };
    }
    if (response.status === 429) {
      await response.body?.cancel();
      return { success: false, message: 'Too many sign-in attempts. Wait and try again.' };
    }
    if ([502, 503, 504].includes(response.status)) {
      await response.body?.cancel();
      return { success: false, message: 'The server is unavailable. Check that it is online and try again.' };
    }
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
      await response.body?.cancel();
      return { success: false, message: 'The server could not complete sign-in.' };
    }

    const payload = JSON.parse(await readLimitedResponseText(response, 64 * 1024));
    if (!payload?.user || typeof payload.user !== 'object') {
      return { success: false, message: 'The server returned an invalid sign-in response.' };
    }

    selectAppearanceServer(rawUrl);
    serverConfig.setServerUrl(rawUrl);
    sendServerState();
    return { success: true };
  } catch {
    return {
      success: false,
      message: controller.signal.aborted
        ? 'The server took too long to respond.'
        : 'Unable to reach the server or complete sign-in. Check that it is online and try again.'
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function resetServerPassword(rawUrl, username, recoveryCode, newPassword, allowInsecureHttp) {
  const resetUrl = getServerApiUrl(rawUrl, 'api/v3/auth/password-recovery/reset');
  if (!resetUrl) return { success: false, message: 'Verify the server URL before resetting a password.' };

  if (
    typeof username !== 'string' ||
    !username.trim() ||
    username.length > 1024 ||
    typeof recoveryCode !== 'string' ||
    !recoveryCode.trim() ||
    recoveryCode.length > 4096 ||
    typeof newPassword !== 'string' ||
    !newPassword ||
    newPassword.length > 4096
  ) {
    return { success: false, message: 'Enter a valid username, recovery code, and new password.' };
  }

  if (resetUrl.protocol === 'http:' && allowInsecureHttp !== true) {
    return {
      success: false,
      message: 'Confirm that you understand this HTTP connection is not encrypted.'
    };
  }

  const providers = await getServerAuthProviders(rawUrl);
  if (!providers.available) {
    return {
      success: false,
      message: 'Unable to reach the server or confirm recovery options. Check that it is online and try again.'
    };
  }
  if (!providers.local) {
    return {
      success: false,
      message: 'Local password recovery is unavailable. Contact your server administrator.'
    };
  }
  if (providers.passwordRecovery === false) {
    return {
      success: false,
      unsupported: true,
      message: 'This server does not support password recovery. Contact your server administrator.'
    };
  }
  if (providers.minPasswordLength && newPassword.length < providers.minPasswordLength) {
    return {
      success: false,
      message: `Choose a password with at least ${providers.minPasswordLength} characters.`
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await electronSession.defaultSession.fetch(resetUrl.toString(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        username: username.trim(),
        recovery_code: recoveryCode.trim(),
        new_password: newPassword
      }),
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal
    });

    if (response.status === 204) {
      if (response.body) await response.body.cancel().catch(() => {});
      return { success: true };
    }

    if (response.body) await response.body.cancel().catch(() => {});

    if (response.status === 404 || response.status === 405 || response.status === 501) {
      return {
        success: false,
        unsupported: true,
        message: 'This server does not support password recovery. Contact your server administrator.'
      };
    }
    if (response.status === 400 || response.status === 401 || response.status === 422) {
      return {
        success: false,
        message: 'The recovery code may be invalid or expired, or the new password does not meet the server requirements.'
      };
    }
    if (response.status === 403) {
      return {
        success: false,
        unsupported: true,
        message: 'Password recovery is disabled for this server. Contact your server administrator.'
      };
    }
    if (response.status === 429) {
      return { success: false, message: 'Too many recovery attempts. Wait and try again.' };
    }

    return { success: false, message: 'The server could not reset the password.' };
  } catch {
    return {
      success: false,
      message: controller.signal.aborted
        ? 'The server took too long to respond.'
        : 'Unable to reset the password on that server.'
    };
  } finally {
    clearTimeout(timeout);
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

  if (parsedUrl.username || parsedUrl.password) {
    return {
      valid: false,
      message: 'Do not include credentials in the server URL.'
    };
  }

  if (!isSupportedServerUrl(parsedUrl.toString())) {
    return {
      valid: false,
      message: 'The URL must use HTTP or HTTPS.'
    };
  }

  const requestedUrl = parsedUrl.toString();
  const expectedOrigin = parsedUrl.origin;

  try {
    for (let redirects = 0; redirects <= 5; redirects++) {
      const response = await axios.get(parsedUrl.toString(), {
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: 2 * 1024 * 1024,
        maxBodyLength: 2 * 1024 * 1024,
        responseType: 'text',
        validateStatus: status => status >= 200 && status < 400,
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': 'DroppedNeedle Desktop'
        }
      });

      if (response.status < 300) {
        return inspectServerResponse(requestedUrl, response);
      }

      const location = response.headers.location;
      const redirectedUrl = getSameOriginRedirectUrl(
        parsedUrl.toString(),
        location,
        expectedOrigin
      );
      if (!redirectedUrl) {
        return {
          valid: false,
          message: 'The server redirected to an unsupported address.',
          statusCode: response.status
        };
      }
      if (redirects === 5) {
        return {
          valid: false,
          message: 'The server redirected too many times.',
          statusCode: response.status
        };
      }

      parsedUrl = new URL(redirectedUrl);
    }

    return { valid: false, message: 'The server redirected too many times.' };
  } catch (error) {
    return describeRequestError(error);
  }
}

function getServerState() {
  return {
    configured: Boolean(serverConfig.getServerUrl()) && !isServerErrorState,
    launcher: activeContentView === launchView,
    title: applicationTitle
  };
}

function getServerIdentity(rawUrl) {
  if (typeof rawUrl !== 'string') return null;

  try {
    const parsedUrl = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) return null;

    const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
    return `${parsedUrl.origin}${pathname}`;
  } catch {
    return null;
  }
}

function getServerAppearancePreferences() {
  const serverIdentity = getServerIdentity(serverConfig.getServerUrl());
  if (!serverIdentity || serverIdentity !== serverAppearanceServerIdentity) {
    return { ...defaultServerAppearancePreferences };
  }

  return { ...serverAppearancePreferences };
}

function notifyServerAppearancePreferences() {
  for (const view of [launchView, settingsView, serverErrorView, shellView]) {
    if (!view || view.webContents.isDestroyed()) continue;
    view.webContents.send('server-appearance-preferences', getServerAppearancePreferences());
  }
}

function selectAppearanceServer(rawUrl) {
  const serverIdentity = getServerIdentity(rawUrl);
  if (serverIdentity === serverAppearanceServerIdentity) return;

  serverAppearanceServerIdentity = serverIdentity;
  serverAppearancePreferences = {
    ...defaultServerAppearancePreferences,
    theme: serverIdentity ? serverConfig.getServerTheme(serverIdentity) : 'dark'
  };
  notifyServerAppearancePreferences();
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

const trustedLocalDocuments = {
  shell: pathToFileURL(path.join(__dirname, 'assets', 'shell.html')).href,
  launch: pathToFileURL(path.join(__dirname, 'assets', 'launch.html')).href,
  settings: pathToFileURL(path.join(__dirname, 'assets', 'settings.html')).href,
  serverError: pathToFileURL(path.join(__dirname, 'assets', 'server-error.html')).href
};

const {
  isShellSender,
  isLaunchSender,
  isSettingsSender,
  isLocalContentSender
} = createSenderGuards(() => ({
  shell: shellView,
  launch: launchView,
  settings: settingsView,
  serverError: serverErrorView
}), trustedLocalDocuments);

function isRemoteMainFrameSender(event) {
  if (
    !remoteView ||
    !event.sender
  ) {
    return false;
  }

  const configuredUrl = serverConfig.getServerUrl();
  const configuredIdentity = getServerIdentity(configuredUrl);
  if (!configuredIdentity || configuredIdentity !== remoteServerIdentity) return false;

  try {
    return isMainFrameFromOrigin(
      event,
      remoteView.webContents,
      new URL(configuredUrl).origin
    );
  } catch {
    return false;
  }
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
  if (!mainWindow || !settingsView) return;
  const [width, height] = mainWindow.getContentSize();
  const inset = 16;
  settingsView.setBounds({
    x: inset,
    y: topBarHeight,
    width: Math.max(0, width - inset * 2),
    height: Math.max(0, height - topBarHeight - inset)
  });
}

function ensureShellView() {
  if (shellView) return shellView;

  shellView = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload', 'shell-preload.js')
    }
  });
  shellView.setBackgroundColor('#00000000');

  return shellView;
}


function createLocalContentView() {
  return { webContents: mainWindow.webContents, setBackgroundColor() {} };
}

function createLaunchView() {
  return createLocalContentView();
}

function returnToLauncherSignIn(view) {
  if (remoteView !== view || !mainWindow) return;

  stopServerHealthMonitoring();
  closeSettingsView();
  isServerErrorState = false;
  currentServerErrorState = null;
  latestTrack = null;
  focusedPlayOpen = false;
  if (typeof sendFocusedPlayState === 'function') sendFocusedPlayState();
  void enqueueDiscordWork(clearDiscordActivity);
  loadLaunchView({ returnToSignIn: true });
  sendServerState();
}

// Remote content is isolated from local settings APIs. Navigation is limited
// to the verified origin, except for an explicitly opened server login page.
function createRemoteView(url, { serverLogin = false } = {}) {
  const view = { webContents: mainWindow.webContents };
  attachPageWidthOverride(view.webContents);
  const trackedEvents = ['will-navigate', 'will-redirect', 'did-navigate', 'did-navigate-in-page', 'did-fail-load', 'did-finish-load'];
  const existingListeners = new Map(trackedEvents.map(name => [name, new Set(view.webContents.listeners(name))]));

  const remoteUrl = new URL(url);
  const remoteOrigin = remoteUrl.origin;
  const remoteBasePath = remoteUrl.pathname.replace(/\/+$/, '');
  const isSameOrigin = navigationUrl => {
    try {
      return new URL(navigationUrl).origin === remoteOrigin;
    } catch {
      return false;
    }
  };
  const isLauncherSignInUrl = navigationUrl => {
    try {
      const target = new URL(navigationUrl);
      const targetPath = target.pathname.replace(/\/+$/, '') || '/';
      return target.origin === remoteOrigin && (
        targetPath === '/login' || targetPath === `${remoteBasePath}/login`
      );
    } catch {
      return false;
    }
  };
  const completeServerLogin = navigationUrl => {
    if (!serverLogin || remoteView !== view) return;
    const outcome = inspectServerLoginNavigation(navigationUrl, url);
    if (outcome.type !== 'success') return;

    serverConfig.setServerUrl(url);
    stopServerHealthMonitoring();
    isServerErrorState = false;
    currentServerErrorState = null;
    sendServerState();
    loadRemoteView(url);
    startServerHealthMonitoring(url, { loadInitially: false, checkImmediately: false });
  };

  view.webContents.on('will-navigate', (event, navigationUrl) => {
    if (serverLogin) {
      try {
        if (!['http:', 'https:'].includes(new URL(navigationUrl).protocol)) {
          event.preventDefault();
          console.warn('Blocked unsupported server-login navigation.');
        }
      } catch {
        event.preventDefault();
      }
      return;
    }

    if (isLauncherSignInUrl(navigationUrl)) {
      event.preventDefault();
      returnToLauncherSignIn(view);
      return;
    }
    if (isSameOrigin(navigationUrl)) return;

    event.preventDefault();
    console.warn('Blocked unsolicited cross-origin navigation from DroppedNeedle server.');
  });

  view.webContents.on('will-redirect', (event, navigationUrl) => {
    if (serverLogin) {
      try {
        if (!['http:', 'https:'].includes(new URL(navigationUrl).protocol)) {
          event.preventDefault();
          console.warn('Blocked unsupported server-login redirect.');
        }
      } catch {
        event.preventDefault();
      }
      return;
    }

    if (isLauncherSignInUrl(navigationUrl)) {
      event.preventDefault();
      returnToLauncherSignIn(view);
      return;
    }
    if (isSameOrigin(navigationUrl)) return;
    event.preventDefault();
    console.warn('Blocked cross-origin redirect from DroppedNeedle server:', navigationUrl);
  });

  view.webContents.on('did-navigate', (_event, navigationUrl) => {
    completeServerLogin(navigationUrl);
  });

  view.webContents.on('did-navigate-in-page', (_event, navigationUrl, isMainFrame) => {
    if (isMainFrame && !serverLogin && isLauncherSignInUrl(navigationUrl)) {
      returnToLauncherSignIn(view);
      return;
    }
    if (isMainFrame) completeServerLogin(navigationUrl);
  });

  view.webContents.on('did-finish-load', () => {
    if (remoteView === view) sendStaticPlayerBarPreference();
  });

  view.webContents.setWindowOpenHandler(() => {
    return { action: 'deny' };
  });

  view.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || remoteView !== view) return;

    if (serverLogin) {
      console.warn('DroppedNeedle server login page failed to load:', errorDescription);
      return;
    }

    console.warn('DroppedNeedle server page failed to load:', errorDescription);
    showServerErrorView({ statusCode: null });
  });

  view.trackedListeners = trackedEvents.flatMap(name =>
    view.webContents.listeners(name)
      .filter(listener => !existingListeners.get(name).has(listener))
      .map(listener => [name, listener])
  );
  return view;
}

function removeContentView(view) {
  if (!mainWindow || !view) return;
  for (const [name, listener] of view.trackedListeners || []) {
    view.webContents.removeListener(name, listener);
  }
}

// Destroying inactive views stops renderer timers, media polling, and stale IPC
// events instead of merely removing the view from the visual hierarchy.
function destroyContentView(view) {
  if (!view) return;

  removeContentView(view);

  if (activeContentView === view) activeContentView = null;
  if (launchView === view) launchView = null;
  if (settingsView === view) settingsView = null;
  if (remoteView === view) {
    remoteView = null;
    remoteServerIdentity = null;
  }
  if (serverErrorView === view) {
    serverErrorView = null;
    currentServerErrorState = null;
  }
  if (recoveryRemoteView === view) recoveryRemoteView = null;

}

function showContentView(view) {
  if (!mainWindow || !view) return;

  if (activeContentView && activeContentView !== view) {
    destroyContentView(activeContentView);
  }

  activeContentView = view;
}

function loadLaunchView({ returnToSignIn = false } = {}) {
  const view = createLaunchView();
  launchView = view;
  showContentView(view);
  const launchPage = path.join(__dirname, 'assets', 'launch.html');
  const loadPromise = returnToSignIn
    ? view.webContents.loadFile(launchPage, { query: { returnToSignIn: '1' } })
    : view.webContents.loadFile(launchPage);
  loadPromise.catch(error => {
    if (error.code !== 'ERR_ABORTED') console.error('Unable to load the Desktop launcher:', error);
  });
}

function loadRemoteView(url) {
  selectAppearanceServer(url);
  if (activeContentView) destroyContentView(activeContentView);
  const view = createRemoteView(url);
  showContentView(view);
  remoteView = view;
  remoteServerIdentity = getServerIdentity(url);
  sendServerState();
  view.webContents.loadURL(url).catch(error => {
    if (error.code === 'ERR_ABORTED') return;
    console.error('Unable to load DroppedNeedle server:', error);
    if (remoteView === view) showServerErrorView({ statusCode: null });
  });
}

// Keep the outage screen and shell above the candidate remote during recovery.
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
  pendingInitialServerLoadGeneration = null;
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
    focusedPlayOpen = false;
    if (typeof sendFocusedPlayState === 'function') sendFocusedPlayState();
    void enqueueDiscordWork(clearDiscordActivity);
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
  destroyContentView(errorView);
  const view = createRemoteView(url);
  recoveryRemoteView = view;
  remoteView = view;
  remoteServerIdentity = getServerIdentity(url);
  activeContentView = view;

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

  recoveryRemoteView = null;
  isRecoveringServer = false;
  isServerErrorState = false;
  sendServerState();
}

async function checkServerHealth(url, generation) {
  if (serverHealthChecks.has(generation) || isRecoveringServer) return;
  serverHealthChecks.add(generation);

  try {
    const result = await verifyDroppedNeedleUrl(url);
    if (generation !== serverHealthGeneration || serverConfig.getServerUrl() !== url) return;

    if (!result.valid) {
      if (pendingInitialServerLoadGeneration === generation) {
        pendingInitialServerLoadGeneration = null;
      }
      showServerErrorView(result);
      return;
    }

    if (isServerErrorState) {
      await recoverServer(url, generation);
    } else if (pendingInitialServerLoadGeneration === generation) {
      pendingInitialServerLoadGeneration = null;
      loadRemoteView(url);
    }
  } catch (error) {
    console.error('Unexpected server health-check failure:', error);
    if (generation === serverHealthGeneration && serverConfig.getServerUrl() === url) {
      if (pendingInitialServerLoadGeneration === generation) {
        pendingInitialServerLoadGeneration = null;
      }
      showServerErrorView({ statusCode: null });
    }
  } finally {
    serverHealthChecks.delete(generation);
  }
}

function startServerHealthMonitoring(url, { loadInitially = false, checkImmediately = true } = {}) {
  serverHealthGeneration += 1;
  const generation = serverHealthGeneration;
  pendingInitialServerLoadGeneration = loadInitially ? generation : null;

  serverHealthTimer = setInterval(() => {
    void checkServerHealth(url, generation);
  }, serverHealthCheckInterval);
  if (checkImmediately) {
    void checkServerHealth(url, generation);
  }
}

function closeSettingsView() {
  if (!mainWindow || !settingsView) return;

  const view = settingsView;
  settingsView = null;
  mainWindow.contentView.removeChildView(view);
  if (!view.webContents.isDestroyed()) view.webContents.destroy();
  if (!mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('primary-settings-state', { open: false });
    mainWindow.webContents.focus();
  }
  sendSettingsState(false);
}

function openSettingsView() {
  if (!mainWindow || !serverConfig.getServerUrl()) return;

  if (settingsView) {
    closeSettingsView();
    return;
  }

  const view = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsView = view;
  view.setBackgroundColor('#00000000');
  mainWindow.contentView.addChildView(view);
  layoutViews();
  mainWindow.webContents.send('primary-settings-state', { open: true });
  view.webContents.once('did-finish-load', () => {
    if (settingsView === view) view.webContents.focus();
  });
  view.webContents.loadFile(path.join(__dirname, 'assets', 'settings.html')).catch(error => {
    console.error('Unable to load Desktop settings:', error);
    if (settingsView === view) closeSettingsView();
  });
  sendSettingsState(true);
}

function sendSettingsState(open) {
  if (shellView && !shellView.webContents.isDestroyed()) {
    shellView.webContents.send('settings-state', { open });
  }
}

function focusedPlayState() {
  return { open: focusedPlayOpen, view: serverConfig.getFocusedPlayView(), track: latestTrack && { ...latestTrack, ...nowPlayingLinks } };
}

function sendFocusedPlayState() {
  if (mainWindow && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('focused-play-state', focusedPlayState());
  }
}

// The remote page receives only this boolean; preference storage stays in the main process.
function sendStaticPlayerBarPreference() {
  if (!remoteView || !mainWindow || mainWindow.webContents.isDestroyed()) return;
  remoteView.webContents.send('primary-player-bar-preference', serverConfig.getStaticPlayerBarEnabled());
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
  focusedPlayOpen = false;
  if (typeof sendFocusedPlayState === 'function') sendFocusedPlayState();
  void enqueueDiscordWork(clearDiscordActivity);

  const url = serverConfig.getServerUrl();
  selectAppearanceServer(url);
  if (url && isSupportedServerUrl(url)) {
    loadRemoteView(url);
    startServerHealthMonitoring(url, { loadInitially: false, checkImmediately: false });
  } else {
    loadLaunchView();
  }

  sendServerState();
}

let appImageUpdateService = null;

// Only AppImage builds can replace themselves; other formats keep the GitHub release link.
function getAppImageUpdateService() {
  if (!appImageUpdateService) {
    appImageUpdateService = createAppImageUpdateService({
      appImagePath: resolveAppImagePath({
        isPackaged: app.isPackaged,
        platform: process.platform,
        env: process.env
      }),
      loadUpdater: () => require('electron-updater').autoUpdater,
      processId: process.pid,
      quitApp: () => app.quit(),
      environment: process.env,
      publish: state => {
        if (settingsView && !settingsView.webContents.isDestroyed()) {
          settingsView.webContents.send('app-update-state', state);
        }
      }
    });
  }
  return appImageUpdateService;
}

// Focused Play's visualizer is the only display capture. It returns this frame's own audio, never the screen or another window.
function isFocusedPlayCaptureRequest(request) {
  if (!focusedPlayOpen || !remoteView || !mainWindow) return false;

  const configuredUrl = serverConfig.getServerUrl();
  const configuredIdentity = getServerIdentity(configuredUrl);
  if (!configuredIdentity || configuredIdentity !== remoteServerIdentity) return false;

  try {
    return isDisplayCaptureFromOrigin(request, remoteView.webContents, new URL(configuredUrl).origin);
  } catch {
    return false;
  }
}

function registerDisplayMediaHandler() {
  electronSession.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!isFocusedPlayCaptureRequest(request)) {
      callback(null);
      return;
    }
    // enableLocalEcho keeps the captured audio playing through the speakers.
    callback({ video: request.frame, audio: request.frame, enableLocalEcho: true });
  });
}

// Every IPC handler validates its sender because local and remote views share
// the same main-process channel namespace.
function registerIpcHandlers() {
  const isPrimarySender = event =>
    isRemoteMainFrameSender(event) || isLocalContentSender(event);
  ipcMain.on('primary-remote-preload-authorized', event => {
    event.returnValue = Boolean(remoteView && mainWindow &&
      event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame);
  });
  ipcMain.on('primary-player-bar-preference-sync', event => {
    event.returnValue = Boolean(isRemoteMainFrameSender(event) && serverConfig.getStaticPlayerBarEnabled());
  });
  ipcMain.on('primary-shell-preload-authorized', event => {
    event.returnValue = Boolean(mainWindow && event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame);
  });
  ipcMain.on('primary-window-action', (event, action) => {
    if (!isPrimarySender(event) || !mainWindow) return;
    if (action === 'settings' && isRemoteMainFrameSender(event)) openSettingsView();
    else if (action === 'minimize') mainWindow.minimize();
    else if (action === 'maximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === 'close') mainWindow.close();
  });
  ipcMain.handle('get-server-state', event => {
    if (!isShellSender(event)) {
      throw new Error('Unauthorized server-state request.');
    }

    return getServerState();
  });
  ipcMain.handle('focused-play-state', event => {
    if (!isRemoteMainFrameSender(event)) throw new Error('Unauthorized Focused Play request.');
    return focusedPlayState();
  });
  ipcMain.on('focused-play-close', event => {
    if (!isRemoteMainFrameSender(event)) return;
    focusedPlayOpen = false;
    if (typeof sendFocusedPlayState === 'function') sendFocusedPlayState();
  });
  // Focused Play belongs to the Enhanced Media Player bar. With the bar off, the service's floating player must not open it.
  ipcMain.on('focused-play-toggle', event => {
    if (!isRemoteMainFrameSender(event)) return;
    focusedPlayOpen = !focusedPlayOpen && Boolean(latestTrack?.title) && serverConfig.getStaticPlayerBarEnabled();
    sendFocusedPlayState();
  });
  ipcMain.on('now-playing-links', (event, links) => {
    if (!isRemoteMainFrameSender(event) || !links || typeof links !== 'object') return;
    nowPlayingLinks = {
      artistHref: typeof links.artistHref === 'string' ? links.artistHref : '',
      albumHref: typeof links.albumHref === 'string' ? links.albumHref : ''
    };
    sendFocusedPlayState();
  });
  // The shell closes Focused Play and the remote page follows the deck link the user picked.
  ipcMain.on('focused-play-navigate', (event, href) => {
    const isPrimaryShell = Boolean(mainWindow && event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame);
    const isDeckLink = typeof href === 'string' && Boolean(href) &&
      (href === nowPlayingLinks.artistHref || href === nowPlayingLinks.albumHref);
    if (!isPrimaryShell || !isDeckLink) return;
    focusedPlayOpen = false;
    sendFocusedPlayState();
    if (remoteView && !remoteView.webContents.isDestroyed()) {
      remoteView.webContents.send('focused-play-navigate', href);
    }
  });

  ipcMain.handle('get-app-version', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized application version request.');
    }

    return app.getVersion();
  });

  ipcMain.handle('get-app-package-kind', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized application package request.');
    }

    return detectPackageKind({
      isPackaged: app.isPackaged,
      platform: process.platform,
      env: process.env
    });
  });

  ipcMain.handle('check-latest-version', async event => {
    if (!isSettingsSender(event) && !isLaunchSender(event)) {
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

  const requireAppUpdateSender = event => {
    if (!isSettingsSender(event)) {
      throw new Error('Unauthorized application update request.');
    }
    return getAppImageUpdateService();
  };
  ipcMain.handle('get-app-update-state', async event => requireAppUpdateSender(event).getState());
  ipcMain.handle('check-app-update', async event => requireAppUpdateSender(event).checkForUpdate());
  ipcMain.handle('download-app-update', async event => requireAppUpdateSender(event).downloadUpdate());
  ipcMain.handle('install-app-update', async event => requireAppUpdateSender(event).installUpdate());

  let currentReleaseNotes = null;
  let releaseNotesRequest = null;
  ipcMain.handle('get-current-release-notes', async event => {
    if (!isSettingsSender(event)) {
      throw new Error('Unauthorized release notes content request.');
    }

    if (currentReleaseNotes) return currentReleaseNotes;
    if (!releaseNotesRequest) {
      const version = app.getVersion();
      const tag = `v${version}`;
      releaseNotesRequest = axios.get(
        `https://api.github.com/repos/ericmhunt/DroppedNeedle-Desktop/releases/tags/${encodeURIComponent(tag)}`,
        {
          headers: { 'User-Agent': 'DroppedNeedle-Desktop', Accept: 'application/vnd.github+json' },
          responseType: 'json',
          timeout: 10000,
          maxRedirects: 0,
          maxContentLength: 1024 * 1024
        }
      ).then(({ data }) => {
        if (data?.tag_name !== tag || data.draft ||
            (data.body != null && typeof data.body !== 'string')) {
          throw new Error('Invalid release notes response.');
        }

        const notes = {
          version,
          body: data.body || '',
          publishedAt: typeof data.published_at === 'string' && Number.isFinite(Date.parse(data.published_at))
            ? new Date(data.published_at).toISOString()
            : null
        };
        if (notes.body.trim()) currentReleaseNotes = notes;
        return notes;
      }).catch(error => {
        if (error.response?.status === 404) return null;
        throw new Error('Unable to retrieve release notes from GitHub.');
      }).finally(() => {
        releaseNotesRequest = null;
      });
    }
    return releaseNotesRequest;
  });

  ipcMain.handle('open-release-notes', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized release notes request.');
    }

    const releaseUrl = `https://github.com/ericmhunt/DroppedNeedle-Desktop/releases/tag/v${encodeURIComponent(app.getVersion())}`;
    openExternalUrl(releaseUrl);
    return true;
  });

  ipcMain.handle('get-server-url', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized server URL request.');
    }

    if (isLaunchSender(event)) {
      return serverConfig.getServerUrl() || serverConfig.getDraftServerUrl();
    }
    return serverConfig.getServerUrl();
  });


  ipcMain.handle('open-project-repository', async event => {
    if (!isSettingsSender(event)) {
      throw new Error('Unauthorized project repository request.');
    }

    await electronShell.openExternal('https://github.com/ericmhunt/DroppedNeedle-Desktop');
    return true;
  });

  ipcMain.handle('get-server-appearance-preferences', event => {
    if (!isLocalContentSender(event) && !isShellSender(event)) {
      throw new Error('Unauthorized local appearance request.');
    }

    return getServerAppearancePreferences();
  });

  ipcMain.handle('verify-server-url', async (event, url) => {
    if (!isLaunchSender(event) && !isSettingsSender(event)) {
      throw new Error('Unauthorized server verification request.');
    }
    if (isLaunchSender(event)) pendingInitialServerLoadGeneration = null;

    const attempt = serverUrlVerifications.begin(event.sender);
    const verification = await verifyDroppedNeedleUrl(url);
    if (verification.valid &&
      serverUrlVerifications.record(event.sender, attempt, verification.url)) {
      if (isLaunchSender(event)) {
        selectAppearanceServer(verification.url);
        serverConfig.setDraftServerUrl(verification.url);
      }
    }
    return verification;
  });

  ipcMain.handle('get-auth-providers', async (event, url) => {
    if (!isLaunchSender(event) || url !== serverUrlVerifications.get(event.sender)?.url) {
      throw new Error('Unauthorized server authentication request.');
    }

    return getServerAuthProviders(url);
  });

  ipcMain.handle('login-server', async (event, credentials) => {
    if (!isLaunchSender(event) || !credentials || typeof credentials !== 'object') {
      throw new Error('Unauthorized server sign-in request.');
    }

    const verification = serverUrlVerifications.get(event.sender);
    if (!verification || credentials.url !== verification.url) {
      throw new Error('Verify the server URL before signing in.');
    }

    const result = await authenticateServer(
      credentials.url,
      credentials.username,
      credentials.password,
      credentials.allowInsecureHttp
    );
    if (result.success) serverUrlVerifications.consume(event.sender, verification);
    return result;
  });

  ipcMain.handle('open-server-login-page', async (event, request) => {
    if (!isLaunchSender(event) || !request || typeof request !== 'object') {
      throw new Error('Unauthorized server login request.');
    }

    const verification = serverUrlVerifications.get(event.sender);
    if (!verification || request.url !== verification.url) {
      throw new Error('Verify the server URL before opening the server login page.');
    }

    const result = await openServerLoginPage(
      request.url,
      request.allowInsecureHttp
    );
    if (result.success) serverUrlVerifications.consume(event.sender, verification);
    return result;
  });

  ipcMain.handle('reset-server-password', async (event, request) => {
    if (!isLaunchSender(event) || !request || typeof request !== 'object') {
      throw new Error('Unauthorized password recovery request.');
    }

    const verification = serverUrlVerifications.get(event.sender);
    if (!verification || request.url !== verification.url) {
      throw new Error('Verify the server URL before resetting a password.');
    }

    return resetServerPassword(
      request.url,
      request.username,
      request.recoveryCode,
      request.newPassword,
      request.allowInsecureHttp
    );
  });

  ipcMain.handle('copy-owner-recovery-command', event => {
    if (!isLaunchSender(event)) {
      throw new Error('Unauthorized owner recovery clipboard request.');
    }

    clipboard.writeText('docker compose run --rm droppedneedle droppedneedle-tool recovery-code YOUR_USERNAME');
    return true;
  });

  ipcMain.handle('set-server-url', (event, url) => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized server URL update.');
    }
    const verification = serverUrlVerifications.get(event.sender);
    if (!verification || url !== verification.url) {
      throw new Error('Verify the server URL before saving it.');
    }

    selectAppearanceServer(url);
    serverConfig.setServerUrl(url);
    serverUrlVerifications.consume(event.sender, verification);
    sendServerState();
    return true;
  });

  ipcMain.handle('clear-server-url', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized server URL removal.');
    }

    selectAppearanceServer(null);
    serverConfig.clearServerUrl();
    sendServerState();
    return true;
  });

  ipcMain.handle('get-discord-rpc-status', event => {
    if (!isSettingsSender(event)) {
      throw new Error('Unauthorized Discord IPC status request.');
    }
    return getDiscordConnectionStatus();
  });

  ipcMain.handle('get-discord-rich-presence', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Discord Rich Presence request.');
    }

    return serverConfig.getDiscordRichPresenceEnabled();
  });

  ipcMain.handle('set-discord-rich-presence', async (event, enabled) => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Discord Rich Presence update.');
    }

    const isEnabled = Boolean(enabled);
    serverConfig.setDiscordRichPresenceEnabled(isEnabled);
    notifyDiscordConnectionStatus();

    await enqueueDiscordWork(async () => {
      if (!serverConfig.getDiscordRichPresenceEnabled()) {
        await disableDiscord();
        return;
      }

      await initializeDiscord();
      await updateDiscordActivity(latestTrack);
    });

    return isEnabled;
  });

  ipcMain.handle('get-static-player-bar', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized player preference request.');
    }

    return serverConfig.getStaticPlayerBarEnabled();
  });

  ipcMain.handle('set-static-player-bar', (event, enabled) => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized player preference update.');
    }

    const isEnabled = Boolean(enabled);
    serverConfig.setStaticPlayerBarEnabled(isEnabled);
    if (!isEnabled && focusedPlayOpen) {
      focusedPlayOpen = false;
      sendFocusedPlayState();
    }
    sendStaticPlayerBarPreference();
    return isEnabled;
  });

  ipcMain.handle('get-focused-play-view', event => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Focused Play preference request.');
    }

    return serverConfig.getFocusedPlayView();
  });

  // An unsupported view leaves the saved choice unchanged, and the saved value is returned so Settings shows what is stored.
  ipcMain.handle('set-focused-play-view', (event, view) => {
    if (!isLocalContentSender(event)) {
      throw new Error('Unauthorized Focused Play preference update.');
    }

    serverConfig.setFocusedPlayView(view);
    return serverConfig.getFocusedPlayView();
  });

  ipcMain.handle('window-toggle-maximize', event => {
    if (!isShellSender(event) || !mainWindow) {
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
    if (!isShellSender(event) || !mainWindow) {
      throw new Error('Unauthorized window state request.');
    }

    return mainWindow.isMaximized();
  });

  ipcMain.on('reload-app', event => {
    if (!isLocalContentSender(event)) return;
    loadConfiguredContent();
  });

  ipcMain.on('close-settings', event => {
    if (!isShellSender(event) && !isLocalContentSender(event)) return;
    closeSettingsView();
  });

  ipcMain.handle('open-settings', event => {
    if (!isShellSender(event)) {
      throw new Error('Unauthorized settings request.');
    }

    openSettingsView();
    return Boolean(settingsView);
  });

  ipcMain.on('window-minimize', event => {
    if (!isShellSender(event) || !mainWindow) return;
    mainWindow.minimize();
  });

  ipcMain.on('window-close', event => {
    if (!isShellSender(event) || !mainWindow) return;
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
    show: false,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  hasCreatedMainWindow = true;

  mainWindow.once('ready-to-show', () => {
    if (process.env.DN_PRIMARY_SMOKE === '1' || mainWindow.isDestroyed()) return;
    if (pendingSecondInstanceFocus) {
      pendingSecondInstanceFocus = false;
      focusMainWindow();
    } else {
      mainWindow.show();
    }
  });

  mainWindow.on('resize', layoutViews);

  mainWindow.on('close', () => {
    closeSettingsView();
    stopServerHealthMonitoring();
  });

  mainWindow.on('maximize', () => {
    shellView?.webContents.send('window-state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    shellView?.webContents.send('window-state', { maximized: false });
  });
  mainWindow.on('closed', () => {
    for (const view of new Set([
      shellView,
      launchView,
      remoteView,
      settingsView,
      serverErrorView,
      recoveryRemoteView
    ])) {
      if (view) removeContentView(view);
    }

    mainWindow = null;
    shellView = null;
    activeContentView = null;
    launchView = null;
    remoteView = null;
    remoteServerIdentity = null;
    settingsView = null;
    serverErrorView = null;
    recoveryRemoteView = null;
    currentServerErrorState = null;
    isServerErrorState = false;
    isRecoveringServer = false;
    pendingInitialServerLoadGeneration = null;
    latestTrack = null;
    focusedPlayOpen = false;
    sendFocusedPlayState();
    void enqueueDiscordWork(clearDiscordActivity);
  });

  loadConfiguredContent();

  if (pendingSecondInstanceFocus) {
    pendingSecondInstanceFocus = false;
    focusMainWindow();
  }
}

// Register a per-user launcher for AppImage runs so desktop shells can resolve
// the runtime app ID to the friendly name and icon. Deb and AUR
// installs provide their own desktop entries.
if (false && hasSingleInstanceLock && process.platform === 'linux') {
  app.setDesktopName(desktopEntryName);

  // APPIMAGE is the outer image path.
  const executablePath = process.env.APPIMAGE
    ? path.resolve(process.env.APPIMAGE)
    : null;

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
        execArguments: ['--appimage-extract-and-run']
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

function registerPrimaryPreloads() {
  electronSession.defaultSession.registerPreloadScript({
    id: 'primary-remote', type: 'frame', filePath: path.join(__dirname, 'preload', 'primary-remote-preload.js'),
    includeGlobs: ['http://*', 'https://*']
  });
  electronSession.defaultSession.registerPreloadScript({
    id: 'primary-shell', type: 'frame', filePath: path.join(__dirname, 'preload', 'primary-shell-preload.js'),
    includeGlobs: ['http://*', 'https://*', ...[trustedLocalDocuments.launch,
      trustedLocalDocuments.settings, trustedLocalDocuments.serverError].map(url => `${url}*`)]
  });
}

if (hasSingleInstanceLock) {
  app.whenReady().then(() => {
    registerIpcHandlers();
    electronSession.defaultSession.registerPreloadScript({
      id: 'primary-local', type: 'frame', filePath: path.join(__dirname, 'preload', 'local-preload.js'),
      includeGlobs: [trustedLocalDocuments.launch, trustedLocalDocuments.settings,
        trustedLocalDocuments.serverError].map(url => `${url}*`)
    });
    registerPrimaryPreloads();
    registerDisplayMediaHandler();
    createWindow();
    void enqueueDiscordWork(initializeDiscord);
  });

  app.on('before-quit', event => {
    if (isQuitting) return;

    isQuitting = true;
    stopServerHealthMonitoring();
    event.preventDefault();

    enqueueDiscordWork(disableDiscord)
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

  // Remote content reports only computed hints and an allowlisted theme.
  ipcMain.on('remote-appearance-preferences', (event, preferences) => {
    if (!isRemoteMainFrameSender(event) ||
      !preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
      return;
    }

    const configuredUrl = serverConfig.getServerUrl();
    const configuredIdentity = getServerIdentity(configuredUrl);
    if (!configuredIdentity || configuredIdentity !== serverAppearanceServerIdentity) return;

    const theme = ['dark', 'light', 'midnight'].includes(preferences.theme)
      ? preferences.theme : serverAppearancePreferences.theme;
    const nextPreferences = {
      noDecorations: preferences.noDecorations === true,
      largerText: preferences.largerText === true,
      squareCorners: preferences.squareCorners === true,
      theme
    };
    if (Object.keys(nextPreferences).every(
      key => nextPreferences[key] === serverAppearancePreferences[key]
    )) {
      return;
    }

    const themeChanged = theme !== serverAppearancePreferences.theme;
    serverAppearancePreferences = nextPreferences;
    notifyServerAppearancePreferences();

    if (themeChanged) {
      try {
        serverConfig.setServerTheme(configuredIdentity, theme);
      } catch (error) {
        console.error('Unable to save desktop theme preference:', error);
      }
    }
  });

  // External-link requests originate in the remote preload, but are still
  // authorized against the currently active remote WebContentsView.
  ipcMain.on('open-external-url', (event, url) => {
    if (!isRemoteMainFrameSender(event)) return;
    openExternalUrl(url);
  });

  ipcMain.on('track-update', async (event, track) => {
    if (!isRemoteMainFrameSender(event)) return;
    if (!track || typeof track !== 'object') return;

    latestTrack = {
      title: typeof track.title === 'string' ? track.title : '',
      artist: typeof track.artist === 'string' ? track.artist : '',
      album: typeof track.album === 'string' ? track.album : '',
      artwork: typeof track.artwork === 'string' ? track.artwork : null,
      releaseGroupId: typeof track.releaseGroupId === 'string' ? track.releaseGroupId : null,
      paused: track.paused !== false
    };
    sendFocusedPlayState();

    void enqueueDiscordWork(async () => {
      if (!serverConfig.getDiscordRichPresenceEnabled()) return;
      await initializeDiscord();
      await updateDiscordActivity(latestTrack);
    });
  });
}
