import { Marked } from '../node_modules/marked/lib/marked.esm.js';
import DOMPurify from '../node_modules/dompurify/dist/purify.es.mjs';

// Cache settings controls so state changes can update the dialog directly.
const form = document.getElementById('settings-form');
const serverUrlInput = document.getElementById('server-url');
const validationMessage = document.getElementById('validation-message');
const statusMessage = document.getElementById('status-message');
const saveButton = document.getElementById('save-button');
const closeSettingsButton = document.getElementById('close-settings-button');
const cancelButton = document.getElementById('cancel-button');
const discordPresenceToggle = document.getElementById('discord-presence-toggle');
const removeButton = document.getElementById('remove-button');
const appVersion = document.getElementById('app-version');
const versionStatus = document.getElementById('version-status');
const versionStatusSymbol = document.getElementById('version-status-symbol');
const versionStatusMessage = document.getElementById('version-status-message');
const aboutVersion = document.getElementById('about-version');
const checkUpdatesButton = document.getElementById('check-updates-button');
const projectRepositoryButton = document.getElementById('project-repository-button');
const repositoryMessage = document.getElementById('repository-message');
const aboutUpdateStatus = document.getElementById('about-update-status');
const aboutUpdateMessage = document.getElementById('about-update-message');
const aboutUpdateSymbol = document.getElementById('about-update-symbol');
const discordStatusMessage = document.getElementById('discord-status-message');
const discordConnectionState = document.getElementById('discord-connection-state');
const discordConnectionDetail = document.getElementById('discord-connection-detail');
const staticPlayerToggle = document.getElementById('static-player-toggle');
const staticPlayerStatusMessage = document.getElementById('static-player-status-message');
const focusedPlayViewInputs = document.querySelectorAll('input[name="focused-play-view"]');
const focusedPlayStatusMessage = document.getElementById('focused-play-status-message');
const releaseNotesCard = document.getElementById('release-notes-card');
const releaseNotesMeta = document.getElementById('release-notes-meta');
const releaseNotesMessage = document.getElementById('release-notes-message');
const releaseNotesContent = document.getElementById('release-notes-content');
const releaseNotesRetryButton = document.getElementById('release-notes-retry-button');
const appUpdateProgress = document.getElementById('app-update-progress');
const appUpdateDownloadButton = document.getElementById('app-update-download-button');
const appUpdateInstallButton = document.getElementById('app-update-install-button');
const appUpdateError = document.getElementById('app-update-error');
const settingsTabs = [...document.querySelectorAll('[role="tab"]')];
const settingsPanels = [...document.querySelectorAll('[role="tabpanel"]')];
const settingsDialog = document.querySelector('[role="dialog"]');
let hasRequestedReleaseNotes = false;
let isLoadingReleaseNotes = false;

function applyServerAppearancePreferences(preferences) {
  const root = document.documentElement;
  root.dataset.theme = ['dark', 'light', 'midnight'].includes(preferences?.theme)
    ? preferences.theme : 'dark';
  root.classList.toggle('server-appearance-no-decorations', preferences?.noDecorations === true);
  root.classList.toggle('server-appearance-larger-text', preferences?.largerText === true);
  root.classList.toggle('server-appearance-square-corners', preferences?.squareCorners === true);
}

let hasLiveAppearance = false;
window.serverAPI.onServerAppearancePreferences(preferences => {
  hasLiveAppearance = true;
  applyServerAppearancePreferences(preferences);
});
window.serverAPI.getServerAppearancePreferences()
  .then(preferences => {
    if (!hasLiveAppearance) applyServerAppearancePreferences(preferences);
  })
  .catch(error => console.error('Unable to load settings appearance preferences:', error));

function renderDiscordConnectionStatus(state) {
  const statuses = {
    connected: ['Connected', 'Connected to Discord over the local IPC channel. Listening activity is shared while playing.'],
    connecting: ['Connecting...', 'Opening the local Discord IPC channel.'],
    disconnected: ['Not connected', 'Open Discord in this desktop session. Turn Rich Presence off and on to retry if needed.'],
    disabled: ['Disabled', 'Rich Presence is off. No Discord IPC connection is maintained.'],
    unavailable: ['Unavailable', 'Unable to read the Discord IPC status. Close and reopen Settings to try again.']
  };
  const status = Object.hasOwn(statuses, state) ? state : 'unavailable';
  discordConnectionState.className = `connection-badge ${status}`;
  discordConnectionState.textContent = statuses[status][0];
  discordConnectionDetail.textContent = statuses[status][1];
}

