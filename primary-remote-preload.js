const { ipcRenderer, webFrame } = require('electron');

if (ipcRenderer.sendSync('primary-remote-preload-authorized')) {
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

  // The sidebar is rendered only inside the authenticated service shell.
  const theme = document.querySelector('[data-part="sidebar"]') &&
    ['dark', 'light', 'midnight'].includes(root.dataset.theme)
    ? root.dataset.theme : null;

  return { noDecorations, largerText, squareCorners, theme };
}

window.addEventListener('DOMContentLoaded', () => {
  webFrame.insertCSS(`
    html {
      scrollbar-width: none !important;
    }

    html::-webkit-scrollbar {
      display: none !important;
    }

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

    .dn-album-hero__sleeve img { cursor: zoom-in; }
    .dn-album-hero__sleeve img:focus-visible { outline: 3px solid #b7f35b; outline-offset: 3px; }
    dialog[data-dn-desktop-artwork]::backdrop { background: transparent; }
    dialog[data-dn-desktop-artwork][open] {
      position: fixed !important; inset: 0 !important; box-sizing: border-box !important;
      display: grid !important; place-items: center !important;
      width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important;
      margin: 0 !important; padding: 0 !important; border: 0 !important;
      background: rgba(9, 14, 11, 0.62) !important;
    }
    dialog[data-dn-desktop-artwork] > div { position: relative !important; }
    dialog[data-dn-desktop-artwork] img {
      display: block !important; width: min(86vw, 82vh, 900px) !important;
      height: auto !important; max-width: none !important; max-height: 82vh !important;
      object-fit: contain !important; box-shadow: 0 1.2rem 3rem rgba(0, 0, 0, 0.55) !important;
    }
    dialog[data-dn-desktop-artwork] button {
      position: absolute !important; top: 0.5rem !important; right: 0.5rem !important;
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

function setupAlbumArtworkPreview() {
  const coverSelector = '.dn-album-hero__sleeve img';
  let preview = null;
  let sourceCover = null;

  const prepareCover = cover => {
    if (cover.parentElement?.closest('a, button, [role="button"]')) return;
    if (!cover.hasAttribute('tabindex')) cover.setAttribute('tabindex', '0');
    if (!cover.hasAttribute('role')) cover.setAttribute('role', 'button');
    if (!cover.hasAttribute('aria-label')) {
      cover.setAttribute('aria-label', 'Enlarge album artwork');
    }
  };

  document.querySelectorAll(coverSelector).forEach(prepareCover);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches(coverSelector)) prepareCover(node);
        node.querySelectorAll(coverSelector).forEach(prepareCover);
      }
    }
    if (preview && !document.contains(sourceCover)) preview.close();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  const openPreview = cover => {
    const src = cover.currentSrc || cover.src;
    if (preview || !src || !cover.naturalWidth) return false;

    sourceCover = cover;
    const dialog = document.createElement('dialog');
    dialog.setAttribute('data-dn-desktop-artwork', '');
    dialog.setAttribute('aria-label', 'Enlarged album artwork');

    const content = document.createElement('div');
    const image = document.createElement('img');
    const url = new URL(src);
    if (url.searchParams.has('size')) {
      url.searchParams.set('size', '1200');
      image.addEventListener('error', () => { image.src = src; }, { once: true });
      image.src = url.toString();
    } else {
      image.src = src;
    }
    image.alt = cover.alt || 'Album artwork';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'btn dn-btn-neutral dn-btn-md btn-circle';
    closeButton.setAttribute('data-part', 'button');
    closeButton.setAttribute('aria-label', 'Close enlarged artwork');
    closeButton.setAttribute('title', 'Close enlarged artwork');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [name, value] of Object.entries({
      width: '20', height: '20', viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round',
      'stroke-linejoin': 'round', 'aria-hidden': 'true'
    })) icon.setAttribute(name, value);
    for (const coordinates of [['18', '6', '6', '18'], ['6', '6', '18', '18']]) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      ['x1', 'y1', 'x2', 'y2'].forEach((name, index) => line.setAttribute(name, coordinates[index]));
      icon.append(line);
    }
    closeButton.append(icon);
    closeButton.addEventListener('click', () => dialog.close());
    content.append(image, closeButton);
    dialog.append(content);
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      preview = null;
      if (document.contains(cover)) cover.focus();
      sourceCover = null;
    }, { once: true });
    document.body.append(dialog);
    preview = dialog;
    dialog.showModal();
    closeButton.focus();
    return true;
  };

  const activateCover = event => {
    const cover = event.target?.closest?.(coverSelector);
    if (!cover || cover.parentElement?.closest('a, button, [role="button"]')) return;
    if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
    if (openPreview(cover)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener('click', activateCover, true);
  window.addEventListener('keydown', activateCover, true);
}

// MediaSession and appearance are sampled without applying styles to remote content.
window.addEventListener('DOMContentLoaded', () => {
  window.addEventListener('click', handleExternalLink, true);
  window.addEventListener('auxclick', handleExternalLink, true);
  setupAlbumArtworkPreview();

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

  new MutationObserver(reportAppearancePreferences).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme']
  });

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
}
