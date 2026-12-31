const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const configPath = path.join(app.getPath('userData'), 'server-config.json');

// Configuration is intentionally kept outside the application bundle so an
// AppImage update does not overwrite the user's server and Discord settings.
function readConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {};
    }

    return data;
  } catch {
    return {};
  }
}

// Write a temporary file and rename it into place so an interrupted write does
// not leave a partially written JSON configuration behind.
function writeConfig(data) {
  const temporaryPath = `${configPath}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(data), {
    encoding: 'utf-8',
    mode: 0o600
  });
  fs.chmodSync(temporaryPath, 0o600);
  fs.renameSync(temporaryPath, configPath);
}

function getServerUrl() {
  const url = readConfig().url;
  return typeof url === 'string' && url ? url : null;
}

function getDraftServerUrl() {
  const url = readConfig().draftServerUrl;
  return typeof url === 'string' && url ? url : null;
}

function setServerUrl(url) {
  const data = {
    ...readConfig(),
    url
  };
  delete data.draftServerUrl;
  writeConfig(data);
}

function setDraftServerUrl(url) {
  writeConfig({
    ...readConfig(),
    draftServerUrl: url
  });
}

// Removing the URL preserves unrelated preferences, such as the Discord toggle.
function clearServerUrl() {
  const data = readConfig();
  delete data.url;
  delete data.draftServerUrl;
  delete data.serverTheme;

  if (Object.keys(data).length === 0) {
    if (fs.existsSync(configPath)) fs.unlinkSync(configPath);
    return;
  }

  writeConfig(data);
}

// Existing installations default to enabled for backwards compatibility;
// only an explicit false value disables Rich Presence.
function getDiscordRichPresenceEnabled() {
  return readConfig().discordRichPresence !== false;
}

function setDiscordRichPresenceEnabled(enabled) {
  writeConfig({
    ...readConfig(),
    discordRichPresence: Boolean(enabled)
  });
}

const focusedPlayViews = ['album-art', 'visualizer'];

// The static player bar is on by default; only an explicit false turns it off.
function getStaticPlayerBarEnabled() {
  return readConfig().staticPlayerBar !== false;
}

function setStaticPlayerBarEnabled(enabled) {
  writeConfig({
    ...readConfig(),
    staticPlayerBar: Boolean(enabled)
  });
}

// Album art is the default first view; only an explicit visualizer choice opens Focused Play on the meter.
function getFocusedPlayView() {
  const saved = readConfig().focusedPlayView;
  return focusedPlayViews.includes(saved) ? saved : 'album-art';
}

function setFocusedPlayView(view) {
  if (!focusedPlayViews.includes(view)) return;
  writeConfig({
    ...readConfig(),
    focusedPlayView: view
  });
}

function getServerTheme(serverIdentity) {
  const saved = readConfig().serverTheme;
  return serverIdentity && saved?.server === serverIdentity &&
    ['dark', 'light', 'midnight'].includes(saved.theme) ? saved.theme : 'dark';
}

function setServerTheme(serverIdentity, theme) {
  if (!serverIdentity || !['dark', 'light', 'midnight'].includes(theme)) return;
  writeConfig({
    ...readConfig(),
    serverTheme: { server: serverIdentity, theme }
  });
}

module.exports = {
  getServerUrl,
  getDraftServerUrl,
  setServerUrl,
  setDraftServerUrl,
  clearServerUrl,
  getDiscordRichPresenceEnabled,
  setDiscordRichPresenceEnabled,
  getStaticPlayerBarEnabled,
  setStaticPlayerBarEnabled,
  getFocusedPlayView,
  setFocusedPlayView,
  getServerTheme,
  setServerTheme
};
