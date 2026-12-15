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

// Read the packaged version through the trusted local preload bridge so the
// settings footer stays synchronized with package.json and release builds.
appVersion.addEventListener('click', event => {
  event.preventDefault();
  window.serverAPI.openReleaseNotes().catch(error => {
    console.error('Unable to open release notes:', error);
  });
});

window.addEventListener('DOMContentLoaded', async () => {
  try {
    const version = await window.serverAPI.getAppVersion();
    const packageKind = await window.serverAPI.getAppPackageKind().catch(error => {
      console.error('Unable to load application package type:', error);
      return null;
    });
    const label = packageKind ? `v${version} (${packageKind})` : `v${version}`;
    appVersion.textContent = label;
    appVersion.setAttribute('aria-label', `View DroppedNeedle Desktop ${label} release notes`);
  } catch (error) {
    console.error('Unable to load application version:', error);
  }

  versionStatus.textContent = 'Checking for updates...';
  try {
    const result = await window.serverAPI.checkLatestVersion();
    versionStatus.classList.add(result.updateAvailable ? 'update-available' : 'up-to-date');
    versionStatus.textContent = result.updateAvailable
      ? `Version ${result.latestVersion} is available`
      : 'Latest Version';
  } catch (error) {
    versionStatus.textContent = 'Unable to check for updates';
    console.error('Unable to check latest version:', error);
  }
});

// Deletion is intentionally a hold action to prevent accidental removal.
const DELETE_HOLD_DURATION = 2000;
let originalServerUrl = '';
let deleteHoldTimer = null;
let isDeleting = false;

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

function showStatusMessage(message, type = 'error') {
  statusMessage.textContent = message;
  statusMessage.className = `status-message is-visible ${type}`;
  statusMessage.hidden = false;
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
  saveButton.disabled = !hasServerUrlChanged();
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
  if (deleteHoldTimer || isDeleting) return;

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
  window.serverAPI.closeSettings();
}

closeSettingsButton.addEventListener('click', closeSettings);

cancelButton.addEventListener('click', closeSettings);

// Persist the Discord preference immediately and roll it back if IPC fails.
discordPresenceToggle.addEventListener('change', async () => {
  const enabled = discordPresenceToggle.checked;
  discordPresenceToggle.disabled = true;

  try {
    await window.serverAPI.setDiscordRichPresenceEnabled(enabled);
  } catch (error) {
    console.error('Unable to update Discord Rich Presence:', error);
    discordPresenceToggle.checked = !enabled;
    showStatusMessage('Unable to update Discord Rich Presence. Please try again.');
  } finally {
    discordPresenceToggle.disabled = false;
  }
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

  showStatusMessage('Checking DroppedNeedle site...', 'checking');

  try {
    const verification = await window.serverAPI.verifyServerUrl(url);

    if (!verification.valid) {
      showStatusMessage(verification.message);
      serverUrlInput.focus();
      return;
    }

    await window.serverAPI.setServerUrl(verification.url);
    window.serverAPI.reloadApp();
  } catch (error) {
    console.error('Unable to change server URL:', error);
    showStatusMessage('Unable to save the URL. Please try again.');
  }
});

// Escape cancels an active delete hold and closes the dialog.
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;

  cancelDeleteHold();
  closeSettings();
});

// Load the current URL and Discord preference when the dialog is created.
window.addEventListener('DOMContentLoaded', async () => {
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
  } catch (error) {
    console.error('Unable to load Discord Rich Presence preference:', error);
  }
});
