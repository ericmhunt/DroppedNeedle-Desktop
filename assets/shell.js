
const MAXIMIZE_ICON = `
  <path d="M5 5h14v14H5z"></path>
`;

const RESTORE_ICON = `
  <path d="M8 8h11v11H8z"></path>
  <path d="M5 16V5h11"></path>
`;

// Cache title-bar elements used by the state renderers and controls.
const serverArea = document.getElementById('server-area');
const serverText = document.getElementById('server-text');
const minimizeButton = document.getElementById('minimize-button');
const maximizeButton = document.getElementById('maximize-button');
const maximizeIcon = document.getElementById('maximize-icon');
const closeButton = document.getElementById('close-button');
const focusedPlay = document.getElementById('focused-play');
const focusedPlayClose = document.getElementById('focused-play-close');
const focusedPlayArtwork = document.getElementById('focused-play-artwork');
const focusedPlayTitle = document.getElementById('focused-play-title');
const focusedPlayArtist = document.getElementById('focused-play-artist');

function renderFocusedPlay(state) {
  const open = state?.open === true && typeof state?.track?.artwork === 'string';
  focusedPlay.hidden = !open;
  if (!open) return;
  focusedPlayArtwork.src = state.track.artwork;
  focusedPlayArtwork.alt = state.track.album || state.track.title || 'Album artwork';
  focusedPlayTitle.textContent = state.track.title || '';
  focusedPlayArtist.textContent = [state.track.artist, state.track.album].filter(Boolean).join(' · ');
}

function renderAppearance(preferences) {
  document.documentElement.dataset.theme = ['dark', 'light', 'midnight'].includes(preferences?.theme)
    ? preferences.theme : 'dark';
}

let hasLiveAppearance = false;
window.shellAPI.onServerAppearancePreferences(preferences => {
  hasLiveAppearance = true;
  renderAppearance(preferences);
});
window.shellAPI.getServerAppearancePreferences()
  .then(preferences => {
    if (!hasLiveAppearance) renderAppearance(preferences);
  })
  .catch(error => console.error('Unable to load title bar appearance:', error));

// Render the static application title when a server is configured.
function renderServerState(state) {
  const configured = Boolean(state?.configured);
  const launcher = Boolean(state?.launcher);

  if (!configured || launcher) {
    document.body.classList.add('is-launch-state');
    serverArea.classList.remove('is-configured');
    serverArea.classList.add('is-placeholder');
    serverArea.hidden = true;
    serverArea.setAttribute('aria-label', 'DroppedNeedle Desktop');
    serverText.textContent = '';
    serverText.removeAttribute('title');
    serverArea.removeAttribute('title');
    return;
  }


  document.body.classList.remove('is-launch-state');
  serverArea.classList.remove('is-placeholder');
  serverArea.classList.add('is-configured');
  serverArea.hidden = false;
  serverArea.setAttribute('aria-label', 'Open settings');
  serverText.textContent = state.title;
  serverText.removeAttribute('title');
  serverArea.title = 'Open settings';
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

// The application title is the entry point to the in-app settings dialog.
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

focusedPlayClose.addEventListener('click', () => {
  window.shellAPI.closeFocusedPlay();
});

// Initialize the shell, then subscribe to state changes from the main process.
window.addEventListener('DOMContentLoaded', async () => {
  renderServerState(await window.shellAPI.getServerState());
  renderSettingsState({ open: false });
  renderWindowState(await window.shellAPI.isMaximized());
  renderFocusedPlay(await window.shellAPI.getFocusedPlayState());

  window.shellAPI.onSettingsState(renderSettingsState);
  window.shellAPI.onServerState(renderServerState);
  window.shellAPI.onFocusedPlayState(renderFocusedPlay);
  window.shellAPI.onWindowState(state => {
    renderWindowState(Boolean(state?.maximized));
  });
});
