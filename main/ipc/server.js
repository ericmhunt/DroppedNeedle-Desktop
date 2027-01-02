// Server URL setup, sign-in, password recovery, and the server state the launcher,
// Settings, and shell read. A URL must be verified by the same sender before it
// can be saved, signed into, or recovered.
const { createServerUrlVerifications } = require('../../lib/serverUrlVerifications');

function registerServerIpcHandlers({
  ipcMain,
  clipboard,
  senders,
  serverConfig,
  verifyDroppedNeedleUrl,
  getServerAuthProviders,
  authenticateServer,
  openServerLoginPage,
  resetServerPassword,
  selectAppearanceServer,
  getServerState,
  sendServerState,
  resetPendingInitialServerLoad
}) {
  const { isShellSender, isLaunchSender, isSettingsSender, isLocalContentSender } = senders;
  const serverUrlVerifications = createServerUrlVerifications();

  ipcMain.handle('get-server-state', event => {
    if (!isShellSender(event)) {
      throw new Error('Unauthorized server-state request.');
    }

    return getServerState();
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

  ipcMain.handle('verify-server-url', async (event, url) => {
    if (!isLaunchSender(event) && !isSettingsSender(event)) {
      throw new Error('Unauthorized server verification request.');
    }
    if (isLaunchSender(event)) resetPendingInitialServerLoad();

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
}

module.exports = { registerServerIpcHandlers };
