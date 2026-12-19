const errorCode = document.getElementById('error-code');
const errorLabel = document.getElementById('error-label');
const errorMessage = document.getElementById('error-message');
const resetButton = document.getElementById('reset-server-button');
const resetStatus = document.getElementById('reset-status');
const reconnectionDots = document.getElementById('reconnection-dots');
const RESET_HOLD_DURATION = 2000;

let resetHoldTimer = null;
let isResetting = false;

function applyServerAppearancePreferences(preferences) {
  document.documentElement.dataset.theme = ['dark', 'light', 'midnight'].includes(preferences?.theme)
    ? preferences.theme : 'dark';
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
  .catch(error => console.error('Unable to load recovery appearance preferences:', error));

function renderServerError(state) {
  const statusCode = Number.isInteger(Number(state?.statusCode)) && Number(state.statusCode) >= 400
    ? Number(state.statusCode)
    : 503;

  errorCode.textContent = String(statusCode);
  errorCode.setAttribute('aria-label', `HTTP ${statusCode}`);
  errorLabel.textContent = state?.label || 'SERVICE UNAVAILABLE';
  errorMessage.textContent = state?.message ||
    'DroppedNeedle is temporarily unavailable.';
}

function cancelResetHold() {
  if (isResetting) return;

  if (resetHoldTimer) {
    clearTimeout(resetHoldTimer);
    resetHoldTimer = null;
  }

  resetButton.classList.remove('is-holding');
}

async function resetSavedServer() {
  resetHoldTimer = null;
  isResetting = true;
  resetButton.classList.remove('is-holding');
  resetButton.classList.add('is-reset-complete');
  resetButton.disabled = true;
  resetStatus.textContent = 'Resetting the saved server…';

  try {
    await window.serverAPI.clearServerUrl();
    window.serverAPI.reloadApp();
  } catch (error) {
    console.error('Unable to reset the saved server:', error);
    isResetting = false;
    resetButton.disabled = false;
    resetButton.classList.remove('is-reset-complete');
    resetStatus.textContent = 'Unable to reset the server URL. Please try again.';
  }
}

function beginResetHold() {
  if (resetHoldTimer || isResetting) return;

  resetStatus.textContent = '';
  resetButton.classList.add('is-holding');
  resetHoldTimer = setTimeout(resetSavedServer, RESET_HOLD_DURATION);
}

resetButton.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;

  event.preventDefault();
  resetButton.focus();
  resetButton.setPointerCapture?.(event.pointerId);
  beginResetHold();
});

resetButton.addEventListener('pointerup', event => {
  resetButton.releasePointerCapture?.(event.pointerId);
  cancelResetHold();
});

resetButton.addEventListener('pointercancel', cancelResetHold);
resetButton.addEventListener('lostpointercapture', cancelResetHold);

resetButton.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;

  event.preventDefault();
  beginResetHold();
});

resetButton.addEventListener('keyup', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;

  event.preventDefault();
  cancelResetHold();
});

const initialQuery = new URLSearchParams(window.location.search);
renderServerError({
  statusCode: Number(initialQuery.get('statusCode')),
  label: initialQuery.get('label'),
  message: initialQuery.get('message')
});

let reconnectionDotCount = 1;
setInterval(() => {
  reconnectionDotCount = (reconnectionDotCount % 3) + 1;
  reconnectionDots.textContent = '.'.repeat(reconnectionDotCount);
}, 400);

window.serverAPI.onServerErrorState(renderServerError);
window.serverAPI.onServerRecovered(() => {
  document.body.classList.add('is-recovering');
});
window.serverAPI.onServerRecoveryCancelled(() => {
  document.body.classList.remove('is-recovering');
});
