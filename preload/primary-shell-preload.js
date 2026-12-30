const { ipcRenderer, webFrame } = require('electron');

if (ipcRenderer.sendSync('primary-shell-preload-authorized')) {
  let settingsOpen = false;
  let backdrop;
  let focusedPlay = null;
  let focusedPlayArtwork = null;
  let focusedPlayTitle = null;
  let focusedPlayArtist = null;
  let focusedPlayAlbum = null;
  let focusedPlayArtistLink = null;
  let focusedPlayAlbumLink = null;
  let focusedPlayBackdrop = null;
  let focusedPlayBackdropArt = null;
  let focusedPlayClose = null;

  const focusedPlayScrollKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
  const syncFocusedPlayBottom = () => {
    const bar = document.querySelector('[data-part="player-bar"], [data-dn-empty-player]');
    const rect = bar?.getBoundingClientRect();
    const bottom = rect?.height > 0 ? Math.ceil(window.innerHeight - rect.top) : 0;
    document.documentElement.style.setProperty('--dn-focused-bottom', `${bottom}px`);
  };
  let focusedPlayBottomFrame = 0;
  // The Enhanced Player bar can mount, move or resize after the overlay opens, so its edge is re-measured while the overlay is in use.
  const scheduleFocusedPlayBottom = () => {
    if (focusedPlayBottomFrame) return;
    focusedPlayBottomFrame = requestAnimationFrame(() => {
      focusedPlayBottomFrame = 0;
      syncFocusedPlayBottom();
    });
  };
  const focusedPlayLayoutObserver = new MutationObserver(scheduleFocusedPlayBottom);
  const setFocusedPlayArtwork = (image, src) => {
    if (!src) {
      image.removeAttribute('src');
      delete image.dataset.artwork;
      return;
    }
    if (image.dataset.artwork === src) return;
    image.dataset.artwork = src;
    // The large album-art view requests the same cover at 1200px; the original address is the fallback.
    const url = new URL(src, window.location.href);
    if (url.searchParams.has('size')) {
      url.searchParams.set('size', '1200');
      image.onerror = () => { image.onerror = null; image.src = src; };
      image.src = url.toString();
    } else {
      image.onerror = null;
      image.src = src;
    }
  };

  // Focused Play resets the Listening Room drawer tabs, so Queue, Lyrics and Sound only reopen over the overlay on demand.
  // Returns the drawer whose close was requested, or null when the drawer was left open (another tab, or no drawer).
  const closeListeningRoomDrawer = () => {
    const tab = document.querySelector('.dn-side-drawer [id^="player-drawer-tab-"][aria-selected="true"]');
    if (!['queue', 'lyrics', 'eq'].includes(tab?.id.slice('player-drawer-tab-'.length))) return null;
    const close = document.querySelector('.dn-side-drawer button[aria-label^="Close"]');
    const drawer = close?.closest('.dn-side-drawer') ?? null;
    close?.click();
    return drawer;
  };
  const finishFocusedPlayClose = () => {
    focusedPlay.hidden = true;
    focusedPlayBackdrop.hidden = true;
    focusedPlay.removeAttribute('data-closing');
    focusedPlayBackdrop.removeAttribute('data-closing');
    const root = document.documentElement;
    // A drawer that dropped with the overlay can outlive it for a moment. The page stays full width until that drawer is gone, so the dock does not return and squeeze the page.
    const droppedDrawerMounted = root.classList.contains('dn-focused-drawer-exit') && document.getElementsByClassName('dn-side-drawer').length > 0;
    root.classList.remove('dn-focused-play-open', 'dn-focused-drawer-exit', 'dn-focused-play-settled');
    if (!droppedDrawerMounted) root.classList.remove('dn-focused-page-full');
    focusedPlayLayoutObserver.disconnect();
  };
  const dropFocusedPlay = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finishFocusedPlayClose();
      return;
    }
    focusedPlay.setAttribute('data-closing', '');
    focusedPlayBackdrop.setAttribute('data-closing', '');
  };
  // The service slides the drawer out with a Web Animation, which overrides the drop's CSS animation. Its keyframes are
  // replaced with a constant so it no longer moves the drawer, and its length matches the overlay drop. It still ends and
  // removes the drawer, so the drawer leaves with the overlay.
  const holdSideDrawerOutro = drawer => {
    for (const animation of drawer.getAnimations()) {
      if (animation instanceof CSSAnimation) continue;
      animation.effect.setKeyframes([{ opacity: 1 }, { opacity: 1 }]);
      animation.effect.updateTiming({ duration: 600 });
    }
  };
  const startFocusedPlayClose = () => {
    const drawer = closeListeningRoomDrawer();
    // The open side drawer drops with the overlay instead of closing first.
    if (drawer?.isConnected) {
      document.documentElement.classList.add('dn-focused-drawer-exit');
      // The service creates its slide-out after the close click, so it is replaced on the next frame.
      requestAnimationFrame(() => holdSideDrawerOutro(drawer));
    }
    dropFocusedPlay();
  };
  const navigateFocusedPlayLink = link => ipcRenderer.send('focused-play-navigate', link.dataset.href);
  // Links carry no href, so the shell never navigates itself. The main process closes Focused Play and the page follows the click.
  const createFocusedPlayLink = () => {
    const link = document.createElement('a');
    link.className = 'dn-focused-play__link';
    link.setAttribute('role', 'link');
    link.tabIndex = 0;
    link.addEventListener('click', event => {
      if (event.isTrusted) navigateFocusedPlayLink(link);
    });
    link.addEventListener('keydown', event => {
      if (event.isTrusted && event.key === 'Enter') navigateFocusedPlayLink(link);
    });
    return link;
  };
  const setFocusedPlayName = (element, link, text, href) => {
    if (!href) {
      element.textContent = text;
      return;
    }
    link.textContent = text;
    link.dataset.href = href;
    element.replaceChildren(link);
  };
  const renderFocusedPlay = state => {
    if (!focusedPlay) return;
    const track = state?.track;
    const open = state?.open === true && Boolean(track?.title);
    if (!open) {
      // The overlay stays mounted while it slides down; its animationend completes the close.
      if (!focusedPlay.hidden && !focusedPlay.hasAttribute('data-closing')) startFocusedPlayClose();
      return;
    }
    // Reopening mid-close drops the closing state. `hidden` only changes on a real transition, so an open overlay does not replay its rise.
    if (focusedPlay.hidden || focusedPlay.hasAttribute('data-closing')) {
      closeListeningRoomDrawer();
      // The rise sets this class when it ends. Reduced motion has no rise animation, so it is set at once.
      document.documentElement.classList.toggle('dn-focused-play-settled', window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
    focusedPlay.removeAttribute('data-closing');
    focusedPlayBackdrop.removeAttribute('data-closing');
    focusedPlay.hidden = false;
    focusedPlayBackdrop.hidden = false;
    document.documentElement.classList.remove('dn-focused-drawer-exit');
    document.documentElement.classList.add('dn-focused-play-open', 'dn-focused-page-full');
    focusedPlayLayoutObserver.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    syncFocusedPlayBottom();
    setFocusedPlayArtwork(focusedPlayArtwork, track.artwork);
    setFocusedPlayArtwork(focusedPlayBackdropArt, track.artwork);
    focusedPlayArtwork.hidden = !track.artwork;
    focusedPlayBackdropArt.hidden = !track.artwork;
    focusedPlayArtwork.alt = track.album || track.title;
    focusedPlayTitle.textContent = track.title;
    setFocusedPlayName(focusedPlayArtist, focusedPlayArtistLink, track.artist, track.artistHref);
    focusedPlayArtist.hidden = !track.artist;
    setFocusedPlayName(focusedPlayAlbum, focusedPlayAlbumLink, track.album, track.albumHref);
    focusedPlayAlbum.hidden = !track.album;
  };
  window.addEventListener('resize', () => {
    if (focusedPlay && !focusedPlay.hidden) syncFocusedPlayBottom();
  });
  // The overlay ends at the Enhanced Player bar, so only the page's own scrolling needs cancelling here.
  const blockPageScroll = event => {
    if (!document.documentElement.classList.contains('dn-focused-play-open')) return;
    // The side drawer floats above the overlay and keeps its own scrolling and keyboard use.
    if (event.target.closest?.('.dn-side-drawer')) return;
    if (event.type === 'wheel') {
      event.preventDefault();
    } else if (focusedPlayScrollKeys.has(event.key) && !event.target.closest?.('input, textarea, select, button, a, [contenteditable], [role="slider"]')) {
      event.preventDefault();
    }
  };
  window.addEventListener('wheel', blockPageScroll, { capture: true, passive: false });
  window.addEventListener('keydown', blockPageScroll, true);
  ipcRenderer.on('focused-play-state', (_event, state) => renderFocusedPlay(state));
  ipcRenderer.on('primary-settings-state', (_event, state) => {
    settingsOpen = state?.open === true;
    if (backdrop) backdrop.hidden = !settingsOpen;
  });
  const markMainDrawer = () => {
    const drawer = document.getElementById('main-drawer')?.parentElement;
    if (drawer?.matches('.drawer') && !drawer.classList.contains('dn-main-drawer')) {
      drawer.classList.add('dn-main-drawer');
    }
  };
  // The service mounts its side drawer only while it is open, so its presence is the open state. The
  // class is breakpoint-free: the docked layout is chosen by a media query, so resizing needs no script.
  const markSideDrawerOpen = () => {
    const root = document.documentElement;
    const open = document.getElementsByClassName('dn-side-drawer').length > 0;
    if (root && root.classList.contains('dn-side-drawer-open') !== open) {
      root.classList.toggle('dn-side-drawer-open', open);
    }
    if (root && !open && !root.classList.contains('dn-focused-play-open')) root.classList.remove('dn-focused-page-full');
  };
  const syncShellState = () => {
    markMainDrawer();
    markSideDrawerOpen();
  };
  // While the docked drawer is open, the page's width media conditions are shifted by the drawer width, so the
  // page lays out as it would in a window that much narrower. Only conditions in the page's own stylesheets change:
  // the Desktop dock rules come from webFrame.insertCSS and are not in document.styleSheets. Selectors and
  // declarations are never touched, and the original conditions return when the drawer closes. The same shift is
  // published for the page-world matchMedia override (lib/pageWidthOverride.js), so page scripts agree with the CSS.
  // This script's own matchMedia call stays on the real window width because it runs in an isolated world.
  // The drawer docks only when the window leaves the page its 768px desktop layout beside the 28rem (448px) drawer,
  // so the CSS dock and the page shift share this one threshold. Narrower, the drawer overlays the page as before.
  const dockMinWindowWidth = 1216;
  const dockBreakpoint = window.matchMedia(`(min-width: ${dockMinWindowWidth}px)`);
  const originalMediaText = new WeakMap();
  let dockedLayout = false;
  let pageShift = 0;
  const shiftLengths = (condition, px) => condition.replace(/(\d*\.?\d+)(px|em|rem)\b/g, (length, value, unit) => {
    // Media-query em and rem resolve against the initial 16px font size, not the page's own root size.
    const delta = unit === 'px' ? px : px / 16;
    return `${Math.round((Number(value) + delta) * 1000) / 1000}${unit}`;
  });
  const shiftMediaText = (text, px) => text.replace(/\(([^()]*)\)/g, (group, condition) =>
    /\b(?:min-|max-)?width\b/.test(condition) && !condition.includes('device-')
      ? `(${shiftLengths(condition, px)})`
      : group);
  // The bottom player bar spans the whole window, so the conditions that size it keep the real width. A media rule
  // is left alone when its nested rules style the bar (the service's player-bar and dn-player__ classes, or the
  // empty stand-in) or the custom properties that size it, which keeps the bar's layout the same whether or not the
  // drawer is open.
  const playerBarPattern = /player-bar|dn-player__|data-dn-empty-player|--ms-player-|--ms-bottom-nav-offset/;
  const stylesPlayerBar = rules => {
    for (const rule of rules) {
      if (typeof rule.selectorText === 'string' && playerBarPattern.test(rule.cssText)) return true;
      if (rule.cssRules && stylesPlayerBar(rule.cssRules)) return true;
    }
    return false;
  };
  const shiftRules = (rules, px) => {
    for (const rule of rules) {
      // Media and import rules both carry a media list; style, container and supports rules do not.
      if (typeof rule.media?.mediaText === 'string') {
        if (!originalMediaText.has(rule)) originalMediaText.set(rule, rule.media.mediaText);
        const original = originalMediaText.get(rule);
        const next = px && !stylesPlayerBar(rule.cssRules ?? []) ? shiftMediaText(original, px) : original;
        if (rule.media.mediaText !== next) rule.media.mediaText = next;
      }
      const nested = rule.cssRules ?? rule.styleSheet?.cssRules;
      if (nested) shiftRules(nested, px);
    }
  };
  const applyPageShift = () => {
    for (const sheet of document.styleSheets) {
      try {
        shiftRules(sheet.cssRules, pageShift);
      } catch {
        // Sheets the page does not expose, such as cross-origin ones, cannot be shifted.
      }
    }
  };
  const measurePageShift = () => {
    const drawer = document.querySelector('.dn-side-drawer');
    const shift = dockedLayout && drawer ? Math.round(drawer.getBoundingClientRect().width) : 0;
    if (shift === pageShift) return;
    pageShift = shift;
    applyPageShift();
    document.documentElement.dataset.dnPageShift = String(shift);
    window.dispatchEvent(new Event('dn-page-shift'));
  };
  // Reads layout only when the docked state changes or the window resizes, so ordinary DOM mutations never force one.
  // Focused Play is a full-window view, so the page keeps its full-width layout while it is open, and until a drawer that dropped with it is gone.
  const syncDockedLayout = () => {
    const root = document.documentElement;
    const docked = root.classList.contains('dn-enhanced-player') &&
      root.classList.contains('dn-side-drawer-open') &&
      !root.classList.contains('dn-focused-page-full') && dockBreakpoint.matches;
    if (docked === dockedLayout) return;
    dockedLayout = docked;
    measurePageShift();
  };
  window.addEventListener('resize', () => {
    syncDockedLayout();
    measurePageShift();
  });
  const hasStyle = node => node.nodeName === 'STYLE' || node.querySelector?.('style') != null;
  const onDocumentMutations = records => {
    syncShellState();
    syncDockedLayout();
    if (!pageShift) return;
    // A style can arrive inside an added subtree, or have its text replaced in place.
    for (const record of records) {
      if (record.target.nodeName === 'STYLE' || [...record.addedNodes].some(hasStyle)) {
        applyPageShift();
        return;
      }
    }
  };
  // A link's rules exist only once it loads, and load does not bubble, so it is caught in the capture phase.
  document.addEventListener('load', event => {
    if (pageShift && event.target.nodeName === 'LINK') applyPageShift();
  }, true);
  // Tagging the drawer here instead of matching it with a structural pseudo-class avoids work Chromium
  // repeats on every DOM change under the drawer, which made the album carousel's arrow paging jitter.
  new MutationObserver(onDocumentMutations).observe(document, { childList: true, subtree: true });
  syncShellState();
  window.addEventListener('DOMContentLoaded', async () => {
    new MutationObserver(syncDockedLayout).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    syncDockedLayout();
    const backgroundPage = location.protocol === 'file:' &&
      /\/(?:launch|server-error)\.html$/.test(location.pathname);
    await webFrame.insertCSS(`
      #dn-prototype-titlebar {
        position: fixed; inset: 0 0 auto; height: 40px; z-index: 2147483647;
        display: flex; align-items: center; justify-content: center;
        background: #0b100d; color: #f5f5ee; border-bottom: 1px solid #39483d;
        box-sizing: border-box; user-select: none; -webkit-app-region: drag;
        font: 600 14px Arial, sans-serif;
      }
      #dn-prototype-titlebar button {
        display: flex; align-items: center; justify-content: center;
        height: 100%; padding: 0 16px; color: #f5f5ee; background: transparent;
        border: 0; box-sizing: border-box; cursor: pointer; -webkit-app-region: no-drag; font: inherit;
      }
      #dn-prototype-titlebar button:hover { background: #304337; }
      #dn-prototype-titlebar button[data-action="close"]:hover { background: #a93636; }
      #dn-prototype-titlebar button[hidden] { display: none; }
      #dn-prototype-titlebar svg { display: block; width: 20px; height: 20px; }
      #dn-prototype-titlebar .dn-prototype-actions {
        position: absolute; inset: 0 0 0 auto; display: flex; align-items: stretch;
      }
      html[data-theme="light"] #dn-prototype-titlebar:not(.dn-prototype-background) {
        background: #07331e;
      }
      #dn-prototype-titlebar.dn-prototype-background { background: transparent; border: 0; }
      #dn-prototype-backdrop {
        position: fixed; inset: 0; z-index: 2147483646;
        background: rgba(9, 14, 11, 0.76);
      }
      #dn-prototype-backdrop[hidden] { display: none; }
      #dn-focused-play {
        position: fixed; inset: 0 0 var(--dn-focused-bottom, 0px) 0; z-index: 55;
        display: flex; flex-direction: column; align-items: center;
        overflow: hidden; box-sizing: border-box;
        /* The art takes the height left after the fixed text lines (see the line heights below), so the overlay never scrolls. */
        --dn-focused-art: max(0px, min(calc(100vh - var(--dn-focused-bottom, 0px) - 264px), 56rem, 80vw));
        padding: calc(40px + 1rem) 2rem 1rem;
        background: transparent; color: var(--color-base-content, #f5f5ee); font: 400 14px Inter, Arial, sans-serif;
      }
      #dn-focused-play[hidden], #dn-focused-play img[hidden] { display: none; }
      #dn-focused-play .dn-focused-play__content {
        position: relative; z-index: 1;
        display: flex; flex: 1; min-height: 0; flex-direction: column; align-items: center; justify-content: center; gap: 0.5rem;
        max-width: min(80vw, 44rem); text-align: center;
      }
      #dn-focused-play img {
        flex: none; width: var(--dn-focused-art); max-width: 80vw; aspect-ratio: 1; object-fit: cover;
        border-radius: 0.25rem; box-shadow: 0 1rem 3rem rgba(0, 0, 0, 0.4); margin-bottom: 1.5rem;
      }
      #dn-focused-play p { margin: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #dn-focused-play .dn-focused-play__title { font-size: 1.6rem; font-weight: 1000; line-height: 2rem; }
      #dn-focused-play .dn-focused-play__artist, #dn-focused-play .dn-focused-play__album { font-size: 1.2rem; line-height: 1.75rem; opacity: .72; }
      #dn-focused-play .dn-focused-play__link { color: inherit; cursor: pointer; text-decoration: none; }
      #dn-focused-play .dn-focused-play__link:hover { text-decoration: underline; }
      #dn-focused-play .dn-focused-play__link:focus-visible { outline: 3px solid #b7f35b; outline-offset: 3px; }
      #dn-focused-play .dn-focused-play__close {
        position: absolute; top: 10px; left: 10px; -webkit-app-region: no-drag;
        display: flex; align-items: center; justify-content: center; width: 2rem; height: 2rem;
        padding: 0; border: 0; border-radius: 0.25rem; background: transparent; color: inherit;
        font: inherit; font-size: 1.25rem; cursor: pointer;
        opacity: .35; transition: opacity 200ms ease;
      }
      #dn-focused-play:hover .dn-focused-play__close, #dn-focused-play .dn-focused-play__close:focus-visible { opacity: 1; }
      #dn-focused-play .dn-focused-play__close:hover { background: rgba(245, 245, 238, 0.12); }
      #dn-focused-play .dn-focused-play__close svg { display: block; width: 1.25rem; height: 1.25rem; }
      #dn-focused-play::before {
        content: ''; position: absolute; top: 0; left: 0; right: 0; height: 40px; -webkit-app-region: drag;
      }
      @keyframes dn-focused-play-rise { from { transform: translateY(100vh); } to { transform: none; } }
      @keyframes dn-focused-play-reveal { from { clip-path: inset(100% 0 0 0); } to { clip-path: inset(0 0 0 0); } }
      #dn-focused-play:not([hidden]) { animation: dn-focused-play-rise 600ms cubic-bezier(.2, .8, .2, 1) both; }
      #dn-focused-play-backdrop:not([hidden]) { animation: dn-focused-play-reveal 600ms cubic-bezier(.2, .8, .2, 1) both; }
      @media (prefers-reduced-motion: reduce) {
        #dn-focused-play:not([hidden]), #dn-focused-play-backdrop:not([hidden]) { animation: none; }
      }
      @keyframes dn-focused-play-drop { from { transform: translateY(0); } to { transform: translateY(100vh); } }
      @keyframes dn-focused-play-hide { from { clip-path: inset(0 0 0 0); } to { clip-path: inset(100% 0 0 0); } }
      #dn-focused-play[data-closing] { animation: dn-focused-play-drop 600ms cubic-bezier(.2, .8, .2, 1) both; }
      #dn-focused-play-backdrop[data-closing] { animation: dn-focused-play-hide 600ms cubic-bezier(.2, .8, .2, 1) both; }
      #dn-focused-play-backdrop {
        position: fixed; inset: 0 0 var(--dn-focused-bottom, 0px) 0; z-index: 54;
        overflow: hidden; pointer-events: none; background: var(--color-base-100, #090e0b);
      }
      #dn-focused-play-backdrop[hidden], #dn-focused-play-backdrop img[hidden] { display: none; }
      #dn-focused-play-backdrop img {
        position: absolute; left: -20%; top: -20%; width: 140%; height: 140%; max-width: none;
        object-fit: cover; filter: blur(30px);
      }
      #dn-focused-play-backdrop::after {
        content: ''; position: absolute; inset: 0;
        background: color-mix(in srgb, var(--color-base-100, #090e0b) 55%, transparent);
      }
      /* The titlebar sits beneath the Focused Play backdrop and overlay, so the sliding overlay covers it. Its drag region stays active while open. */
      html.dn-focused-play-open #dn-prototype-titlebar { z-index: 53; }
      /* The service shell isolates its stacking, which traps the Enhanced Player bar beneath the overlay. Dropping that isolation only while open lets the bar's z-index compete with the overlay. */
      html.dn-focused-play-open .droppedneedle-app-shell { isolation: auto; }
      html.dn-focused-play-open { overflow: hidden !important; }
      html.dn-focused-play-open #dn-desktop-overlay-scrollbar { display: none !important; }
      @keyframes dn-focused-drawer-in { from { opacity: 0; } to { opacity: 1; } }
      /* With Focused Play open, the side drawer floats over the overlay without a panel, inset by the same 0.75rem gap
         below the titlebar, from the right edge, and above the player bar. The artwork makes room for it on the left. */
      html.dn-focused-play-open.dn-side-drawer-open .dn-side-drawer,
      html.dn-focused-play-open.dn-side-drawer-open.dn-enhanced-player .dn-side-drawer {
        z-index: 56 !important;
        top: calc(40px + 0.75rem) !important;
        translate: none !important;
        right: 0.75rem !important;
        bottom: calc(var(--dn-focused-bottom, 0px) + 0.75rem) !important;
        width: calc(var(--dn-dock-width, min(28rem, 100vw)) + var(--dn-focused-pad) - 0.75rem) !important;
        height: auto !important;
        padding: 0 calc(var(--dn-focused-pad) - 0.75rem) 2rem 0 !important;
        box-sizing: border-box !important;
        background: transparent !important;
        border: 0 !important;
        box-shadow: none !important;
        animation: dn-focused-drawer-in 400ms cubic-bezier(.2, .8, .2, 1) both;
      }
      html.dn-focused-play-open.dn-side-drawer-open:not(.dn-focused-drawer-exit) .dn-side-drawer {
        transform: none !important;
      }
      /* On close the drawer drops with the overlay. Lifting the transform override here lets the drop move it; the service's slide-out is replaced in startFocusedPlayClose. While it drops it sits under the Enhanced Player bar (z-index 56). The art is padded clear of the drawer's column, so sharing the overlay's 55 does not show. */
      html.dn-focused-play-open.dn-side-drawer-open.dn-focused-drawer-exit .dn-side-drawer {
        z-index: 55 !important;
        animation: dn-focused-play-drop 600ms cubic-bezier(.2, .8, .2, 1) both;
      }
      html.dn-focused-play-open.dn-side-drawer-open .dn-side-drawer > * {
        background: transparent !important;
        box-shadow: none !important;
      }
      html.dn-focused-play-open.dn-side-drawer-open .dn-side-drawer__scrim { display: none !important; }
      /* One gap drives the left edge, the art's gap to the drawer and the drawer's right padding. It grows with the window so the art stays smaller and airier, and only drops to the 2rem minimum on narrow windows. The art narrows to fill what the gaps leave. */
      html.dn-focused-play-open.dn-side-drawer-open {
        --dn-focused-pad: clamp(2rem, 5vw, 5rem);
      }
      /* The art keeps its centred layout through the rise, so the drawer's state does not move it. It makes room for the drawer once the rise has settled. */
      html.dn-focused-play-open.dn-side-drawer-open.dn-focused-play-settled #dn-focused-play {
        padding-left: var(--dn-focused-pad);
        padding-right: calc(var(--dn-dock-width, min(28rem, 100vw)) + 2 * var(--dn-focused-pad));
        transition: padding 400ms cubic-bezier(.2, .8, .2, 1);
      }
      html.dn-focused-play-open.dn-side-drawer-open.dn-focused-play-settled #dn-focused-play img {
        width: min(var(--dn-focused-art), calc(100vw - var(--dn-dock-width, min(28rem, 100vw)) - 3 * var(--dn-focused-pad)));
        object-fit: cover;
        transition: width 400ms cubic-bezier(.2, .8, .2, 1);
      }

      .dn-side-drawer {
        top: calc(40px + 0.75rem) !important;
      }
      .dn-main-drawer {
        padding-top: 40px !important;
      }
      .dn-main-drawer > .drawer-side {
        top: 40px !important;
        height: calc(100dvh - 40px) !important;
      }
      .dn-main-drawer > .drawer-side > [data-part="sidebar"] {
        height: calc(100dvh - 40px) !important;
      }
      .dn-main-drawer > .drawer-content > .droppedneedle-topbar {
        top: 40px !important;
      }
      .dn-main-drawer > .drawer-content:not(.droppedneedle-pane-mode) > .droppedneedle-main-content {
        min-height: calc(100dvh - 4rem - var(--ms-safe-top, 0px) - 40px);
      }
      @media (min-width: 1024px) {
        .dn-main-drawer > .drawer-content.droppedneedle-pane-mode {
          height: calc(100dvh - 40px) !important;
        }
        .dn-main-drawer > .drawer-content.droppedneedle-pane-mode > .droppedneedle-topbar {
          top: 0 !important;
        }
      }
      @media (min-width: ${dockMinWindowWidth}px) {
        /* Docked: the drawer is a solid column from the titlebar down to the top edge of the enhanced
           player bar, beside the page instead of over it, so the page keeps its scroll and clicks. The bar
           top is its bottom offset plus its own height; --ms-player-clearance would add the tabs height the
           static bar does not render, leaving a gap. Only the enhanced player sets dn-enhanced-player (remote
           preload), which also defines --dn-static-bar-height, so the dock follows the preference live and
           the overlay returns when it is off. One width drives the drawer, the page column and the overlay
           scrollbar, which sits at the page's edge beside the drawer. */
        html.dn-enhanced-player.dn-side-drawer-open {
          --dn-dock-width: min(28rem, 100vw - var(--dn-video-beside, 0px));
        }
        html.dn-enhanced-player.dn-side-drawer-open .dn-main-drawer > .drawer-content {
          margin-right: var(--dn-dock-width);
        }
        /* Focused Play is its own view, so the page underneath stays full width while it is open, and until the drawer that dropped with it is removed. */
        html.dn-enhanced-player.dn-side-drawer-open.dn-focused-page-full .dn-main-drawer > .drawer-content {
          margin-right: 0;
        }
        html.dn-enhanced-player.dn-side-drawer-open .dn-side-drawer {
          top: 40px !important;
          right: 0 !important;
          bottom: calc(var(--ms-bottom-nav-offset, 0px) + var(--dn-static-bar-height, 0px)) !important;
          width: var(--dn-dock-width) !important;
          border-top: 0 !important;
          border-bottom: 0 !important;
          border-right: 0 !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
        html.dn-enhanced-player.dn-side-drawer-open #dn-desktop-overlay-scrollbar {
          right: calc(var(--dn-dock-width) + 3px) !important;
        }
        html.dn-enhanced-player.dn-side-drawer-open .dn-side-drawer__scrim {
          display: none;
        }
        html.dn-enhanced-player.dn-side-drawer-open body.overflow-hidden {
          overflow: visible;
        }
      }
    `);
    backdrop = document.createElement('div');
    backdrop.id = 'dn-prototype-backdrop';
    backdrop.hidden = !settingsOpen;
    document.documentElement.append(backdrop);
    const bar = document.createElement('header');
    bar.id = 'dn-prototype-titlebar';
    if (backgroundPage) bar.className = 'dn-prototype-background';
    const title = document.createElement('span');
    title.textContent = 'DroppedNeedle Desktop';
    title.hidden = backgroundPage;
    bar.append(title);
    const actions = document.createElement('div');
    actions.className = 'dn-prototype-actions';
    for (const [label, action] of [['', 'settings'], ['−', 'minimize'], ['□', 'maximize'], ['×', 'close']]) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.action = action;
      button.setAttribute('aria-label', action === 'settings' ? 'Open desktop settings' : action);
      button.title = action === 'settings' ? 'Open desktop settings' : action;
      if (action === 'settings') {
        button.hidden = backgroundPage;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        /*
         * Lucide SlidersHorizontal icon, ISC License, Copyright (c) 2026 Lucide Icons and Contributors.
         * Permission to use, copy, modify, and/or distribute this software for any
         * purpose with or without fee is hereby granted, provided that the above
         * copyright notice and this permission notice appear in all copies.
         * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
         * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
         * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
         * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
         * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
         * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
         * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
         */
        for (const d of [
          'M10 5H3', 'M12 19H3', 'M14 3v4', 'M16 17v4', 'M21 12h-9',
          'M21 19h-5', 'M21 5h-7', 'M8 10v4', 'M8 12H3'
        ]) {
          const path = document.createElementNS(svg.namespaceURI, 'path');
          path.setAttribute('d', d);
          svg.append(path);
        }
        button.append(svg);
      }
      button.addEventListener('click', event => {
        if (event.isTrusted) ipcRenderer.send('primary-window-action', action);
      });
      actions.append(button);
    }
    bar.append(actions);
    document.documentElement.append(bar);
    focusedPlay = document.createElement('section');
    focusedPlay.id = 'dn-focused-play';
    focusedPlay.setAttribute('aria-label', 'Focused Play');
    focusedPlay.hidden = true;
    focusedPlay.addEventListener('animationend', event => {
      if (event.target !== focusedPlay) return;
      if (focusedPlay.hasAttribute('data-closing')) finishFocusedPlayClose();
      else if (event.animationName === 'dn-focused-play-rise') document.documentElement.classList.add('dn-focused-play-settled');
    });
    focusedPlayClose = document.createElement('button');
    focusedPlayClose.type = 'button';
    focusedPlayClose.className = 'dn-focused-play__close';
    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chevron.setAttribute('viewBox', '0 0 24 24');
    chevron.setAttribute('fill', 'none');
    chevron.setAttribute('stroke', 'currentColor');
    chevron.setAttribute('stroke-width', '2');
    chevron.setAttribute('stroke-linecap', 'round');
    chevron.setAttribute('stroke-linejoin', 'round');
    chevron.setAttribute('aria-hidden', 'true');
    const chevronPath = document.createElementNS(chevron.namespaceURI, 'path');
    chevronPath.setAttribute('d', 'm6 9 6 6 6-6');
    chevron.append(chevronPath);
    focusedPlayClose.append(chevron);
    focusedPlayClose.setAttribute('aria-label', 'Close Focused Play');
    focusedPlayClose.title = 'Close Focused Play';
    focusedPlayClose.addEventListener('click', event => {
      if (event.isTrusted) ipcRenderer.send('focused-play-close');
    });
    const focusedPlayContent = document.createElement('div');
    focusedPlayContent.className = 'dn-focused-play__content';
    focusedPlayArtwork = document.createElement('img');
    focusedPlayArtwork.alt = '';
    focusedPlayTitle = document.createElement('p');
    focusedPlayTitle.className = 'dn-focused-play__title';
    focusedPlayArtist = document.createElement('p');
    focusedPlayArtist.className = 'dn-focused-play__artist';
    focusedPlayAlbum = document.createElement('p');
    focusedPlayAlbum.className = 'dn-focused-play__album';
    focusedPlayArtistLink = createFocusedPlayLink();
    focusedPlayAlbumLink = createFocusedPlayLink();
    focusedPlayContent.append(focusedPlayArtwork, focusedPlayTitle, focusedPlayArtist, focusedPlayAlbum);
    focusedPlay.append(focusedPlayClose, focusedPlayContent);
    focusedPlayBackdrop = document.createElement('div');
    focusedPlayBackdrop.id = 'dn-focused-play-backdrop';
    focusedPlayBackdrop.setAttribute('aria-hidden', 'true');
    focusedPlayBackdrop.hidden = true;
    focusedPlayBackdropArt = document.createElement('img');
    focusedPlayBackdropArt.alt = '';
    focusedPlayBackdrop.append(focusedPlayBackdropArt);
    document.documentElement.append(focusedPlayBackdrop);
    document.documentElement.append(focusedPlay);
    ipcRenderer.invoke('focused-play-state').then(renderFocusedPlay).catch(() => {});
  });
}
