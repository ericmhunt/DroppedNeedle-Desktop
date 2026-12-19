// Cache the setup form and its validation/status regions for fast UI updates.
const form = document.getElementById('url-form');
const serverUrlInput = document.getElementById('server-url');
const validationMessage = document.getElementById('validation-message');
const statusMessage = document.getElementById('message');
const statusMessageText = document.getElementById('message-text');
const urlStep = document.getElementById('url-step');
const loginStep = document.getElementById('login-step');
const loginPanel = document.getElementById('login-panel');
const recoveryPanel = document.getElementById('recovery-panel');
const serverLabel = document.getElementById('server-label');
const loginGuidance = document.getElementById('login-guidance');
const loginForm = document.getElementById('login-form');
const usernameInput = document.getElementById('login-username');
const passwordInput = document.getElementById('login-password');
const loginSubmit = document.getElementById('login-submit');
const oidcLoginButton = document.getElementById('oidc-login');
const forgotPasswordButton = document.getElementById('forgot-password');
const httpWarning = document.getElementById('http-warning');
const httpAcknowledgement = document.getElementById('http-acknowledgement');
const recoveryForm = document.getElementById('recovery-form');
const recoveryUsernameInput = document.getElementById('recovery-username');
const recoveryCodeInput = document.getElementById('recovery-code');
const recoveryPasswordInput = document.getElementById('recovery-password');
const recoveryPasswordConfirmInput = document.getElementById('recovery-password-confirm');
const showRecoveryPassword = document.getElementById('show-recovery-password');
const passwordRequirement = document.getElementById('password-requirement');
const recoveryUnavailableMessage = document.getElementById('recovery-unavailable');
const recoveryHttpWarning = document.getElementById('recovery-http-warning');
const recoveryHttpAcknowledgement = document.getElementById('recovery-http-acknowledgement');
const recoverySubmit = document.getElementById('recovery-submit');
const backToLoginButton = document.getElementById('back-to-login');
const changeServerButton = document.getElementById('change-server');
const appVersion = document.getElementById('app-version');
const versionStatus = document.getElementById('version-status');
const versionStatusSymbol = document.getElementById('version-status-symbol');
const versionStatusMessage = document.getElementById('version-status-message');
const loginPasswordToggle = document.getElementById('login-password-toggle');
const copyOwnerRecoveryCommandButton = document.getElementById('copy-owner-recovery-command');
const copyOwnerRecoveryLabel = document.getElementById('copy-owner-recovery-label');

let verifiedUrl = null;
let isInsecureHttp = false;
let minPasswordLength = 1;
let passwordRecoveryAvailable = false;
let isInsecureOidcProvider = false;
let oidcAutoRedirectPending = false;
let oidcAutoRedirectStartedForUrl = null;

