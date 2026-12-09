// Cache the setup form and its validation/status regions for fast UI updates.
const form = document.getElementById('url-form');
const serverUrlInput = document.getElementById('server-url');
const validationMessage = document.getElementById('validation-message');
const statusMessage = document.getElementById('message');
const statusMessageText = document.getElementById('message-text');
const appVersion = document.getElementById('app-version');

// Read the packaged version through the trusted local preload bridge so the
// launch footer stays synchronized with package.json and release builds.
appVersion.addEventListener('click', event => {
  event.preventDefault();
  window.serverAPI.openReleaseNotes().catch(error => {
    console.error('Unable to open release notes:', error);
  });
});

window.addEventListener('DOMContentLoaded', async () => {
  try {
    const version = await window.serverAPI.getAppVersion();
    appVersion.textContent = `v${version}`;
    appVersion.setAttribute('aria-label', `View DroppedNeedle Desktop v${version} release notes`);
  } catch (error) {
    console.error('Unable to load application version:', error);
  }
});

// Validation and status helpers keep browser errors and verification feedback
// visually separate while sharing the same input state.
function markInvalidInput() {
  serverUrlInput.classList.add('is-invalid');
  serverUrlInput.setAttribute('aria-invalid', 'true');
}

function showValidationMessage(text) {
  validationMessage.textContent = text;
  validationMessage.classList.add('is-visible');
  markInvalidInput();
}

function clearValidationMessage() {
  validationMessage.textContent = '';
  validationMessage.classList.remove('is-visible');
  serverUrlInput.classList.remove('is-invalid');
  serverUrlInput.removeAttribute('aria-invalid');
}

function showStatusMessage(text, type = 'error') {
  statusMessageText.textContent = text;
  statusMessage.classList.toggle('is-checking', type === 'checking');
  statusMessage.classList.add('is-visible');
}

function clearStatusMessage() {
  statusMessageText.textContent = '';
  statusMessage.classList.remove('is-visible', 'is-checking');
}

// New input clears stale feedback before the next submission attempt.
serverUrlInput.addEventListener('input', () => {
  clearValidationMessage();
  clearStatusMessage();
});

// Verify and persist the first server URL before loading the main application.
form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const url = serverUrlInput.value.trim();

  if (!url) {
    clearStatusMessage();
    showValidationMessage('Please fill out this field.');
    serverUrlInput.focus();
    return;
  }

  if (!serverUrlInput.validity.valid) {
    clearValidationMessage();
    showStatusMessage('Please enter a valid URL.');
    markInvalidInput();
    serverUrlInput.focus();
    return;
  }

  clearValidationMessage();
  showStatusMessage('Checking DroppedNeedle site...', 'checking');

  try {
    const verification = await window.serverAPI.verifyServerUrl(url);

    if (!verification.valid) {
      showStatusMessage(verification.message);
      markInvalidInput();
      serverUrlInput.focus();
      return;
    }

    await window.serverAPI.setServerUrl(verification.url);
    showStatusMessage('URL verified. Loading DroppedNeedle...', 'checking');
    window.serverAPI.reloadApp();
  } catch (error) {
    console.error('Unable to save server URL:', error);
    showStatusMessage('Unable to save the URL. Please try again.');
    markInvalidInput();
  }
});

// Restore a previously saved URL when setup is reopened.
window.addEventListener('DOMContentLoaded', async () => {
  const url = await window.serverAPI.getServerUrl();

  if (url) {
    serverUrlInput.value = url;
  }
});
