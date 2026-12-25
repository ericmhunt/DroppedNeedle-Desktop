const { ipcRenderer, webFrame } = require('electron');

if (ipcRenderer.sendSync('primary-shell-preload-authorized')) {
  let settingsOpen = false;
  let backdrop;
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
  const syncDockedLayout = () => {
    const root = document.documentElement;
    const docked = root.classList.contains('dn-enhanced-player') &&
      root.classList.contains('dn-side-drawer-open') && dockBreakpoint.matches;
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
  });
}