function applyServerAppearancePreferences(preferences) {
  const root = document.documentElement;
  root.dataset.theme = ['dark', 'light', 'midnight'].includes(preferences?.theme)
    ? preferences.theme : 'dark';
  root.classList.toggle(
    'server-appearance-no-decorations',
    preferences?.noDecorations === true
  );
  root.classList.toggle(
    'server-appearance-larger-text',
    preferences?.largerText === true
  );
  root.classList.toggle(
    'server-appearance-square-corners',
    preferences?.squareCorners === true
  );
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
  .catch(error => console.error('Unable to load server appearance preferences:', error));

// Read the packaged version through the trusted local preload bridge so the
// launch footer stays synchronized with package.json and release builds.
appVersion.addEventListener('click', event => {
  event.preventDefault();
  window.serverAPI.openReleaseNotes().catch(error => {
    console.error('Unable to open release notes:', error);
  });
});

window.addEventListener('DOMContentLoaded', async () => {
  window.serverAPI.checkLatestVersion().then(result => {
    const state = result.updateAvailable ? 'update-available' : 'up-to-date';
    const message = result.updateAvailable
      ? `Version ${result.latestVersion} is available`
      : "You're on the latest version.";
    versionStatus.className = `version-status ${state}`;
    versionStatus.title = message;
    versionStatusMessage.textContent = message;
    versionStatusSymbol.setAttribute('d', result.updateAvailable
      ? 'm8 12 4-4 4 4m-4 4V8' : 'm8 12 3 3 5-6');
  }).catch(error => {
    const message = 'Unable to check for updates';
    versionStatus.className = 'version-status error';
    versionStatus.title = message;
    versionStatusMessage.textContent = message;
    versionStatusSymbol.setAttribute('d', 'M12 7v6m0 4h.01');
    console.error('Unable to check latest version:', error);
  });
  try {
    const version = await window.serverAPI.getAppVersion();
    const packageKind = await window.serverAPI.getAppPackageKind().catch(error => {
      console.error('Unable to load application package type:', error);
      return null;
    });
    const label = packageKind ? `v${version}-${packageKind}` : `v${version}`;
    appVersion.textContent = label;
    appVersion.setAttribute('aria-label', `View DroppedNeedle Desktop ${label} release notes`);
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
  statusMessage.classList.toggle('is-success', type === 'success');
  statusMessage.classList.add('is-visible');
}

function clearStatusMessage() {
  statusMessageText.textContent = '';
  statusMessage.classList.remove('is-visible', 'is-checking', 'is-success');
}

// New input clears stale feedback before the next submission attempt.
serverUrlInput.addEventListener('input', () => {
  clearValidationMessage();
  clearStatusMessage();
});

function clearRecoverySecrets() {
  recoveryCodeInput.value = '';
  recoveryPasswordInput.value = '';
  recoveryPasswordConfirmInput.value = '';
  showRecoveryPassword.checked = false;
  recoveryPasswordInput.type = 'password';
  recoveryPasswordConfirmInput.type = 'password';
  recoveryHttpAcknowledgement.checked = false;
}

function showUrlStep() {
  loginStep.hidden = true;
  urlStep.hidden = false;
  loginPanel.hidden = false;
  recoveryPanel.hidden = true;
  usernameInput.value = '';
  passwordInput.value = '';
  passwordInput.type = 'password';
  loginPasswordToggle.setAttribute('aria-pressed', 'false');
  loginPasswordToggle.setAttribute('aria-label', 'Show password');
  recoveryUsernameInput.value = '';
  clearRecoverySecrets();
  httpAcknowledgement.checked = false;
  clearStatusMessage();
  serverUrlInput.focus();
}

function updateLoginButton() {
  loginSubmit.disabled = isInsecureHttp && !httpAcknowledgement.checked;
  oidcLoginButton.disabled =
    (isInsecureHttp || isInsecureOidcProvider) && !httpAcknowledgement.checked;
}

function maybeStartAutomaticOidcLogin() {
  if (!oidcAutoRedirectPending || (isInsecureHttp && !httpAcknowledgement.checked)) return;
  oidcAutoRedirectPending = false;
  oidcAutoRedirectStartedForUrl = verifiedUrl;
  void startOidcLogin();
}

function updateRecoveryButton() {
  recoverySubmit.disabled = isInsecureHttp && !recoveryHttpAcknowledgement.checked;
}

async function copyOwnerRecoveryCommand() {
  try {
    await window.serverAPI.copyOwnerRecoveryCommand();
    copyOwnerRecoveryLabel.textContent = 'Copied';
  } catch {
    copyOwnerRecoveryLabel.textContent = 'Copy failed';
  }

  window.setTimeout(() => {
    copyOwnerRecoveryLabel.textContent = 'Copy';
  }, 1800);
}

// Verify the server first, then discover its enabled sign-in methods.
form.addEventListener('submit', async event => {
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
  const verifyButton = form.querySelector('button[type="submit"]');
  verifyButton.disabled = true;

  try {
    const verification = await window.serverAPI.verifyServerUrl(url);
    if (!verification.valid) {
      showStatusMessage(verification.message);
      markInvalidInput();
      serverUrlInput.focus();
      return;
    }

    verifiedUrl = verification.url;
    const parsedUrl = new URL(verifiedUrl);
    isInsecureHttp = parsedUrl.protocol === 'http:';
    isInsecureOidcProvider = false;
    serverLabel.textContent = `${parsedUrl.origin}${parsedUrl.pathname === '/' ? '' : parsedUrl.pathname.replace(/\/$/, '')}`;
    httpWarning.hidden = !isInsecureHttp;
    updateLoginButton();

    let providers;
    try {
      providers = await window.serverAPI.getAuthProviders(verifiedUrl);
    } catch {
      providers = { available: false, local: false };
    }

    loginForm.hidden = !providers.available || !providers.local;
    oidcLoginButton.hidden = !providers.available || providers.oidc !== true;
    passwordRecoveryAvailable = Boolean(
      providers.available && providers.local && providers.passwordRecovery !== false
    );
    recoveryForm.hidden = !passwordRecoveryAvailable;
    recoveryUnavailableMessage.hidden = passwordRecoveryAvailable;
    forgotPasswordButton.hidden = !providers.available || !providers.local;
    minPasswordLength = Number.isSafeInteger(providers.minPasswordLength) &&
      providers.minPasswordLength >= 1 &&
      providers.minPasswordLength <= 4096
      ? providers.minPasswordLength
      : 1;
    const minimumLengthText = `Min. ${minPasswordLength} characters`;
    recoveryPasswordInput.minLength = minPasswordLength;
    recoveryPasswordConfirmInput.minLength = minPasswordLength;
    recoveryPasswordInput.placeholder = minimumLengthText;
    recoveryPasswordConfirmInput.placeholder = minimumLengthText;
    passwordRequirement.textContent = `Passwords must contain at least ${minPasswordLength} characters. The server may apply additional requirements.`;
    recoveryHttpWarning.hidden = !isInsecureHttp;
    updateRecoveryButton();
    httpWarning.hidden = !isInsecureHttp ||
      !(providers.available && (providers.local || providers.oidc === true));

    if (providers.available && providers.local) {
      loginGuidance.textContent = '';
      loginGuidance.hidden = true;
    } else if (providers.available && providers.oidc === true) {
      loginGuidance.textContent = 'This server does not offer local username and password sign-in. Continue with SSO to access your DroppedNeedle account.';
      loginGuidance.hidden = false;
    } else if (providers.available) {
      loginGuidance.textContent = 'This server does not offer a sign-in method supported by Desktop. Contact the server administrator or change the URL.';
      loginGuidance.hidden = false;
    } else {
      loginGuidance.textContent = 'Unable to confirm the sign-in methods supported by this server. Verify the URL or contact the server administrator.';
      loginGuidance.hidden = false;
    }

    urlStep.hidden = true;
    loginStep.hidden = false;
    clearStatusMessage();
    if (!loginForm.hidden) usernameInput.focus();
    oidcAutoRedirectPending = Boolean(
      providers.available &&
      providers.oidc === true &&
      providers.oidcAutoRedirect === true &&
      oidcAutoRedirectStartedForUrl !== verifiedUrl
    );
    maybeStartAutomaticOidcLogin();
  } catch {
    showStatusMessage('Unable to check the server. Please try again.');
    markInvalidInput();
    serverUrlInput.focus();
  } finally {
    verifyButton.disabled = false;
  }
});

async function startOidcLogin() {
  if (!verifiedUrl || ((isInsecureHttp || isInsecureOidcProvider) && !httpAcknowledgement.checked)) {
    showStatusMessage('Acknowledge the HTTP connection risk before using SSO.');
    return;
  }

  oidcLoginButton.disabled = true;
  loginSubmit.disabled = true;
  changeServerButton.disabled = true;
  showStatusMessage('Starting SSO sign-in...', 'checking');

  try {
    const result = await window.serverAPI.loginWithOidc({
      url: verifiedUrl,
      allowInsecureHttp: httpAcknowledgement.checked
    });

    if (!result.success) {
      if (result.insecureProvider === true) {
        isInsecureOidcProvider = true;
        httpWarning.hidden = false;
        oidcAutoRedirectPending = oidcAutoRedirectStartedForUrl === verifiedUrl;
        updateLoginButton();
      }
      showStatusMessage(result.message || 'Unable to complete SSO sign-in.');
      return;
    }

    showStatusMessage('Signed in. Loading DroppedNeedle...', 'checking');
    window.serverAPI.reloadApp();
  } catch {
    showStatusMessage('Unable to complete SSO sign-in.');
  } finally {
    changeServerButton.disabled = false;
    updateLoginButton();
  }
}

oidcLoginButton.addEventListener('click', () => {
  oidcAutoRedirectPending = false;
  void startOidcLogin();
});

loginForm.addEventListener('submit', async event => {
  event.preventDefault();

  if (!verifiedUrl || !usernameInput.value.trim() || !passwordInput.value) {
    showStatusMessage('Enter your username and password.');
    return;
  }
  if (isInsecureHttp && !httpAcknowledgement.checked) {
    showStatusMessage('Acknowledge the HTTP connection risk before signing in.');
    return;
  }

  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  passwordInput.value = '';
  loginSubmit.disabled = true;
  forgotPasswordButton.disabled = true;
  loginSubmit.textContent = 'Signing in…';
  changeServerButton.disabled = true;
  showStatusMessage('Signing in to the verified server...', 'checking');

  try {
    const result = await window.serverAPI.loginToServer({
      url: verifiedUrl,
      username,
      password,
      allowInsecureHttp: httpAcknowledgement.checked
    });

    if (!result.success) {
      showStatusMessage(result.message || 'Unable to sign in to that server.');
      passwordInput.focus();
      return;
    }

    showStatusMessage('Signed in. Loading DroppedNeedle...', 'checking');
    window.serverAPI.reloadApp();
  } catch {
    showStatusMessage('Unable to sign in to that server.');
    passwordInput.focus();
  } finally {
    loginSubmit.textContent = 'Sign in';
    forgotPasswordButton.disabled = false;
    changeServerButton.disabled = false;
    updateLoginButton();
  }
});

loginPasswordToggle.addEventListener('click', () => {
  const isShown = passwordInput.type === 'text';
  passwordInput.type = isShown ? 'password' : 'text';
  loginPasswordToggle.setAttribute('aria-pressed', String(!isShown));
  loginPasswordToggle.setAttribute('aria-label', isShown ? 'Show password' : 'Hide password');
});

forgotPasswordButton.addEventListener('click', () => {
  if (!verifiedUrl) return;

  recoveryUsernameInput.value = usernameInput.value.trim();
  clearRecoverySecrets();
  recoveryForm.hidden = !passwordRecoveryAvailable;
  recoveryUnavailableMessage.hidden = passwordRecoveryAvailable;
  recoveryHttpWarning.hidden = !isInsecureHttp;
  updateRecoveryButton();
  loginPanel.hidden = true;
  recoveryPanel.hidden = false;
  clearStatusMessage();
  if (recoveryUsernameInput.value) recoveryCodeInput.focus();
  else recoveryUsernameInput.focus();
});

backToLoginButton.addEventListener('click', () => {
  clearRecoverySecrets();
  recoveryPanel.hidden = true;
  loginPanel.hidden = false;
  clearStatusMessage();
  if (!loginForm.hidden) usernameInput.focus();
});

showRecoveryPassword.addEventListener('change', () => {
  const type = showRecoveryPassword.checked ? 'text' : 'password';
  recoveryPasswordInput.type = type;
  recoveryPasswordConfirmInput.type = type;
});

recoveryForm.addEventListener('submit', async event => {
  event.preventDefault();

  const username = recoveryUsernameInput.value.trim();
  const recoveryCode = recoveryCodeInput.value.trim();
  const newPassword = recoveryPasswordInput.value;
  const passwordConfirmation = recoveryPasswordConfirmInput.value;
  const allowInsecureHttp = recoveryHttpAcknowledgement.checked;

  if (!verifiedUrl || !username || !recoveryCode || !newPassword || !passwordConfirmation) {
    showStatusMessage('Enter your username, recovery code, and both password fields.');
    return;
  }
  if (newPassword !== passwordConfirmation) {
    showStatusMessage('The new passwords do not match.');
    recoveryPasswordConfirmInput.focus();
    return;
  }
  if (newPassword.length < minPasswordLength) {
    showStatusMessage(`Choose a password with at least ${minPasswordLength} characters.`);
    recoveryPasswordInput.focus();
    return;
  }
  if (isInsecureHttp && !allowInsecureHttp) {
    showStatusMessage('Acknowledge the HTTP connection risk before resetting the password.');
    return;
  }

  clearRecoverySecrets();
  recoverySubmit.disabled = true;
  recoverySubmit.textContent = 'Resetting password…';
  backToLoginButton.disabled = true;
  changeServerButton.disabled = true;
  showStatusMessage('Resetting the password on the verified server...', 'checking');

  try {
    const result = await window.serverAPI.resetServerPassword({
      url: verifiedUrl,
      username,
      recoveryCode,
      newPassword,
      allowInsecureHttp
    });

    if (!result.success) {
      showStatusMessage(result.message || 'Unable to reset the password on that server.');
      if (result.unsupported) {
        passwordRecoveryAvailable = false;
        recoveryForm.hidden = true;
        recoveryUnavailableMessage.hidden = false;
        backToLoginButton.focus();
      } else {
        recoveryCodeInput.focus();
      }
      return;
    }

    usernameInput.value = username;
    passwordInput.value = '';
    recoveryPanel.hidden = true;
    loginPanel.hidden = false;
    clearStatusMessage();
    showStatusMessage('Password reset. Sign in with your new password.', 'success');
    passwordInput.focus();
  } catch {
    showStatusMessage('Unable to reset the password on that server.');
    recoveryCodeInput.focus();
  } finally {
    recoverySubmit.textContent = 'Reset password';
    backToLoginButton.disabled = false;
    changeServerButton.disabled = false;
    updateRecoveryButton();
  }
});

httpAcknowledgement.addEventListener('change', () => {
  updateLoginButton();
  maybeStartAutomaticOidcLogin();
});
recoveryHttpAcknowledgement.addEventListener('change', updateRecoveryButton);
copyOwnerRecoveryCommandButton.addEventListener('click', copyOwnerRecoveryCommand);
changeServerButton.addEventListener('click', () => {
  if (verifiedUrl) serverUrlInput.value = verifiedUrl;
  verifiedUrl = null;
  isInsecureHttp = false;
  loginForm.hidden = true;
  recoveryForm.hidden = false;
  recoveryUnavailableMessage.hidden = true;
  forgotPasswordButton.hidden = true;
  passwordRecoveryAvailable = false;
  minPasswordLength = 1;
  httpWarning.hidden = true;
  recoveryHttpWarning.hidden = true;
  showUrlStep();
});

// Restore a saved URL and return directly to local sign-in after server logout.
window.addEventListener('DOMContentLoaded', async () => {
  const url = await window.serverAPI.getServerUrl();

  if (url) {
    serverUrlInput.value = url;
    if (new URLSearchParams(window.location.search).get('returnToSignIn') === '1') {
      form.requestSubmit();
    }
  }
});
