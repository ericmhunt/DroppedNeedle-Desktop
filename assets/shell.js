// Inline SVGs keep title-bar icons local and independent of remote content.
const CLOSED_LOCK_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="5" y="10" width="14" height="10" rx="1.5"></rect>
    <path d="M8 10V7a4 4 0 0 1 8 0v3"></path>
  </svg>
`;

const OPEN_LOCK_ICON = `
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="5" y="10" width="14" height="10" rx="1.5"></rect>
    <path d="M8 10V7a4 4 0 0 1 7-2.65"></path>
  </svg>
`;

const MAXIMIZE_ICON = `
  <path d="M5 5h14v14H5z"></path>
`;

const RESTORE_ICON = `
  <path d="M8 8h11v11H8z"></path>
  <path d="M5 16V5h11"></path>
`;

// Cache title-bar elements used by the state renderers and controls.
const serverArea = document.getElementById('server-area');
const protocolIcon = document.getElementById('protocol-icon');
const serverText = document.getElementById('server-text');
const minimizeButton = document.getElementById('minimize-button');
const maximizeButton = document.getElementById('maximize-button');
const maximizeIcon = document.getElementById('maximize-icon');
const closeButton = document.getElementById('close-button');

// Render the configured URL, protocol indicator, or launch-state placeholder.
function renderServerState(state) {
  const configured = Boolean(state?.configured);

  if (!configured) {
    document.body.classList.add('is-launch-state');
    serverArea.classList.remove('is-configured');
    serverArea.classList.add('is-placeholder');
    serverArea.hidden = true;
    serverArea.setAttribute('aria-label', 'DroppedNeedle Desktop');
    protocolIcon.hidden = true;
    protocolIcon.innerHTML = '';
    serverText.textContent = '';
    serverText.removeAttribute('title');
    serverArea.removeAttribute('title');
    return;
  }

  const protocol = state.protocol === 'https' ? 'HTTPS' : 'HTTP';
  const icon = state.protocol === 'https' ? CLOSED_LOCK_ICON : OPEN_LOCK_ICON;

  document.body.classList.remove('is-launch-state');
  serverArea.classList.remove('is-placeholder');
  serverArea.classList.add('is-configured');
  serverArea.hidden = false;
  serverArea.setAttribute(
    'aria-label',
    `${protocol} connection to ${state.displayUrl}`
  );
  protocolIcon.hidden = false;
  protocolIcon.innerHTML = icon;
  serverText.textContent = state.displayUrl;
  serverText.title = state.displayUrl;
  serverArea.title = `Open settings for ${state.displayUrl}`;
}

// Settings state changes CSS only; the overlay remains responsible for its UI.
function renderSettingsState(state) {
  document.body.classList.toggle('is-settings-state', Boolean(state?.open));
}

// Swap the maximize icon and accessible labels when the window changes size.
function renderWindowState(maximized) {
  maximizeIcon.innerHTML = maximized ? RESTORE_ICON : MAXIMIZE_ICON;
  maximizeButton.setAttribute(
    'aria-label',
    maximized ? 'Restore window' : 'Maximize window'
  );
  maximizeButton.title = maximized ? 'Restore' : 'Maximize';
}

// The configured URL is the entry point to the in-app settings dialog.
serverArea.addEventListener('click', async () => {
  if (!serverArea.classList.contains('is-configured')) return;

  try {
    await window.shellAPI.openSettings();
  } catch (error) {
    console.error('Unable to open settings:', error);
  }
});

// Forward custom title-bar actions to the main process.
minimizeButton.addEventListener('click', () => {
  window.shellAPI.minimize();
});

maximizeButton.addEventListener('click', async () => {
  const maximized = await window.shellAPI.toggleMaximize();
  renderWindowState(maximized);
});

closeButton.addEventListener('click', () => {
  window.shellAPI.close();
});

// Initialize the shell, then subscribe to state changes from the main process.
window.addEventListener('DOMContentLoaded', async () => {
  renderServerState(await window.shellAPI.getServerState());
  renderSettingsState({ open: false });
  renderWindowState(await window.shellAPI.isMaximized());

  window.shellAPI.onSettingsState(renderSettingsState);
  window.shellAPI.onServerState(renderServerState);
  window.shellAPI.onWindowState(state => {
    renderWindowState(Boolean(state?.maximized));
  });
});
