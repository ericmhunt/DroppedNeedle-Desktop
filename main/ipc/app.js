// Application metadata, GitHub release checks and notes, AppImage updates, and the
// links that open in the system browser. Remote content may open only allowlisted
// external URLs through open-external-url; it never receives the shell API.
const { detectPackageKind } = require('../../lib/packageKind');

function registerAppIpcHandlers({
  ipcMain,
  app,
  shell,
  axios,
  senders,
  getAppImageUpdateService,
  openExternalUrl
}) {
  const { isSettingsSender, isLaunchSender, isLocalContentSender, isRemoteMainFrameSender } = senders;

  // External-link requests originate in the remote preload, but are still
  // authorized against the currently active remote WebContentsView.
  ipcMain.on('open-external-url', (event, url) => {
    if (!isRemoteMainFrameSender(event)) return;
    openExternalUrl(url);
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

  ipcMain.handle('open-project-repository', async event => {
    if (!isSettingsSender(event)) {
      throw new Error('Unauthorized project repository request.');
    }

    await shell.openExternal('https://github.com/ericmhunt/DroppedNeedle-Desktop');
    return true;
  });
}

module.exports = { registerAppIpcHandlers };