let hasLiveDiscordStatus = false;
window.serverAPI.onDiscordRpcStatus(state => {
  hasLiveDiscordStatus = true;
  renderDiscordConnectionStatus(state);
});
window.serverAPI.getDiscordRpcStatus()
  .then(state => {
    if (!hasLiveDiscordStatus) renderDiscordConnectionStatus(state);
  })
  .catch(error => {
    if (!hasLiveDiscordStatus) renderDiscordConnectionStatus('unavailable');
    console.error('Unable to load Discord IPC status:', error);
  });

const releaseMarkdown = new Marked({
  gfm: true,
  renderer: {
    html() {
      return '';
    },
    heading({ tokens, depth }) {
      // Keep fetched headings below the local About and release-card headings.
      const level = Math.min(depth + 3, 6);
      return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>`;
    },
    image({ text }) {
      // Preserve badge labels without loading remote images from the local UI.
      return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
  }
});

function selectSection(tab) {
  cancelDeleteHold();
  for (const item of settingsTabs) {
    const selected = item === tab;
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
  }
  for (const panel of settingsPanels) {
    panel.hidden = panel.id !== tab.getAttribute('aria-controls');
  }
  document.querySelector('.settings-content').scrollTop = 0;
  if (tab.id === 'about-tab' && !hasRequestedReleaseNotes) loadCurrentReleaseNotes();
}

for (const tab of settingsTabs) {
  tab.addEventListener('click', () => selectSection(tab));
  tab.addEventListener('keydown', event => {
    let index = settingsTabs.indexOf(tab);
    if (event.key === 'ArrowDown') index = (index + 1) % settingsTabs.length;
    else if (event.key === 'ArrowUp') index = (index - 1 + settingsTabs.length) % settingsTabs.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = settingsTabs.length - 1;
    else return;

    event.preventDefault();
    selectSection(settingsTabs[index]);
    settingsTabs[index].focus();
  });
}

// Read the packaged version through the trusted local preload bridge so the
// settings footer stays synchronized with package.json and release builds.
function openReleaseNotes(event) {
  event.preventDefault();
  window.serverAPI.openReleaseNotes().catch(error => {
    console.error('Unable to open release notes:', error);
  });
}

appVersion.addEventListener('click', openReleaseNotes);
document.getElementById('release-notes-github-button').addEventListener('click', openReleaseNotes);
releaseNotesRetryButton.addEventListener('click', loadCurrentReleaseNotes);

async function loadCurrentReleaseNotes() {
  if (isLoadingReleaseNotes) return;
  hasRequestedReleaseNotes = true;
  isLoadingReleaseNotes = true;
  releaseNotesCard.setAttribute('aria-busy', 'true');
  releaseNotesMessage.textContent = 'Loading release notes...';
  releaseNotesMessage.classList.remove('error');
  releaseNotesMessage.hidden = false;
  releaseNotesRetryButton.hidden = true;
  releaseNotesContent.hidden = true;
  releaseNotesMeta.hidden = true;
  try {
    const notes = await window.serverAPI.getCurrentReleaseNotes();
    if (!notes?.body.trim()) {
      releaseNotesMessage.textContent = 'No release notes are available for this version yet.';
      releaseNotesRetryButton.hidden = false;
      return;
    }

    // Fetched Markdown is display-only: no links, media, forms, or arbitrary attributes.
    const content = DOMPurify.sanitize(releaseMarkdown.parse(notes.body), {
      ALLOWED_TAGS: ['h4', 'h5', 'h6', 'p', 'br', 'strong', 'em', 'del', 's', 'ul', 'ol', 'li',
        'blockquote', 'pre', 'code', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
      ALLOWED_ATTR: ['start'],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      RETURN_DOM_FRAGMENT: true
    });
    releaseNotesContent.replaceChildren(content);
    releaseNotesMeta.textContent = `v${notes.version}`;
    if (notes.publishedAt) {
      const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: 'UTC' })
        .format(new Date(notes.publishedAt));
      releaseNotesMeta.textContent += ` - Published ${date}`;
    }
    releaseNotesMeta.hidden = false;
    releaseNotesMessage.hidden = true;
    releaseNotesContent.hidden = false;
  } catch (error) {
    releaseNotesMessage.textContent = 'Unable to load release notes from GitHub. Check your connection and try again.';
    releaseNotesMessage.classList.add('error');
    releaseNotesRetryButton.hidden = false;
    console.error('Unable to load release notes:', error);
  } finally {
    releaseNotesCard.setAttribute('aria-busy', 'false');
    isLoadingReleaseNotes = false;
  }
}

projectRepositoryButton.addEventListener('click', async () => {
  repositoryMessage.hidden = true;
  try {
    await window.serverAPI.openProjectRepository();
  } catch (error) {
    showStatusMessage('Unable to open the project on GitHub. Please try again.', 'error', repositoryMessage);
    console.error('Unable to open project repository:', error);
  }
});

window.addEventListener('DOMContentLoaded', async () => {
  try {
    const version = await window.serverAPI.getAppVersion();
    const packageKind = await window.serverAPI.getAppPackageKind().catch(error => {
      console.error('Unable to load application package type:', error);
      return null;
    });
    const label = packageKind ? `v${version}-${packageKind}` : `v${version}`;
    appVersion.textContent = label;
    aboutVersion.textContent = label;
    appVersion.setAttribute('aria-label', `View DroppedNeedle Desktop ${label} release notes`);
  } catch (error) {
    aboutVersion.textContent = 'Version unavailable';
    console.error('Unable to load application version:', error);
  }

  await loadAppUpdateState();
  checkForUpdates();
});

function setVersionStatus(state, message) {
  versionStatus.className = `version-status ${state}`;
  versionStatus.title = message;
  versionStatusMessage.textContent = message;
  aboutUpdateStatus.className = `about-update-status ${state}`;
  aboutUpdateMessage.textContent = message;
  const symbol = state === 'error' ? 'M12 7v6m0 4h.01'
    : state === 'up-to-date' ? 'm8 12 3 3 5-6'
      : 'm8 12 4-4 4 4m-4 4V8';
  aboutUpdateSymbol.setAttribute('d', symbol);
  versionStatusSymbol.setAttribute('d', symbol);
}

let isCheckingVersion = false;

// AppImage builds check the feed their updater installs from, so the status and the update actions agree.
// Other formats compare against the latest GitHub release.
async function checkForUpdates() {
  if (isCheckingVersion) return;
  isCheckingVersion = true;
  checkUpdatesButton.disabled = true;
  try {
    if (isAppUpdateSupported) {
      renderAppUpdateState(await window.serverAPI.checkAppUpdate());
    } else {
      setVersionStatus('checking', 'Checking for updates...');
      const result = await window.serverAPI.checkLatestVersion();
      if (result.updateAvailable) {
        setVersionStatus('update-available', `DroppedNeedle Desktop ${result.latestVersion} is available`);
      } else {
        setVersionStatus('up-to-date', "You're on the latest version.");
      }
    }
  } catch (error) {
    setVersionStatus('error', 'Unable to check for updates');
    console.error('Unable to check for updates:', error);
  } finally {
    isCheckingVersion = false;
    checkUpdatesButton.disabled = false;
  }
}

checkUpdatesButton.addEventListener('click', checkForUpdates);

let isAppUpdateSupported = false;
let lastAppUpdateStatus = null;

function renderAppUpdateState(state) {
  isAppUpdateSupported = state?.supported === true;
  lastAppUpdateStatus = isAppUpdateSupported ? state.status : null;
  appUpdateError.hidden = true;
  appUpdateError.textContent = '';
  appUpdateDownloadButton.hidden = lastAppUpdateStatus !== 'available';
  appUpdateInstallButton.hidden = lastAppUpdateStatus !== 'downloaded';
  appUpdateInstallButton.disabled = lastAppUpdateStatus === 'installing';
  appUpdateProgress.hidden = lastAppUpdateStatus !== 'downloading';
  if (!isAppUpdateSupported) return;

  if (typeof state.percent === 'number') appUpdateProgress.value = state.percent;
  else appUpdateProgress.removeAttribute('value');

  const version = state.version ? `DroppedNeedle Desktop ${state.version}` : 'DroppedNeedle Desktop';
  const percent = typeof state.percent === 'number' ? ` (${state.percent}%)` : '';
  const statuses = {
    checking: ['checking', 'Checking for updates...'],
    'up-to-date': ['up-to-date', "You're on the latest version."],
    available: ['update-available', `${version} is available`],
    downloading: ['update-available', `Downloading ${version}${percent}...`],
    downloaded: ['update-available', `${version} is ready to install`],
    installing: ['update-available', `Installing ${version}...`],
    error: ['error', state.error || 'Unable to check for updates']
  };
  if (!statuses[state.status]) return;

  const [className, message] = statuses[state.status];
  setVersionStatus(className, message);
  if (state.status !== 'error' && state.error) showStatusMessage(state.error, 'error', appUpdateError);
}

async function loadAppUpdateState() {
  window.serverAPI.onAppUpdateState(renderAppUpdateState);
  try {
    renderAppUpdateState(await window.serverAPI.getAppUpdateState());
  } catch (error) {
    console.error('Unable to load application update state:', error);
  }
}

async function runAppUpdateAction(action, failureMessage) {
  appUpdateDownloadButton.disabled = true;
  appUpdateInstallButton.disabled = true;
  try {
    renderAppUpdateState(await action());
  } catch (error) {
    showStatusMessage(failureMessage, 'error', appUpdateError);
    console.error(failureMessage, error);
  } finally {
    appUpdateDownloadButton.disabled = false;
    appUpdateInstallButton.disabled = lastAppUpdateStatus === 'installing';
  }
}

appUpdateDownloadButton.addEventListener('click', () =>
  runAppUpdateAction(() => window.serverAPI.downloadAppUpdate(), 'Unable to download the update. Please try again.'));
appUpdateInstallButton.addEventListener('click', () =>
  runAppUpdateAction(() => window.serverAPI.installAppUpdate(), 'Unable to install the update. The current version is unchanged.'));

// Deletion is intentionally a hold action to prevent accidental removal.
const DELETE_HOLD_DURATION = 2000;
let originalServerUrl = '';
let deleteHoldTimer = null;
let isDeleting = false;
let isVerifying = false;

// Feedback helpers control the inline validation and verification status areas.
function showValidationMessage(message) {
  validationMessage.textContent = message;
  validationMessage.classList.add('is-visible');
  serverUrlInput.classList.add('is-invalid');
  serverUrlInput.setAttribute('aria-invalid', 'true');
}

function clearValidationMessage() {
  validationMessage.textContent = '';
  validationMessage.classList.remove('is-visible');
  serverUrlInput.classList.remove('is-invalid');
  serverUrlInput.removeAttribute('aria-invalid');
}

function showStatusMessage(message, type = 'error', target = statusMessage) {
  target.textContent = message;
  target.className = `status-message is-visible ${type}`;
  target.hidden = false;
}

function clearStatusMessage() {
  statusMessage.textContent = '';
  statusMessage.className = 'status-message';
  statusMessage.hidden = true;
}

// Normalize equivalent URL spellings before deciding whether a change is needed.
function canonicalizeServerUrl(value) {
  const trimmedValue = value.trim();

  try {
    return new URL(trimmedValue).toString();
  } catch {
    return trimmedValue;
  }
}

function hasServerUrlChanged() {
  return canonicalizeServerUrl(serverUrlInput.value) !== canonicalizeServerUrl(originalServerUrl);
}

function updateSaveButton() {
  saveButton.disabled = isVerifying || !hasServerUrlChanged();
}

// The hold-to-delete state machine starts, cancels, or completes below.
function cancelDeleteHold() {
  if (isDeleting) return;

  if (deleteHoldTimer) {
    clearTimeout(deleteHoldTimer);
    deleteHoldTimer = null;
  }

  removeButton.classList.remove('is-holding');
}

async function deleteSavedServer() {
  deleteHoldTimer = null;
  isDeleting = true;
  removeButton.classList.remove('is-holding');
  removeButton.classList.add('is-delete-complete');
  removeButton.disabled = true;

  try {
    await window.serverAPI.clearServerUrl();
    window.serverAPI.reloadApp();
  } catch (error) {
    console.error('Unable to remove the saved server:', error);
    isDeleting = false;
    removeButton.disabled = false;
    removeButton.classList.remove('is-delete-complete');
    showStatusMessage('Unable to remove the saved server. Please try again.');
  }
}

function beginDeleteHold() {
  if (deleteHoldTimer || isDeleting || isVerifying) return;

  removeButton.classList.add('is-holding');
  deleteHoldTimer = setTimeout(deleteSavedServer, DELETE_HOLD_DURATION);
}

// Any URL edit clears old feedback and recalculates whether saving is allowed.
serverUrlInput.addEventListener('input', () => {
  clearValidationMessage();
  clearStatusMessage();
  updateSaveButton();
});

// Both the close button and cancel action use the same main-process command.
function closeSettings() {
  cancelDeleteHold();
  window.serverAPI.closeSettings();
}

closeSettingsButton.addEventListener('click', closeSettings);

cancelButton.addEventListener('click', closeSettings);

// Persist the Discord preference immediately and roll it back if IPC fails.
discordPresenceToggle.addEventListener('change', async () => {
  const enabled = discordPresenceToggle.checked;
  discordPresenceToggle.disabled = true;
  discordStatusMessage.hidden = true;

  try {
    await window.serverAPI.setDiscordRichPresenceEnabled(enabled);
    showStatusMessage('Preference saved.', 'success', discordStatusMessage);
  } catch (error) {
    console.error('Unable to update Discord Rich Presence:', error);
    discordPresenceToggle.checked = !enabled;
    showStatusMessage('Unable to update Discord Rich Presence. Please try again.', 'error', discordStatusMessage);
  } finally {
    discordPresenceToggle.disabled = false;
  }
});

// Persist the static player preference immediately and roll it back if IPC fails.
staticPlayerToggle.addEventListener('change', async () => {
  const enabled = staticPlayerToggle.checked;
  staticPlayerToggle.disabled = true;
  staticPlayerStatusMessage.hidden = true;

  try {
    await window.serverAPI.setStaticPlayerBarEnabled(enabled);
    showStatusMessage('Preference saved.', 'success', staticPlayerStatusMessage);
  } catch (error) {
    console.error('Unable to update the static player bar:', error);
    staticPlayerToggle.checked = !enabled;
    showStatusMessage('Unable to update the Enhanced Media Player. Please try again.', 'error', staticPlayerStatusMessage);
  } finally {
    staticPlayerToggle.disabled = false;
  }
});

// The Focused Play view saves immediately. Radios stay enabled while saving so keyboard focus is kept, and only the newest request rolls back.
let savedFocusedPlayView = 'album-art';
let focusedPlayViewRequest = 0;

function showFocusedPlayView(view) {
  focusedPlayViewInputs.forEach(input => { input.checked = input.value === view; });
}

focusedPlayViewInputs.forEach(input => {
  input.addEventListener('change', async () => {
    if (!input.checked) return;
    const request = ++focusedPlayViewRequest;
    focusedPlayStatusMessage.hidden = true;

    try {
      savedFocusedPlayView = await window.serverAPI.setFocusedPlayView(input.value);
      showStatusMessage('Preference saved.', 'success', focusedPlayStatusMessage);
    } catch (error) {
      console.error('Unable to update the Focused Play view:', error);
      showStatusMessage('Unable to update Focused Play. Please try again.', 'error', focusedPlayStatusMessage);
    } finally {
      if (request === focusedPlayViewRequest) showFocusedPlayView(savedFocusedPlayView);
    }
  });
});

// Pointer and keyboard handlers provide the same accessible two-second hold.
removeButton.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;

  event.preventDefault();
  removeButton.focus();
  removeButton.setPointerCapture?.(event.pointerId);
  beginDeleteHold();
});

removeButton.addEventListener('pointerup', event => {
  removeButton.releasePointerCapture?.(event.pointerId);
  cancelDeleteHold();
});

removeButton.addEventListener('pointercancel', cancelDeleteHold);
removeButton.addEventListener('lostpointercapture', cancelDeleteHold);
removeButton.addEventListener('blur', cancelDeleteHold);
window.addEventListener('blur', cancelDeleteHold);

removeButton.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;

  event.preventDefault();
  beginDeleteHold();
});

removeButton.addEventListener('keyup', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;

  event.preventDefault();
  cancelDeleteHold();
});

// Verify a genuinely changed URL before replacing the configured server.
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (isVerifying || isDeleting) return;
  clearValidationMessage();
  clearStatusMessage();

  const url = serverUrlInput.value.trim();

  if (!hasServerUrlChanged()) {
    showStatusMessage('Enter a different server URL to make a change.');
    return;
  }

  if (!url) {
    showValidationMessage('Please fill out this field.');
    serverUrlInput.focus();
    return;
  }

  if (!serverUrlInput.validity.valid) {
    showValidationMessage('Please enter a valid URL.');
    serverUrlInput.focus();
    return;
  }

  cancelDeleteHold();
  isVerifying = true;
  serverUrlInput.disabled = true;
  removeButton.disabled = true;
  form.setAttribute('aria-busy', 'true');
  updateSaveButton();
  showStatusMessage('Checking DroppedNeedle site...', 'checking');
  let serverChanged = false;

  try {
    const verification = await window.serverAPI.verifyServerUrl(url);

    if (!verification.valid) {
      showStatusMessage(verification.message);
      return;
    }

    await window.serverAPI.setServerUrl(verification.url);
    serverChanged = true;
    window.serverAPI.reloadApp();
  } catch (error) {
    console.error('Unable to change server URL:', error);
    showStatusMessage('Unable to save the URL. Please try again.');
  } finally {
    isVerifying = false;
    serverUrlInput.disabled = false;
    removeButton.disabled = isDeleting;
    form.removeAttribute('aria-busy');
    updateSaveButton();
    if (!serverChanged && !document.getElementById('server-panel').hidden) {
      serverUrlInput.focus();
    }
  }
});

// Escape cancels an active delete hold and closes the dialog.
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closeSettings();
    return;
  }
  if (event.key !== 'Tab') return;

  const controls = [...document.querySelectorAll('button, input, a[href], [tabindex="0"]')]
    .filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
  const first = controls[0];
  const last = controls[controls.length - 1];
  const atDialog = document.activeElement === settingsDialog;
  if (event.shiftKey && (document.activeElement === first || atDialog)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || atDialog)) {
    event.preventDefault();
    first.focus();
  }
});

// Load the current URL and Discord preference when the dialog is created.
window.addEventListener('DOMContentLoaded', async () => {
  settingsDialog.focus();
  try {
    const currentUrl = await window.serverAPI.getServerUrl();
    originalServerUrl = currentUrl || '';
    serverUrlInput.value = originalServerUrl;
    updateSaveButton();
  } catch (error) {
    console.error('Unable to load current server URL:', error);
  }

  try {
    discordPresenceToggle.checked = await window.serverAPI.getDiscordRichPresenceEnabled();
    discordPresenceToggle.disabled = false;
  } catch (error) {
    showStatusMessage('Unable to load Discord Rich Presence. Close and reopen settings to try again.', 'error', discordStatusMessage);
    console.error('Unable to load Discord Rich Presence preference:', error);
  }

  try {
    staticPlayerToggle.checked = await window.serverAPI.getStaticPlayerBarEnabled();
    staticPlayerToggle.disabled = false;
  } catch (error) {
    showStatusMessage('Unable to load the Enhanced Media Player setting. Close and reopen settings to try again.', 'error', staticPlayerStatusMessage);
    console.error('Unable to load the static player bar preference:', error);
  }

  try {
    savedFocusedPlayView = await window.serverAPI.getFocusedPlayView();
    showFocusedPlayView(savedFocusedPlayView);
    focusedPlayViewInputs.forEach(input => { input.disabled = false; });
  } catch (error) {
    showStatusMessage('Unable to load Focused Play. Close and reopen settings to try again.', 'error', focusedPlayStatusMessage);
    console.error('Unable to load the Focused Play view preference:', error);
  }
});
