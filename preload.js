const { ipcRenderer, webFrame } = require('electron');

// This preload is used only by the remote server view. It deliberately exposes
// no configuration or window-control APIs to the wrapped website.
const externalProtocols = new Set([
  'http:',
  'https:',
  'mailto:',
  'tel:',
  'discord:'
]);

function readRemoteAppearancePreferences(fontSizeProbe) {
  const root = document.documentElement;
  if (!root) return null;

  const themeElements = [
    root,
    ...Array.from(document.querySelectorAll('[data-theme]')).slice(0, 32)
  ];
  const noDecorations = themeElements.some(element => {
    const opacity = Number.parseFloat(
      getComputedStyle(element).getPropertyValue('--dn-frit-opacity')
    );
    return Number.isFinite(opacity) && opacity === 0;
  });

  const rootFontSize = Number.parseFloat(getComputedStyle(root).fontSize);
  const defaultFontSize = Number.parseFloat(getComputedStyle(fontSizeProbe).fontSize);
  const largerText = Number.isFinite(rootFontSize) &&
    Number.isFinite(defaultFontSize) &&
    rootFontSize > defaultFontSize * 1.04;

  const cornerSamples = [
    '[data-part="card"]',
    '[data-part="button"]',
    '[data-part="modal"]',
    '[data-part="media-tile-art"]'
  ].map(selector => document.querySelector(selector)).filter(Boolean);
  const squareCorners = cornerSamples.length >= 2 && cornerSamples.every(element => {
    const style = getComputedStyle(element);
    return [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius
    ].every(radius => Number.parseFloat(radius) === 0);
  });

  return { noDecorations, largerText, squareCorners };
}

window.addEventListener('DOMContentLoaded', () => {
  webFrame.insertCSS(`
    #main-drawer:not(:checked) ~ .drawer-side,
    #main-drawer:not(:checked) ~ .drawer-side * {
      scrollbar-width: none !important;
    }

    #main-drawer:not(:checked) ~ .drawer-side::-webkit-scrollbar,
    #main-drawer:not(:checked) ~ .drawer-side *::-webkit-scrollbar {
      display: none !important;
    }

    /* The sidebar Search entry duplicates the large search field in the top bar, so hide it with the divider that followed it. */
    [data-part="sidebar"] li:has(> button[aria-label="Search"]),
    [data-part="sidebar"] li:has(> button[aria-label="Search"]) + .dn-rail__rule {
      display: none !important;
    }
  `);
});

// composedPath also finds anchors rendered inside shadow DOM or through SVG
// descendants, which ordinary event.target checks can miss.
function findLinkFromEvent(event) {
  const eventPath = event.composedPath?.() || [];
  return eventPath.find(node => node instanceof HTMLAnchorElement) ||
    event.target?.closest?.('a');
}

// Some server-side click handlers call preventDefault before opening a link.
// Capture at window level so those handlers cannot trap an external link inside
// the embedded view.
function handleExternalLink(event) {
  if (!event.isTrusted) return;

  const link = findLinkFromEvent(event);
  if (!link?.href) return;

  let parsedUrl;

  try {
    parsedUrl = new URL(link.href, window.location.href);
  } catch {
    return;
  }

  const isHttpLink = ['http:', 'https:'].includes(parsedUrl.protocol);
  const isExternalHttpLink = isHttpLink && parsedUrl.origin !== window.location.origin;
  const isExternalProtocol = externalProtocols.has(parsedUrl.protocol) && !isHttpLink;

  if (!isExternalHttpLink && !isExternalProtocol) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  ipcRenderer.send('open-external-url', parsedUrl.toString());
}

// MediaSession and appearance are sampled without applying styles to remote content.
window.addEventListener('DOMContentLoaded', () => {
  window.addEventListener('click', handleExternalLink, true);
  window.addEventListener('auxclick', handleExternalLink, true);

  const fontSizeProbe = document.createElement('span');
  fontSizeProbe.setAttribute('aria-hidden', 'true');
  fontSizeProbe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;width:0;height:0;overflow:hidden';
  fontSizeProbe.style.setProperty('font-size', 'medium', 'important');
  document.documentElement.append(fontSizeProbe);

  let lastAppearancePreferences = '';
  const reportAppearancePreferences = () => {
    const preferences = readRemoteAppearancePreferences(fontSizeProbe);
    if (!preferences) return;

    const serialized = JSON.stringify(preferences);
    if (serialized === lastAppearancePreferences) return;

    lastAppearancePreferences = serialized;
    ipcRenderer.send('remote-appearance-preferences', preferences);
  };
  reportAppearancePreferences();

  let lastTrack = '';
  let lastPlaybackState = '';

  setInterval(() => {
    reportAppearancePreferences();

    const metadata = navigator.mediaSession?.metadata;
    const playbackState = navigator.mediaSession?.playbackState || 'none';

    if (!metadata) {
      if (lastTrack || lastPlaybackState !== playbackState) {
        lastTrack = '';
        lastPlaybackState = playbackState;
        ipcRenderer.send('track-update', {
          title: '',
          artist: '',
          album: '',
          artwork: null,
          paused: true
        });
      }
      return;
    }

    const artwork = metadata.artwork?.find(
      image => image?.src
    )?.src || null;
    const currentTrack = JSON.stringify([
      metadata.artist || '',
      metadata.title || '',
      metadata.album || '',
      artwork
    ]);

    if (
      currentTrack !== lastTrack ||
      playbackState !== lastPlaybackState
    ) {
      lastTrack = currentTrack;
      lastPlaybackState = playbackState;

      ipcRenderer.send('track-update', {
        title: metadata.title,
        artist: metadata.artist,
        album: metadata.album,
        artwork,
        paused: playbackState !== 'playing'
      });
    }
  }, 1000);
});
