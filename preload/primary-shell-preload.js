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
  // Tagging the drawer here instead of matching it with a structural pseudo-class avoids work Chromium
  // repeats on every DOM change under the drawer, which made the album carousel's arrow paging jitter.
  new MutationObserver(markMainDrawer).observe(document, { childList: true, subtree: true });
  markMainDrawer();
  window.addEventListener('DOMContentLoaded', async () => {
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
