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

// The static bar pins the service's own player (data-part="player-bar") to the bottom of
// the window. Its CSS is inserted through webFrame rather than a <style> element: the remote
// service's Content-Security-Policy blocks injected style elements, but not webFrame.insertCSS.
// It is inserted synchronously while the preload runs, before the service renders, so the
// floating layout never paints. The service already pads the page, the sidebar footer and the
// toasts by --ms-player-clearance whenever its player is visible, so that variable is redefined
// to the bar plus its tabs rather than adding separate offsets. The bar's height matches the
// floating player's own box at each breakpoint (--ms-player-height less 1.5rem on desktop, less
// .75rem below 768px where the service's bottom nav sits under it), so its contents are unchanged.
// Below 768px it rests on the bottom nav (--ms-bottom-nav-offset), which otherwise covers it.
// The overlay scrollbar is kept above the bar only while a signed-in service shell shows it.
// The :root prefix keeps these selectors ahead of the service's own player rules. One rule set
// styles both the service's player and the stand-in, so a layout change is made in one place.
// The source pill is sized by its text, which the stand-in's dashes do not fill. Its minimum width
// holds the tools cluster in the same place in both states; the value is the playing snapshot's width
// at the default root size, so rem keeps it scaled with it.
const playerBarScope = ':root :is([data-part="player-bar"], [data-dn-empty-player], [data-dn-live-player])';
const staticPlayerBarCss = `
    /* Visually removed without display:none, so the card stays laid out and in the viewport and the service still activates its player. */
    :root[data-dn-listening-room] [data-dn-listening-room-card] {
      position: absolute !important; top: auto !important; bottom: auto !important; left: auto !important; right: auto !important;
      transform: none !important; translate: none !important;
      width: 1px !important; height: 1px !important; min-width: 0 !important; max-width: none !important;
      margin: 0 !important; padding: 0 !important; border: 0 !important;
      overflow: hidden !important; opacity: 0 !important; visibility: hidden !important; pointer-events: none !important;
    }
    :root[data-dn-listening-room] [data-dn-listening-room-sound] { display: none !important; }
    :root[data-dn-listening-room] [data-dn-listening-room-sound] ~ span { display: none !important; }
    :root[data-dn-listening-room] [data-dn-listening-room-colour] { display: none !important; }
    /* The platter is 90% of the stage width from its left edge, so the knob row spans that same box to sit centred under it. */
    @container deck (min-width: 34rem) and (max-width: 53.99rem) {
      :root[data-dn-listening-room] .dn-deck__controls { grid-template-columns: minmax(0, 1fr); }
    }
    /* From 54rem the service puts Bass and Treble beside Volume; the Listening Room stacks all three in one column at one size. */
    @container deck (min-width: 54rem) {
      :root[data-dn-listening-room] .dn-deck__knobs { flex: 1; flex-direction: column; justify-content: center; align-items: center; }
      :root[data-dn-listening-room] .dn-deck__tone { display: contents; }
      :root[data-dn-listening-room] .dn-deck__knobs .dn-knob { --knob-size: 7rem !important; }
    }
    /* Below 54rem Bass and Treble would otherwise copy Volume's size, which the service changes by breakpoint; one size keeps the stack consistent. */
    @container deck (max-width: 53.99rem) {
      :root[data-dn-listening-room] .dn-deck__knobs {
        width: calc(min(100%, 34rem) * .9);
        margin-left: calc((100% - min(100%, 34rem)) / 2);
      }
    }
    @container deck (max-width: 53.99rem) {
      :root[data-dn-listening-room] .dn-deck__knobs .dn-knob { --knob-size: 7rem !important; }
    }
    /* The service widens the Crate and Search column only from 96rem; from 75rem the Listening Room uses that wider track so its cards fill it. */
    @media (min-width: 75rem) {
      :root[data-dn-listening-room] .grid:has(> .min-w-0.self-start + .flex.flex-col.gap-4) { grid-template-columns: minmax(0, 1fr) 24rem; }
    }

    :root {
      --dn-static-bar-height: calc(var(--ms-player-height) - 1.5rem);
      --ms-player-clearance: calc(var(--dn-static-bar-height) + var(--ms-player-tabs-height)) !important;
    }
    @media (max-width: 767.98px) {
      :root { --dn-static-bar-height: calc(var(--ms-player-height) - .75rem); }
    }
    ${playerBarScope} {
      position: fixed !important; top: auto !important;
      left: 0 !important; right: 0 !important; bottom: var(--ms-bottom-nav-offset) !important;
      transform: none !important; translate: none !important;
      width: auto !important; max-width: none !important;
      height: var(--dn-static-bar-height) !important;
      margin: 0 !important; border-radius: 0 !important;
      border-left: 0 !important; border-right: 0 !important; border-bottom: 0 !important;
      box-shadow: none !important; outline: 0 !important;
      z-index: 56; border-top: 1px solid var(--dn-line); background: var(--color-base-200);
    }
    /* With its blocks moved into the shell, the service's bar is kept in the viewport but invisible, as the card is above. */
    :root [data-part="player-bar"][data-dn-player-husk] {
      position: absolute !important; top: 0 !important; bottom: auto !important;
      width: 1px !important; height: 1px !important; overflow: hidden !important;
      opacity: 0 !important; pointer-events: none !important;
    }
    :root [data-part="player-bar"] button[aria-label="Close player"] {
      display: none !important;
    }
    ${playerBarScope} .dn-player__now .flex-wrap {
      display: none !important;
    }
    ${playerBarScope} [data-dn-scrobble-hidden] {
      display: none !important;
    }
    :root [data-part="player-bar-now"] button[aria-label*="avourite" i],
    :root [data-part="player-bar-controls"] button[aria-label*="avourite" i] {
      display: none !important;
    }

    ${playerBarScope} .dn-player__grid {
      display: grid; height: 100%; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      align-items: center; gap: .75rem; padding: 0 .5rem;
    }
    ${playerBarScope} .dn-player__now { grid-column: 1; display: flex; min-width: 0; align-items: center; gap: .75rem; visibility: visible !important; opacity: 1 !important; }
    ${playerBarScope} .dn-player__now > .min-w-0 { display: block !important; visibility: visible !important; opacity: 1 !important; }
    ${playerBarScope} .dn-player__now > .min-w-0 > p { display: block !important; visibility: visible !important; opacity: 1 !important; }
    ${playerBarScope} .dn-player__now > .min-w-0 > p:nth-of-type(2) { display: flex !important; flex-direction: column; }
    ${playerBarScope} .dn-player__now > .min-w-0 > p:nth-of-type(2) > a { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    ${playerBarScope} .dn-player__now > .min-w-0 > p:nth-of-type(2) > a:first-of-type { order: 1; }
    ${playerBarScope} .dn-player__link[href]:hover { text-decoration: underline; }
    ${playerBarScope} .dn-player__now > .min-w-0 > p:nth-of-type(2) > span[aria-hidden="true"] { display: none; }
    :root [data-dn-live-player] .dn-player__genre { display: none !important; }
    :root [data-part="player-bar-now"] .dn-player__mono {
      display: none !important;
    }
    ${playerBarScope} .dn-player__now .dn-player__cover { width: 3.25rem; height: 3.25rem; flex-shrink: 0; }
    :root [data-dn-empty-player] .dn-player__cover:not([data-dn-cover-art]) { border: 1px solid var(--dn-edge); background: var(--color-base-300); }
    :root [data-dn-empty-player] .dn-player__cover[data-dn-cover-art] [data-testid="cover-placeholder"] { display: none; }
    :root [data-dn-empty-player][data-dn-art-pending] { opacity: 0 !important; pointer-events: none !important; }
    :root [data-dn-empty-player] [data-testid="cover-placeholder"] { color: var(--color-base-content) !important; opacity: .72; }
    ${playerBarScope} .dn-player__mono {
      font-family: var(--font-mono); font-size: .6875rem; font-weight: 600; letter-spacing: .14em;
      text-transform: uppercase; color: var(--dn-muted);
    }
    ${playerBarScope} .dn-player__transport { grid-column: 2; display: flex; flex-direction: column; align-items: center; gap: .25rem; }
    ${playerBarScope} .dn-player__transport > div:first-child {
      width: 100%; justify-content: center;
    }
    ${playerBarScope} .dn-player__time {
      width: 2.75rem; flex-shrink: 0; font-family: var(--font-mono); font-size: .75rem;
      font-variant-numeric: tabular-nums; color: var(--dn-muted);
    }
    ${playerBarScope} .dn-player__tools { grid-column: 3; display: none; }
    ${playerBarScope} .dn-player__tools input[aria-label="Volume"] { width: 5rem; }
    ${playerBarScope} .dn-player__volume-head { display: none; }
    ${playerBarScope} .dn-player__rule { width: 1px; height: 2.5rem; background: var(--dn-line); }
    ${playerBarScope} .dn-player__tools .items-baseline.justify-between { gap: .5rem; }
    ${playerBarScope} .dn-player__source {
      display: none !important;
    }
    ${playerBarScope} .dn-player__now :is([role="group"][aria-label^="Track rating"], :has(> button:is([aria-label="1 star"], [aria-label="2 stars"], [aria-label="3 stars"], [aria-label="4 stars"], [aria-label="5 stars"]))) {
      display: none !important;
    }
    ${playerBarScope} [data-dn-static-menu] {
      display: none;
    }
    ${playerBarScope} [data-dn-volume-divider-hidden] {
      display: none !important;
    }
    ${playerBarScope} [data-dn-skip-rating] > :not(button) {
      left: 50% !important; right: auto !important; translate: -50% 0 !important;
    }

    [data-dn-static-menu-popover] {
      position: fixed; z-index: 57; min-width: 10rem;
      display: flex; flex-direction: column; gap: .125rem; padding: .25rem;
      border: 1px solid var(--dn-edge); border-radius: .5rem;
      background: var(--color-base-200); box-shadow: 0 .5rem 1.25rem rgba(0,0,0,.28);
    }
    [data-dn-static-menu-popover][hidden] { display: none !important; }
    [data-dn-static-menu-item] {
      display: flex; align-items: center; gap: .625rem; width: 100%; min-height: 2.25rem;
      padding: 0 .625rem; border-radius: .375rem;
      font-size: .8125rem; font-weight: 600; text-align: left; white-space: nowrap;
      color: var(--color-base-content);
    }
    [data-dn-static-menu-item]:hover:not(:disabled) { background: var(--color-base-300); }
    [data-dn-static-menu-item]:disabled { opacity: .5; }
    [data-dn-static-menu-item] svg { width: 1rem; height: 1rem; flex-shrink: 0; }
    [data-dn-static-menu-item][aria-checked="true"] { color: var(--color-primary); }
    [data-dn-static-menu-item] [data-dn-menu-count] { margin-left: auto; font-family: var(--font-mono); font-size: .6875rem; color: var(--dn-muted); }

    [data-dn-static-ratings-popover] {
      position: fixed; z-index: 57;
      display: flex; gap: .125rem; padding: .25rem;
      border: 1px solid var(--dn-edge); border-radius: .5rem;
      background: var(--color-base-200); box-shadow: 0 .5rem 1.25rem rgba(0,0,0,.28);
    }
    [data-dn-static-ratings-popover][hidden] { display: none !important; }
    [data-dn-static-rating-item] {
      display: inline-flex; align-items: center; justify-content: center; width: 2.25rem; height: 2.25rem;
      border-radius: .375rem; color: var(--color-base-content);
    }
    [data-dn-static-rating-item]:hover:not(:disabled) { background: var(--color-base-300); }
    [data-dn-static-rating-item]:disabled { opacity: .5; }
    [data-dn-static-rating-item] svg { width: 1.125rem; height: 1.125rem; flex-shrink: 0; }
    [data-dn-static-rating-item][aria-pressed="true"],
    [data-dn-static-ratings][aria-label^="Ratings:"] { color: var(--color-warning, #f4bc65); }

    [data-dn-static-ratings-count] {
      position: absolute; top: -.25rem; right: -.25rem; pointer-events: none;
      min-width: 1rem; height: 1rem; padding: 0 .25rem; border-radius: 999px;
      display: inline-flex; align-items: center; justify-content: center;
      background: var(--color-primary); color: var(--color-primary-content);
      font-size: .625rem; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums;
    }

    [data-dn-queue-count] {
      position: absolute; top: -.4375rem; right: -.4375rem; pointer-events: none;
      display: grid; min-width: 1.25rem; height: 1.25rem; place-items: center; padding: 0 .3125rem;
      border: 1px solid var(--dn-action-edge, var(--color-primary)); border-radius: 999px;
      background: var(--dn-action, var(--color-primary)); color: var(--dn-action-content, var(--color-primary-content));
      font-family: var(--font-mono); font-size: .6875rem; font-weight: 700;
    }
    [data-dn-queue-count][data-dn-on] { border-color: var(--dn-title); background: var(--color-base-200); color: var(--dn-title); }

    [data-dn-eq-dot] {
      position: absolute; top: .375rem; right: .375rem; pointer-events: none;
      width: .4375rem; height: .4375rem; border-radius: 999px; background: var(--dn-title);
    }

    [data-dn-static-details-popover] {
      position: fixed; z-index: 57; width: max-content; min-width: 12rem; max-width: calc(100vw - 1rem);
      white-space: nowrap;
      font-size: .75rem; line-height: 1rem;
      padding: .5rem .625rem; border: 1px solid var(--dn-edge); border-radius: .5rem;
      background: var(--color-base-200); box-shadow: 0 .5rem 1.25rem rgba(0,0,0,.28);
    }
    [data-dn-static-details-popover][hidden] { display: none !important; }
    [data-dn-static-details-popover] [data-dn-details-row] {
      display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 1rem;
      min-height: 1.5rem;
    }
    [data-dn-static-details-popover] strong { font-size: .75rem; font-weight: 600; text-align: right; white-space: nowrap; }
    [data-dn-details-source], [data-dn-details-tracking] {
      display: inline-flex; align-items: center; justify-content: flex-end; gap: .375rem;
    }
    [data-dn-source-icon] { display: inline-flex; align-items: center; }
    [data-dn-source-icon] svg { width: 1rem; height: 1rem; flex-shrink: 0; }
    [data-dn-source-icon] svg, [data-dn-scrobble-confirmed] svg, [data-dn-scrobble-tracked] svg {
      width: 1rem; height: 1rem; flex-shrink: 0;
    }
    [data-dn-scrobble-confirmed], [data-dn-scrobble-tracked] {
      display: inline-flex; align-items: center; justify-content: flex-end; gap: .375rem;
    }
    [data-dn-scrobble-tracked] { color: var(--color-success, #4ade80); }
    [data-dn-static-details-popover] [data-dn-details-row] + [data-dn-details-row] {
      margin-top: .5rem; padding-top: .5rem; border-top: 1px solid var(--dn-line);
    }
    ${playerBarScope} .dn-player__source-name { color: var(--color-base-content); }
    ${playerBarScope} .dn-range {
      --fill: 0%; height: 1.25rem; appearance: none; background: transparent; cursor: pointer;
    }
    ${playerBarScope} .dn-range::-webkit-slider-runnable-track {
      height: 4px; border-radius: 2px;
      background: linear-gradient(to right, var(--dn-title) var(--fill), var(--dn-line) var(--fill));
    }
    ${playerBarScope} .dn-range::-moz-range-track { height: 4px; border-radius: 2px; background: var(--dn-line); }
    ${playerBarScope} .dn-range::-moz-range-progress { height: 4px; border-radius: 2px; background: var(--dn-title); }
    ${playerBarScope} .dn-range::-webkit-slider-thumb {
      width: 14px; height: 14px; margin-top: -5px; appearance: none;
      border: 2px solid var(--dn-action-edge); border-radius: 999px;
      background: var(--dn-action); box-shadow: 0 0 0 3px var(--color-base-200);
    }
    ${playerBarScope} .dn-range::-moz-range-thumb {
      width: 10px; height: 10px; border: 2px solid var(--dn-action-edge); border-radius: 999px;
      background: var(--dn-action); box-shadow: 0 0 0 3px var(--color-base-200);
    }

    @media (forced-colors: active) {
      ${playerBarScope} .dn-range { forced-color-adjust: none; }
      ${playerBarScope} .dn-range::-webkit-slider-runnable-track {
        background: linear-gradient(to right, Highlight var(--fill), CanvasText var(--fill));
      }
      ${playerBarScope} .dn-range::-webkit-slider-thumb { border-color: Canvas; background: Highlight; }
    }
    @media (min-width: 640px) {
      ${playerBarScope} .dn-player__grid { gap: 1.25rem; padding: 0 .75rem; }
      ${playerBarScope} .dn-player__transport { width: clamp(15rem, 34vw, 30rem); }
    }
    @media (min-width: 768px) {
      ${playerBarScope} .dn-player__transport > div:first-child {
        box-sizing: border-box; padding-right: 2.5rem;
      }
      ${playerBarScope} .dn-player__now .dn-player__cover { width: 4.5rem; height: 4.5rem; }
      ${playerBarScope} .dn-player__transport { width: clamp(12rem, 26vw, 30rem); }
      ${playerBarScope} .dn-player__tools { display: flex; flex-direction: row; flex-wrap: nowrap; align-items: center; justify-content: flex-end; gap: .75rem; }
    }
    @media (min-width: 768px) and (max-width: 1023.98px) {
      ${playerBarScope} [data-dn-static-menu] { display: inline-flex; }
      ${playerBarScope} .dn-player__tools > div > button:is([aria-label*="queue" i], [aria-label*="lyrics" i], [aria-label*="sound" i]),
      ${playerBarScope} .dn-player__tools > div > span:has(> button:is([aria-label*="queue" i], [aria-label*="lyrics" i], [aria-label*="sound" i])) {
        display: none !important;
      }
      ${playerBarScope} .dn-player__source { padding: 0 .5rem; }
      ${playerBarScope} .dn-player__source-name {
        position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
      }
    }
    @media (min-width: 768px) and (max-width: 1279.98px) {
      ${playerBarScope} .dn-player__rule { display: none; }
      ${playerBarScope} .dn-player__tool-buttons { gap: .25rem; }
      ${playerBarScope} [data-dn-empty-buttons] { gap: .125rem; }
    }
    @media (min-width: 1024px) {
      ${playerBarScope} .dn-player__tools { gap: 1rem; }
      ${playerBarScope} .dn-player__tools input[aria-label="Volume"] { width: 7rem; }
      ${playerBarScope} .dn-player__source { min-width: 8rem; }
    }
    @media (min-width: 1280px) {
      ${playerBarScope} [data-dn-empty-buttons] { gap: clamp(.25rem, -2.75rem + 3.75vw, .625rem); }
      ${playerBarScope} .dn-player__tools { gap: 1.25rem; }
      ${playerBarScope} .dn-player__volume-head { display: flex; }
    }

`;
let playerBarPreferenceEnabled = ipcRenderer.sendSync('primary-player-bar-preference-sync') === true;
let staticPlayerBarCssKey = null;

let playerBarVisible = false;
let refreshOverlayScrollbar = () => {};

function isAuthenticatedServiceShell() {
  return Boolean(document.querySelector('[data-part="sidebar"]') &&
    ['dark', 'light', 'midnight'].includes(document.documentElement.dataset.theme));
}

// The shell's docked side drawer is gated on this class, so it tracks the preference without its own IPC.
function syncEnhancedPlayerRootClass() {
  document.documentElement?.classList.toggle('dn-enhanced-player', playerBarPreferenceEnabled);
}

function applyStaticPlayerBarCss() {
  if (playerBarPreferenceEnabled && staticPlayerBarCssKey === null) {
    staticPlayerBarCssKey = webFrame.insertCSS(staticPlayerBarCss);
  } else if (!playerBarPreferenceEnabled && staticPlayerBarCssKey !== null) {
    webFrame.removeInsertedCSS(staticPlayerBarCssKey);
    staticPlayerBarCssKey = null;
  }
  syncEnhancedPlayerRootClass();
}

applyStaticPlayerBarCss();
// The Turntable's own Sound (EQ) button is hidden in every mode. The player bar's Sound control still opens the EQ.
webFrame.insertCSS('.dn-deck__eq { display: none !important; }');
ipcRenderer.on('primary-player-bar-preference', (_event, enabled) => {
  playerBarPreferenceEnabled = enabled === true;
  applyStaticPlayerBarCss();
  syncPlayerBar();
});
// Focused Play cannot route the page itself, so it clicks the link the service already renders for that name:
// the deck while the Listening Room card is shown, otherwise the service player bar.
ipcRenderer.on('focused-play-navigate', (_event, href) => {
  const card = document.querySelector('[data-dn-listening-room-card]');
  const links = card
    ? card.querySelectorAll('.dn-deck__artist a.dn-deck__link[href]')
    : document.querySelectorAll(livePlayerLinkSelector);
  [...links].find(link => link.getAttribute('href') === href)?.click();
});

// With nothing queued the service unmounts its player, so a stand-in takes its place. Its markup
// and classes mirror the real player bar minus the tabs and phone-only pieces, so the scoped CSS
// above reproduces the same layout. The service's own Svelte-scoped rules need a component hash
// the stand-in lacks, which is why that CSS is repeated under [data-dn-empty-player]. Playback,
// every control starts native disabled, so the service dims it as it does with no track. Listening Room enables them
// from the hidden card only while the card shows a track title: transport, Seek, Shuffle, Repeat, Queue, Lyrics and Sound are mirrored, and favourite, ratings and
// the More menu use the static helpers. Queue, Lyrics and Sound drive the service's own player drawer, as the real bar does. Skip by rating is not on the card and stays disabled. Seek is inert outside Listening Room. Volume mirrors the service's current value but is not wired to the service. Source and file type carry aria-disabled for
// assistive tech only. The stand-in sits on body, outside the service's Svelte tree, so the service
// never reconciles or removes it.
const emptyPlayerBarHtml = `
  <div class="dn-player__grid">
    <div class="dn-player__now" data-part="player-bar-now">
      <div class="relative overflow-hidden shrink-0 bg-base-200 rounded-sm sleeve-shadow dn-player__cover">
        <div aria-hidden="true" data-testid="cover-placeholder" class="pointer-events-none absolute inset-0 flex items-center justify-center text-(--color-cover-ink)">
          <svg viewBox="0 0 100 100" class="h-1/2 w-1/2 opacity-80" fill="none" stroke="currentColor">
            <circle cx="50" cy="50" r="46" stroke-width="5"></circle>
            <circle cx="50" cy="50" r="36" stroke-width="1.5" opacity="0.6"></circle>
            <circle cx="50" cy="50" r="29" stroke-width="1.5" opacity="0.6"></circle>
            <circle cx="50" cy="50" r="10" stroke-width="10"></circle>
          </svg>
        </div>
      </div>
      <div class="min-w-0">
        <p class="truncate text-[0.9375rem] leading-tight font-bold md:text-base">-</p>
        <p class="truncate text-xs text-muted md:text-[0.8125rem]"><a class="dn-player__link">-</a><span class="px-1" aria-hidden="true">·</span><a class="dn-player__link">-</a></p>
        <div class="mt-1 hidden items-center gap-1.5 sm:flex">
          <span class="inline-flex items-center -ml-1.5">
            <div role="group" aria-label="Track rating unavailable" class="inline-flex shrink-0 items-center hidden lg:inline-flex">
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="1 star" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="2 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="3 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="4 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="5 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
            </div>
          </span>

        </div>
      </div>
    </div>
    <div class="dn-player__transport" data-part="player-bar-controls">
      <div data-dn-empty-buttons class="flex items-center gap-1">
        <div class="relative hidden sm:block">
          <button type="button" aria-label="Skip by rating" title="Skip by rating" aria-pressed="false" data-dn-control="skip" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md rounded-full [&>svg]:size-5 btn-circle" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-list-filter size-4" aria-hidden="true"><path d="M2 5h20"></path><path d="M6 12h12"></path><path d="M9 19h6"></path></svg></button>
        </div>
        <button type="button" aria-pressed="false" aria-label="Toggle shuffle" title="Toggle shuffle" data-dn-control="shuffle" data-dn-mirror="shuffle" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle hidden sm:inline-flex" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-shuffle size-5" aria-hidden="true"><path d="m18 14 4 4-4 4"></path><path d="m18 2 4 4-4 4"></path><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"></path><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"></path><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"></path></svg></button>
        <button type="button" aria-label="Previous" title="Previous" data-part="button" data-dn-mirror="previous" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle [&_svg]:fill-current" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-skip-back size-5" aria-hidden="true"><path d="M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z"></path><path d="M3 20V4"></path></svg></button>
        <button type="button" aria-label="Play" title="Play" data-part="button" data-dn-mirror="play" class="btn dn-btn-action btn-lg btn-circle [&_svg]:fill-current" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-play size-6" aria-hidden="true"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"></path></svg></button>
        <button type="button" aria-label="Next" title="Next" data-part="button" data-dn-mirror="next" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle [&_svg]:fill-current" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-skip-forward size-5" aria-hidden="true"><path d="M21 4v16"></path><path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z"></path></svg></button>
        <button type="button" aria-pressed="false" aria-label="Repeat: off" title="Repeat: off" data-dn-control="repeat" data-dn-mirror="repeat" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle hidden sm:inline-flex" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-repeat size-5" aria-hidden="true"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg></button>

      </div>
      <div class="hidden w-full items-center gap-2.5 sm:flex">
        <span class="dn-player__time text-right">0:00</span>
        <input type="range" class="dn-range min-w-0 flex-1" min="0" max="1" value="0" step="any" aria-label="Seek" inert>
        <span class="dn-player__time">0:00</span>
      </div>
    </div>
    <div class="dn-player__tools">
      <div class="dn-player__tool-buttons flex items-center gap-2">
        <button type="button" aria-label="Favourite" title="Favourite" data-dn-static-favourite data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-heart size-5" aria-hidden="true"><path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"></path></svg>
        </button>
        <span class="relative inline-flex">
          <button type="button" aria-haspopup="dialog" aria-expanded="false" aria-label="Ratings" title="Ratings" data-dn-static-ratings data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-5" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
        </span>
        <span class="relative inline-flex">
          <button type="button" aria-pressed="false" aria-label="Toggle queue" title="Toggle queue" data-dn-mirror="queue" data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-list-music size-5" aria-hidden="true"><path d="M16 5H3"></path><path d="M11 12H3"></path><path d="M11 19H3"></path><path d="M21 16V5"></path><circle cx="18" cy="16" r="3"></circle></svg></button>
        </span>
        <button type="button" aria-pressed="false" aria-label="Toggle lyrics" title="Toggle lyrics" data-dn-mirror="lyrics" data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-file-text size-5" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"></path><path d="M14 2v5a1 1 0 0 0 1 1h5"></path><path d="M10 9H8"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg></button>
        <span class="relative inline-flex">
          <button type="button" aria-pressed="false" aria-label="Toggle sound" title="Toggle sound" data-dn-mirror="sound" data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-sliders-horizontal size-5" aria-hidden="true"><path d="M10 5H3"></path><path d="M12 19H3"></path><path d="M14 3v4"></path><path d="M16 17v4"></path><path d="M21 12h-9"></path><path d="M21 19h-5"></path><path d="M21 5h-7"></path><path d="M8 10v4"></path><path d="M8 12H3"></path></svg></button>
        </span>
        <button type="button" aria-label="More player options" title="More player options" aria-haspopup="menu" aria-expanded="false" data-dn-static-menu data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon size-5" aria-hidden="true"><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg></button>
      </div>
      <span class="dn-player__rule"></span>
      <div class="flex flex-col gap-1">
        <span class="dn-player__volume-head items-baseline justify-between" aria-hidden="true"><span class="text-xs font-semibold">Volume</span> <span class="dn-player__mono">100</span></span>
        <input type="range" class="dn-range w-20 lg:w-28" min="0" max="100" value="100" aria-label="Volume">
      </div>
      <span class="dn-player__rule"></span>
    </div>
  </div>
`;

// The service keeps its volume in localStorage under this key and starts its player from it. The stand-in reads the same
// key, so it opens at the saved level, and a change made with no service control is saved there for the next launch.
const serviceVolumeStorageKey = 'droppedneedle_player_volume';
const serviceDefaultVolume = 75;
function readStoredPlayerVolume() {
  try {
    const stored = localStorage.getItem(serviceVolumeStorageKey);
    // A blank value is not a level the app writes, and Number of an empty string would read it as 0.
    const value = stored && stored.trim() ? Number(stored) : NaN;
    if (Number.isFinite(value)) return Math.min(100, Math.max(0, value));
  } catch {
    /* Storage can be unavailable; the service's own default is used. */
  }
  return serviceDefaultVolume;
}
function storePlayerVolume(value) {
  try {
    localStorage.setItem(serviceVolumeStorageKey, String(value));
  } catch {
    /* Storage can be unavailable; the value still applies for this session. */
  }
}

let playerVolume = readStoredPlayerVolume();
let emptyPlayerVolumeDirty = false;
let standInVolumeDragging = false;
const standInVolumeSelector = '[data-dn-empty-player] input[aria-label="Volume"]';
let lastLiveVolumeInput = null;
// The Turntable knob's value as the bar last wrote or read it. A read that matches it is the knob's own echo of a write, not a move.
let lastKnobVolume = null;
function readPlayerVolume(input) {
  const value = Number(input && input.value);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : playerVolume;
}
function applyPlayerVolume(input, value = playerVolume) {
  if (!input) return;
  input.value = String(value);
  input.style.setProperty('--fill', `${value}%`);
  const label = input.parentElement && input.parentElement.querySelector('.dn-player__mono');
  if (label) label.textContent = String(value);
}
function syncPlayerVolume() {
  const control = serviceVolumeControl();
  const standIn = document.querySelector('[data-dn-empty-player]');

  if (control) {
    if (isTurntableKnob(control)) watchTurntableVolume(control);
    if (emptyPlayerVolumeDirty) {
      emptyPlayerVolumeDirty = false;
      // The bar keeps the exact level the listener chose, and the knob follows it.
      writeServiceVolume(control, playerVolume);
      storePlayerVolume(playerVolume);
    } else if (control !== lastLiveVolumeInput) {
      const knobVolume = readServiceVolume(control);
      if (knobVolume !== lastKnobVolume) playerVolume = knobVolume;
      lastKnobVolume = knobVolume;
    }
  }
  if (standIn) applyPlayerVolume(standIn.querySelector('input[aria-label="Volume"]'), playerVolume);
}

// The Turntable's Volume knob is the only role="slider" labelled Volume. It stays on the page with an empty queue, when
// Colour the Record and the card marker are not drawn, so the knob is found by its label when the card is not marked.
function serviceVolumeControl() {
  const card = document.querySelector('[data-dn-listening-room-card]');
  const knob = card?.parentElement?.querySelector('[role="slider"][aria-label="Volume"]')
    || document.querySelector('[role="slider"][aria-label="Volume"]');
  if (knob) return knob;
  const live = livePlayerRoot();
  return live?.querySelector('input[aria-label="Volume"]') || null;
}

function isTurntableKnob(control) {
  return control.getAttribute?.('role') === 'slider';
}

function readServiceVolume(control) {
  if (!isTurntableKnob(control)) return readPlayerVolume(control);
  const value = Number(control.getAttribute('aria-valuenow'));
  return Number.isFinite(value) ? value : playerVolume;
}

// The live bar's slider takes any whole percent and shares the same volume, so it is written whenever it is on screen.
// Otherwise the Turntable knob is dragged. Its wheel and arrow keys move 5 points at a time, so only a drag reaches
// every level, and a drag of 180 px spans its whole 0-100 range (Knob.svelte, default size, step 1).
const turntableKnobDragPx = 180;
const pointerIdOfMouse = 1;
function writeServiceVolume(control, value) {
  if (!isTurntableKnob(control) || livePlayerVolumeInput()) {
    setLivePlayerVolume(value);
    return;
  }
  const current = readServiceVolume(control);
  // Recorded before the drag, since an observer may run synchronously while the knob turns.
  lastKnobVolume = value;
  if (value !== current) dragTurntableKnob(control, current, value);
}

// Knob.svelte starts a drag on pointerdown at the dial's centre, where the drag is not a circular one, and sets the
// value from the vertical distance moved. Pointer 1 is the mouse, which Chromium accepts for capture from a synthetic event.
function dragTurntableKnob(knob, from, to) {
  const box = knob.getBoundingClientRect();
  const clientX = box.left + box.width / 2;
  const startY = box.top + box.height / 2;
  const endY = startY - ((to - from) * turntableKnobDragPx) / 100;
  const pointer = (type, clientY) => new PointerEvent(type, { pointerId: pointerIdOfMouse, button: 0, isPrimary: true, bubbles: true, clientX, clientY });
  knob.dispatchEvent(pointer('pointerdown', startY));
  knob.dispatchEvent(pointer('pointermove', endY));
  knob.dispatchEvent(pointer('pointerup', endY));
  if (knob.hasPointerCapture(pointerIdOfMouse)) knob.releasePointerCapture(pointerIdOfMouse);
}

// The knob moves by its own drag and keys, which change no node the document observer sees, so its value is watched on the knob.
function watchTurntableVolume(knob) {
  if (knob._dnVolumeWatch || typeof MutationObserver !== 'function') return;
  knob._dnVolumeWatch = new MutationObserver(() => syncPlayerVolume());
  knob._dnVolumeWatch.observe(knob, { attributes: true, attributeFilter: ['aria-valuenow'] });
}

function livePlayerVolumeInput() {
  const live = livePlayerRoot();
  return live ? live.querySelector('input[aria-label="Volume"]') : null;
}

function setLivePlayerVolume(value) {
  const liveVolume = livePlayerVolumeInput();
  if (!liveVolume) return;

  setInputValue(liveVolume, String(value));
  liveVolume.style.setProperty('--fill', `${value}%`);

  liveVolume.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  liveVolume.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
}

// A stand-in drag goes to the service's control at once when one is on screen. Without one, the value stays pending
// until a live bar mounts.
function handlePlayerVolumeInput(input) {
  if (input.matches(standInVolumeSelector)) {
    playerVolume = readPlayerVolume(input);
    storePlayerVolume(playerVolume);
    // A knob drag made during the listener's own mouse drag takes the mouse's pointer capture and stops the slider after one step,
    // so the knob follows when the drag is released, at the change event.
    if (standInVolumeDragging) {
      applyPlayerVolume(input, playerVolume);
      return;
    }
    emptyPlayerVolumeDirty = true;
    syncPlayerVolume();
  } else if (input.matches('[data-dn-live-player] input[aria-label="Volume"], [data-part="player-bar"] input[aria-label="Volume"]')) {
    playerVolume = readPlayerVolume(input);
    emptyPlayerVolumeDirty = false;
    lastLiveVolumeInput = input;
    const standIn = document.querySelector('[data-dn-empty-player]');
    if (standIn) applyPlayerVolume(standIn.querySelector('input[aria-label="Volume"]'));
  }
}

function listenForPlayerVolume(doc) {
  doc.addEventListener('input', event => {
    if (event.target) handlePlayerVolumeInput(event.target);
  }, true);
  doc.addEventListener('change', event => {
    if (event.target) handlePlayerVolumeInput(event.target);
  }, true);
  doc.addEventListener('pointerdown', event => {
    if (event.target && event.target.matches && event.target.matches(standInVolumeSelector)) standInVolumeDragging = true;
  }, true);
  doc.addEventListener('pointerup', () => { standInVolumeDragging = false; }, true);
  doc.addEventListener('pointercancel', () => { standInVolumeDragging = false; }, true);
}

// The service's own player controls: the Listening Room card while it replaces the bar, otherwise the live bar.
// On pages without the Listening Room card, the service's own controls move from its bar into this shell, one node at a
// time, so the Enhanced Player lays out only what is listed here. Anything the service adds stays in the bar. The bar stays
// mounted as a hidden husk, so the service keeps its player; the moved nodes keep the service's wiring and updates.
const livePlayerControls = [
  { slot: 'cover', selector: '[data-part="player-bar-now"] > div:first-child' },
  { slot: 'now-text', selector: '[data-part="player-bar-now"] .min-w-0 > p' },
  { slot: 'transport-buttons', selector: 'div:has(> button[aria-label="Skip by rating"])' },
  { slot: 'transport-buttons', selector: 'button[aria-label="Toggle shuffle"]' },
  { slot: 'transport-buttons', selector: 'button[aria-label="Previous"]' },
  { slot: 'transport-buttons', selector: 'button[aria-label="Play"]' },
  { slot: 'transport-buttons', selector: 'button[aria-label="Next"]' },
  { slot: 'transport-buttons', selector: 'button[aria-label^="Repeat"]' },
  { slot: 'transport', selector: '.dn-player__seek' },
  { slot: 'tool-buttons', selector: '.dn-player__tools > div > span:has(> button[aria-label^="Toggle queue"])' },
  { slot: 'tool-buttons', selector: '.dn-player__tools > div > button[aria-label="Toggle lyrics"]' },
  { slot: 'tool-buttons', selector: '.dn-player__tools > div > span:has(> button[aria-label="Toggle sound"])' },
  { slot: 'tool-meta', selector: '.dn-player__tool-meta > div' }
];
const livePlayerShellHtml = `
  <div class="dn-player__grid">
    <div class="dn-player__now" data-part="player-bar-now">
      <div class="shrink-0" data-dn-slot="cover"></div>
      <div class="min-w-0 flex-1" data-dn-slot="now-text"></div>
    </div>
    <div class="dn-player__transport" data-part="player-bar-controls" data-dn-slot="transport">
      <div class="dn-player__buttons flex items-center gap-1" data-dn-slot="transport-buttons"></div>
    </div>
    <div class="dn-player__tools">
      <div class="dn-player__tool-buttons flex items-center gap-2" data-dn-slot="tool-buttons"></div>
      <span class="dn-player__rule"></span>
      <div class="dn-player__tool-meta" data-dn-slot="tool-meta"></div>
    </div>
  </div>`;
const livePlayerLinkSelector = '[data-dn-live-player] .dn-player__link[href], [data-part="player-bar"] .dn-player__link[href]';

function livePlayerRoot() {
  return document.querySelector('[data-dn-live-player]') || document.querySelector('[data-part="player-bar"]');
}

// A moved node leaves a comment where it was in the bar, so returning the node puts it back where the service rendered it.
function moveLivePlayerNode(shell, node, slotName, order) {
  const marker = document.createComment('dn-live-player');
  node.replaceWith(marker);
  node._dnLiveMarker = marker;
  node._dnLiveOrder = order;
  const slot = shell.querySelector(`[data-dn-slot="${slotName}"]`);
  const later = Array.from(slot.children).find(child => child._dnLiveOrder > order);
  slot.insertBefore(node, later || null);
}

function syncLivePlayerShell(show) {
  const bar = document.querySelector('[data-part="player-bar"]');
  // The Listening Room card can be the service's bar, so controls are never returned into it.
  const barGrid = bar && !bar.hasAttribute('data-dn-listening-room-card') ? bar.querySelector('.dn-player__grid') || bar : null;
  let shell = document.querySelector('[data-dn-live-player]');
  if (!show || !barGrid) {
    bar?.removeAttribute('data-dn-player-husk');
    if (shell) {
      for (const node of shell.querySelectorAll('*')) node._dnLiveMarker?.replaceWith(node);
      shell.remove();
    }
    return;
  }
  if (!shell) {
    shell = document.createElement('section');
    shell.setAttribute('data-dn-live-player', '');
    shell.setAttribute('aria-label', 'Player');
    shell.innerHTML = livePlayerShellHtml;
    document.body.append(shell);
  }
  bar.setAttribute('data-dn-player-husk', '');
  // A bar the service rebuilt takes its markers with it, so nodes moved from the old bar are dropped before the new ones move.
  for (const node of shell.querySelectorAll('*')) if (node._dnLiveMarker && !node._dnLiveMarker.isConnected) node.remove();
  let order = 0;
  for (const { slot, selector } of livePlayerControls) {
    for (const node of barGrid.querySelectorAll(selector)) moveLivePlayerNode(shell, node, slot, order++);
  }
}

// Native lookups read the service's controls wherever they render now: the moved ones are in the shell, the rest in the bar.
function nativePlayerRoot() {
  return document.querySelector('[data-dn-listening-room-card]') || document.querySelector('[data-dn-live-player]') || document.querySelector('[data-part="player-bar"]');
}

function visiblePlayerRoot() {
  return document.querySelector('[data-dn-empty-player]') || livePlayerRoot();
}

function visibleStaticControl(selector) {
  const root = visiblePlayerRoot();
  return root ? root.querySelector(selector) : null;
}

// The Listening Room card's controls stay enabled even with nothing playing, so a track counts as playing only
// while the card's deck shows a track title. The live bar keeps its own disabled states.
function nativeTrackActive() {
  const card = document.querySelector('[data-dn-listening-room-card]');
  if (card) return Boolean(listeningRoomNowPlaying(card));
  return Boolean(document.querySelector('[data-part="player-bar"]'));
}

// The deck's artist line is the artist, then a span holding the middle dot and the album. Each name is a link only when
// the service has an id for it, so each is read from its own place in the line, with its link target.
function listeningRoomDeckNames(card) {
  const line = card.querySelector('.dn-deck__artist');
  const albumWrap = line?.querySelector(':scope > span') || null;
  const artistLink = line?.querySelector(':scope > a.dn-deck__link') || null;
  const albumLink = albumWrap?.querySelector('a.dn-deck__link') || null;
  const lineText = line?.textContent || '';
  const artistText = artistLink ? artistLink.textContent : lineText.slice(0, lineText.length - (albumWrap?.textContent.length || 0));
  const albumText = albumLink ? albumLink.textContent : (albumWrap?.textContent || '').replace(/^\s*·/, '');
  const clean = text => text.replace(/\s+/g, ' ').trim();
  return {
    artist: { text: clean(artistText), href: artistLink?.getAttribute('href') || '' },
    album: { text: clean(albumText), href: albumLink?.getAttribute('href') || '' }
  };
}

// The Enhanced Player card keeps its track in its own deck markup, so the stand-in reads the card rather than Media Session.
function listeningRoomNowPlaying(card) {
  const title = card.querySelector('.dn-deck__track .truncate')?.textContent.trim() || '';
  if (!title) return null;
  const { artist, album } = listeningRoomDeckNames(card);
  // The service's images start as a 1x1 placeholder and keep the real address in data-src, so that is never copied.
  const thumb = card.querySelector('.dn-deck__thumb img');
  const thumbSrc = thumb?.getAttribute('src') || '';
  const artwork = thumbSrc && !thumbSrc.startsWith('data:') ? thumbSrc : (thumb?.getAttribute('data-src') || '');
  return { title, artist: artist.text, album: album.text, artistHref: artist.href, albumHref: album.href, artwork };
}

// Listening Room mirrors the embedded card into the stand-in. A stand-in is rebuilt whenever the card it
// mirrors changes, so no mirrored value or listener outlives its card.
function syncEmptyPlayerBar(show, card = null) {
  let standIn = document.querySelector('[data-dn-empty-player]');
  if (standIn && (!show || standIn._dnMirrorCard !== card)) {
    standIn._dnCardObserver?.disconnect();
    standIn.remove();
    standIn = null;
  }
  if (!show) return;
  if (!standIn) {
    standIn = createEmptyPlayerBar();
    standIn._dnMirrorCard = card;
    // Over a bar that is already showing, the new bar stays invisible until its artwork is drawn, so the swap
    // never shows the cover empty. A timer ends the wait if the artwork never arrives.
    if (card && document.querySelector('[data-part="player-bar"]')) {
      standIn.setAttribute('data-dn-art-pending', '');
      if (typeof setTimeout === 'function') setTimeout(() => revealStandIn(standIn), listeningRoomArtWaitMs);
    }
    document.body.append(standIn);
    if (card) watchListeningRoomCard(standIn, card);
  }
  if (card) mirrorListeningRoomCard(standIn, card);
}

const listeningRoomArtWaitMs = 600;
function revealStandIn(standIn) {
  if (standIn.hasAttribute('data-dn-art-pending')) standIn.removeAttribute('data-dn-art-pending');
}

// The document observer sees only added and removed nodes, so a pressed Shuffle or Repeat, a changed label, or a new
// queue count on the card would not reach the stand-in until something else changed. The card is watched for those
// itself, once per frame. The Sound control is beside the card in the same deck, so its EQ state (the class on the
// button) is watched through the card's parent. The mirror only writes to the stand-in, so it cannot retrigger this.
function watchListeningRoomCard(standIn, card) {
  if (typeof MutationObserver !== 'function' || typeof requestAnimationFrame !== 'function') return;
  let frame = 0;
  const observer = new MutationObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (standIn._dnMirrorCard === card && !standIn._dnLostAt && standIn.isConnected !== false) mirrorListeningRoomCard(standIn, card);
    });
  });
  observer.observe(card.parentElement || card, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-pressed', 'aria-label', 'disabled', 'class', 'src', 'data-src']
  });
  standIn._dnCardObserver = observer;
}

function createEmptyPlayerBar() {
  const bar = document.createElement('section');
  bar.setAttribute('data-dn-empty-player', '');
  bar.setAttribute('aria-label', 'Player, nothing playing');
  bar.innerHTML = emptyPlayerBarHtml;
  // The service's CSP blocks style attributes in HTML, so the stand-in's inline values are set through CSSOM.
  bar.querySelector('[data-testid="cover-placeholder"]').style.backgroundImage = 'linear-gradient(315deg, var(--color-cover-3), var(--color-cover-2))';
  const seek = bar.querySelector('input[aria-label="Seek"]');
  seek.style.setProperty('--fill', '0%');
  bar.addEventListener('click', event => forwardListeningRoomClick(bar, event));
  seek.addEventListener('input', () => forwardListeningRoomSeek(bar, 'input'));
  seek.addEventListener('change', () => {
    forwardListeningRoomSeek(bar, 'change');
    seek._dnScrubbing = false;
  });
  // The change event follows the release in the same task, so the drag only ends after it has been forwarded.
  seek.addEventListener('pointerdown', () => { seek._dnScrubbing = true; });
  seek.addEventListener('pointerup', () => setTimeout(() => { seek._dnScrubbing = false; }, 0));
  seek.addEventListener('pointercancel', () => { seek._dnScrubbing = false; });
  seek.addEventListener('blur', () => { seek._dnScrubbing = false; });
  return bar;
}

function setInputValue(input, value) {
  const descriptor = input.constructor && Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value');
  if (descriptor && descriptor.set) descriptor.set.call(input, value);
  else input.value = value;
}

const listeningRoomMirrorKeys = {
  previous: /^previous$/i,
  play: /^(?:play|pause)$/i,
  next: /^next$/i,
  shuffle: /^(?:toggle )?shuffle$/i,
  repeat: /^repeat\b/i,
  // The card's Repeat button reads "Repeat: queue" in that mode and comes first, so Queue is matched by its own label.
  queue: /^(?:open|toggle) queue\b/i,
  lyrics: /lyrics/i
};

// Sound sits in the Turntable beside the card, so it is never found on the card itself.
function listeningRoomSource(card, key) {
  if (key === 'sound') return listeningRoomSoundButton();
  return Array.from(card.querySelectorAll('button')).find(button =>
    listeningRoomMirrorKeys[key].test(button.getAttribute('aria-label') || '')) || null;
}


// The Enhanced Player card's only range input is its progress slider.
function listeningRoomSeekSource(card) {
  return card.querySelector('input[aria-label="Seek"]') || card.querySelector('input[type="range"]');
}

function rangeFill(input) {
  const min = Number(input.getAttribute('min') ?? 0);
  const max = Number(input.getAttribute('max') ?? 100);
  const fraction = (Number(input.value) - min) / (max - min);
  return Number.isFinite(fraction) ? `${Math.min(1, Math.max(0, fraction)) * 100}%` : '0%';
}

const listeningRoomSkipTitle = 'Disabled in this View';
const listeningRoomToggleKeys = ['shuffle', 'repeat'];
const listeningRoomToggleClass = 'btn btn-ghost dn-btn-ghost dn-btn-md btn-circle hidden sm:inline-flex';
const listeningRoomIconSize = { previous: 'size-5', play: 'size-6', next: 'size-5', shuffle: 'size-5', repeat: 'size-5' };

// Every write is guarded, since these run from the document observer.
function mirrorListeningRoomCard(standIn, card) {
  // A card that is back, or a new one, ends any hand-off.
  standIn._dnLostAt = 0;
  // The Enhanced Player card has no player-bar markup, so its deck supplies the track, artwork, and times.
  const now = listeningRoomNowPlaying(card);
  standIn._dnHadTrack = Boolean(now);
  setAttrIfChanged(standIn, 'aria-label', now ? 'Player' : 'Player, nothing playing');
  const standNow = standIn.querySelector('[data-part="player-bar-now"]');
  setTextIfChanged(standNow.querySelector('p'), now?.title || '-');
  const standLinks = standNow.querySelectorAll('.dn-player__link');
  setTextIfChanged(standLinks[0], now?.album || '-');
  setTextIfChanged(standLinks[1], now?.artist || '-');
  // A name the service has no page for stays plain text, so the stand-in has no link to follow for it.
  setLinkHref(standLinks[0], now?.albumHref);
  setLinkHref(standLinks[1], now?.artistHref);

  const standCover = standNow.querySelector('.dn-player__cover');
  let standImage = standCover.querySelector('img');
  const artworkSrc = now?.artwork || '';
  if (artworkSrc && standCover._dnArtFailed !== artworkSrc) {
    if (!standImage) {
      const image = document.createElement('img');
      image.className = 'relative w-full h-full object-cover';
      // A cover that fails to load is dropped and not retried until its URL changes, since this runs from the observer.
      image.addEventListener('error', () => {
        standCover._dnArtFailed = image.getAttribute('src');
        image.remove();
        standCover.removeAttribute('data-dn-cover-art');
        revealStandIn(standIn);
      });
      image.addEventListener('load', () => revealStandIn(standIn));
      standCover.append(image);
      standImage = image;
    }
    setAttrIfChanged(standImage, 'alt', now?.album || 'Album');
    setAttrIfChanged(standImage, 'src', artworkSrc);
    if (standImage.complete && standImage.naturalWidth > 0) revealStandIn(standIn);
    // Real artwork is drawn like the live bar's, without the outline that frames the empty placeholder.
    setAttrIfChanged(standCover, 'data-dn-cover-art', '');
  } else {
    if (standImage) standImage.remove();
    if (standCover.hasAttribute('data-dn-cover-art')) standCover.removeAttribute('data-dn-cover-art');
    revealStandIn(standIn);
  }

  const standTimes = standIn.querySelectorAll('.dn-player__time');
  const cardTimes = card.querySelectorAll('.dn-deck__seek > span');
  setTextIfChanged(standTimes[0], cardTimes[0]?.textContent.trim() || '0:00');
  setTextIfChanged(standTimes[1], cardTimes[1]?.textContent.trim() || '0:00');

  const active = Boolean(now);
  // Skip by rating lives only in the player bar, which the service does not draw while the deck is on screen.
  const skip = standIn.querySelector('[data-dn-control="skip"]');
  if (skip) {
    setAttrIfChanged(skip, 'title', listeningRoomSkipTitle);
    // A disabled button may not receive hover, so the tooltip is also on the wrapper that holds it.
    if (skip.parentElement) setAttrIfChanged(skip.parentElement, 'title', listeningRoomSkipTitle);
  }
  const seek = standIn.querySelector('input[aria-label="Seek"]');
  const sourceSeek = listeningRoomSeekSource(card);
  setPropIfChanged(seek, 'disabled', !active || !sourceSeek || sourceSeek.disabled);
  setPropIfChanged(seek, 'inert', !sourceSeek);
  if (sourceSeek) {
    // An attribute the card leaves unset is removed, so the stand-in's template range (max="1") cannot clamp the mirrored value.
    for (const name of ['min', 'max', 'step']) {
      const value = sourceSeek.getAttribute(name);
      if (value !== null) setAttrIfChanged(seek, name, value);
      else if (seek.hasAttribute(name)) seek.removeAttribute(name);
    }
    // A position the listener is dragging is left alone until the drag ends.
    // Only a drag in progress is left alone. Focus is not a drag: a slider that was dragged stays focused, and would
    // otherwise stop following the card, for example when Repeat restarts the track.
    if (!seek._dnScrubbing && seek.value !== sourceSeek.value) seek.value = sourceSeek.value;
    const fill = rangeFill(seek);
    if (seek.style.getPropertyValue('--fill') !== fill) seek.style.setProperty('--fill', fill);
  }

  const drawerTab = playerDrawerShownTab();
  for (const key of [...Object.keys(listeningRoomMirrorKeys), 'sound']) {
    const control = standIn.querySelector(`[data-dn-mirror="${key}"]`);
    const source = listeningRoomSource(card, key);
    setPropIfChanged(control, 'disabled', !active || !source || source.disabled);
    // The card's own Queue, Lyrics and Sound only open something (Lyrics in a panel of its own), so these three keep the
    // bar's label and icon and show whether the player drawer is open on their tab.
    if (listeningRoomDrawerTabs[key]) {
      const open = drawerTab === listeningRoomDrawerTabs[key];
      setAttrIfChanged(control, 'aria-pressed', open ? 'true' : 'false');
      setClassIfChanged(control, `btn ${open ? 'dn-btn-action' : 'dn-btn-neutral'} dn-btn-md btn-square`);
      continue;
    }
    if (!source) continue;
    const label = source.getAttribute('aria-label') || '';
    setAttrIfChanged(control, 'aria-label', label);
    setAttrIfChanged(control, 'title', label);
    const pressed = source.getAttribute('aria-pressed') === 'true';
    if (source.hasAttribute('aria-pressed')) setAttrIfChanged(control, 'aria-pressed', source.getAttribute('aria-pressed'));
    // The bar shows a pressed toggle as a soft disc through the .btn-active class, which aria-pressed alone does not give.
    if (listeningRoomToggleKeys.includes(key)) setClassIfChanged(control, pressed ? `${listeningRoomToggleClass} btn-active` : listeningRoomToggleClass);
    // The card draws its Shuffle and Repeat one size smaller than the bar, so the copied icon takes the bar's size.
    const icon = source.querySelector('svg');
    if (icon) setHtmlIfChanged(control, icon.outerHTML.replace(/\bsize-\d+(?:\.\d+)?\b/, listeningRoomIconSize[key] || '$&'));
  }

  // The service shows an EQ dot on Sound while EQ is on, and hides it while the EQ drawer is open. The Sound button is
  // outside the card, so its own btn-active class is the EQ state; the selected drawer tab alone never shows the dot.
  const soundWrap = standIn.querySelector('[data-dn-mirror="sound"]')?.parentElement;
  const eqOn = drawerTab !== 'eq' && Boolean(listeningRoomSource(card, 'sound')?.classList?.contains('btn-active'));
  let eqDot = soundWrap?.querySelector('[data-dn-eq-dot]') || null;
  if (soundWrap && eqOn) {
    if (!eqDot) {
      eqDot = document.createElement('span');
      eqDot.setAttribute('data-dn-eq-dot', '');
      eqDot.setAttribute('aria-hidden', 'true');
      soundWrap.append(eqDot);
    }
  } else if (eqDot) {
    eqDot.remove();
  }

  const queueControl = standIn.querySelector('[data-dn-mirror="queue"]');
  const count = active ? listeningRoomQueueCount(card) : '';
  const wrap = queueControl?.parentElement;
  let badge = wrap?.querySelector('[data-dn-queue-count]') || null;
  if (wrap && count) {
    if (!badge) {
      badge = document.createElement('span');
      badge.setAttribute('data-dn-queue-count', '');
      wrap.append(badge);
    }
    setAttrIfChanged(badge, 'aria-label', `${count} upcoming`);
    setTextIfChanged(badge, count);
    if (drawerTab === 'queue') setAttrIfChanged(badge, 'data-dn-on', '');
    else if (badge.hasAttribute('data-dn-on')) badge.removeAttribute('data-dn-on');
  } else if (badge) {
    badge.remove();
  }
}

// The card's Queue button carries its count as a sibling badge inside an .indicator wrapper.
function listeningRoomQueueCount(card) {
  const button = listeningRoomSource(card, 'queue');
  const text = button?.closest?.('.indicator')?.querySelector('.indicator-item')?.textContent.trim() || '';
  return /^\d+$/.test(text) ? text : '';
}

// The service's player drawer is one panel with Queue, Lyrics and Sound tabs. The real player bar toggles it, but the
// bar is not rendered while the Listening Room deck is on screen and the card's own buttons only ever open it. Its
// own tab ids are the stable hook, so another drawer (run details, Jam) is never mistaken for it.
const listeningRoomDrawerTabs = { queue: 'queue', lyrics: 'lyrics', sound: 'eq' };
const playerDrawerTabPrefix = 'player-drawer-tab-';

function playerDrawerShownTab() {
  const selected = document.querySelector(`.dn-side-drawer [id^="${playerDrawerTabPrefix}"][aria-selected="true"]`);
  const tab = selected?.id?.slice(playerDrawerTabPrefix.length);
  return Object.values(listeningRoomDrawerTabs).includes(tab) ? tab : null;
}

function selectPlayerDrawerTab(tab, tries) {
  const button = document.getElementById(`${playerDrawerTabPrefix}${tab}`);
  if (button) {
    button.click();
    return;
  }
  if (tries > 0) setTimeout(() => selectPlayerDrawerTab(tab, tries - 1), 30);
}

// Opens the drawer on a tab, switches it, or closes it when that tab is already showing, as the bar's own buttons do.
function toggleListeningRoomDrawer(card, key) {
  const tab = listeningRoomDrawerTabs[key];
  const shown = playerDrawerShownTab();
  if (shown === tab) {
    document.querySelector('.dn-side-drawer button[aria-label^="Close"]')?.click();
  } else if (shown) {
    document.getElementById(`${playerDrawerTabPrefix}${tab}`)?.click();
  } else if (key === 'lyrics') {
    // The card's Lyrics opens a panel of its own, so the drawer is opened from the Queue button and switched to Lyrics.
    const queue = listeningRoomSource(card, 'queue');
    if (!queue || queue.disabled) return;
    queue.click();
    selectPlayerDrawerTab('lyrics', 8);
  } else {
    const source = listeningRoomSource(card, key);
    if (source && !source.disabled) source.click();
  }
}

// The stand-in only acts through the card's own controls and the service's own drawer, so the service keeps owning playback.
function forwardListeningRoomClick(standIn, event) {
  // Nothing is forwarded to a card that has gone, while the bar is held for the hand-off.
  if (standIn._dnLostAt) return;
  const key = event.target.closest?.('[data-dn-mirror]')?.getAttribute('data-dn-mirror');
  const card = standIn._dnMirrorCard;
  if (!card || !key) return;
  const source = listeningRoomSource(card, key);
  if (!source || source.disabled) return;
  if (listeningRoomDrawerTabs[key]) toggleListeningRoomDrawer(card, key);
  else source.click();
}

function forwardListeningRoomSeek(standIn, type) {
  if (standIn._dnLostAt) return;
  const seek = standIn.querySelector('input[aria-label="Seek"]');
  const source = standIn._dnMirrorCard && listeningRoomSeekSource(standIn._dnMirrorCard);
  if (!source) return;
  setInputValue(source, seek.value);
  seek.style.setProperty('--fill', rangeFill(seek));
  source.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
}

// Media events keep the stand-in's times and progress current between card mutations.
for (const type of ['timeupdate', 'durationchange', 'loadedmetadata', 'play', 'pause', 'emptied']) {
  document.addEventListener(type, () => {
    const standIn = document.querySelector('[data-dn-empty-player]');
    if (standIn?._dnMirrorCard && !standIn._dnLostAt) mirrorListeningRoomCard(standIn, standIn._dnMirrorCard);
  }, true);
}

// The service pads its page and sidebar footer for the player only while its own player is mounted
// (the droppedneedle-player-visible and dn-rail__footer--player classes), so the stand-in claims both
// to keep content clear of it. Once the live player takes over, the service owns the classes again and
// they are left in place.
const emptyPlayerClearance = [
  { selector: '.droppedneedle-main-content', className: 'droppedneedle-player-visible' },
  { selector: '.dn-rail__footer', className: 'dn-rail__footer--player' }
];
const emptyPlayerClaims = new Map();
function syncEmptyPlayerContent(visible, standIn) {
  if (visible && standIn) {
    for (const { selector, className } of emptyPlayerClearance) {
      const element = document.querySelector(selector);
      if (element && !element.classList.contains(className)) {
        element.classList.add(className);
        emptyPlayerClaims.set(className, element);
      }
    }
  } else {
    if (!visible) {
      for (const [className, element] of emptyPlayerClaims) element.classList.remove(className);
    }
    emptyPlayerClaims.clear();
  }
}

function listeningRoomButton(label) {
  return /(?:colour|color) the record/i.test(label || '');
}

// The black record is a second way to press Colour the Record in the same deck, so a click on it presses that control.
function forwardRecordClick(event) {
  const record = event.target?.closest?.('.dn-platter__record');
  const deck = record?.closest('.dn-deck');
  if (!deck) return;
  const colour = Array.from(deck.querySelectorAll('button'))
    .find(button => listeningRoomButton(button.getAttribute('aria-label')));
  if (colour && !colour.disabled) colour.click();
}
document.addEventListener('click', forwardRecordClick);

// Turntable's knobs are role="slider" elements and its Sound control sits in a data-tip wrapper, so a
// control is matched by its label on the element or on the tooltip wrapper that holds it.
const listeningRoomControlSelector = 'button, [role="button"], [role="slider"], input[type="range"], [data-tip]';
const listeningRoomLabels = {
  volume: /^volume$/i,
  bass: /^bass$/i,
  treble: /^treble$/i,
  sound: /^(?:open |toggle )?sound$/i
};
function listeningRoomLabelled(element, pattern) {
  const tip = element.closest?.('[data-tip]');
  if (tip && pattern.test(tip.getAttribute('data-tip') || '')) return tip;
  const labels = [element.getAttribute?.('aria-label'), element.getAttribute?.('title')];
  return labels.some(label => pattern.test(label || '')) ? element : null;
}

function listeningRoomControls(ancestor) {
  return typeof ancestor.querySelectorAll === 'function'
    ? Array.from(ancestor.querySelectorAll(listeningRoomControlSelector))
    : [];
}

function holdsTurntableControl(element) {
  const patterns = [listeningRoomLabels.volume, listeningRoomLabels.bass, listeningRoomLabels.treble, listeningRoomLabels.sound];
  return listeningRoomControls(element).some(control => patterns.some(pattern => listeningRoomLabelled(control, pattern)));
}

// With an empty queue Colour the Record is not drawn and the card is the "Drop the needle" panel. Its knob column
// still holds the knobs, so the Turntable is found from the Volume knob, and the card is the child that holds the cue
// and no Turntable control.
function isEmptyQueueCard(element) {
  return !holdsTurntableControl(element) && Boolean(element.querySelector?.('.dn-deck__cue'));
}

function listeningRoomTurntable() {
  if (typeof document.querySelectorAll !== 'function') return null;
  const buttons = Array.from(document.querySelectorAll('button'));
  const isColour = button => listeningRoomButton(
    [button.getAttribute?.('aria-label'), button.getAttribute?.('title'), button.textContent].filter(Boolean).join(' ')
  );
  // A deck can hold two Colour the Record buttons. Moving one into the knob column changes which one comes first in
  // document order, so the lookup would alternate between them on every sync. The tracked button is kept while it is
  // still on the page.
  const tracked = listeningRoomColour?.isConnected && isColour(listeningRoomColour) ? listeningRoomColour : null;
  const colour = tracked || buttons.find(isColour) || null;
  const volume = colour ? null : Array.from(document.querySelectorAll('[role="slider"]'))
    .find(knob => listeningRoomLabelled(knob, listeningRoomLabels.volume));
  const anchor = colour || volume;
  if (!anchor) return null;

  // The body is never searched, so a page-wide match cannot pick up controls outside the Turntable.
  let ancestor = anchor.parentElement;
  while (ancestor && ancestor !== document.body) {
    const controls = listeningRoomControls(ancestor);
    const has = label => controls.some(control => listeningRoomLabelled(control, listeningRoomLabels[label]));
    const hasCard = colour || Array.from(ancestor.children || []).some(isEmptyQueueCard);
    // The service's own player bar is never treated as the Turntable.
    if (has('volume') && has('bass') && has('treble') && hasCard && !ancestor.querySelector?.('[data-part="player-bar"]')) {
      return { colour, knobs: ancestor, controls };
    }
    ancestor = ancestor.parentElement;
  }
  return null;
}

// The embedded Enhanced Player card is the child of the knob column that holds Colour the Record. A child
// that also holds a knob is never chosen, so Volume, Bass, and Treble are never hidden with it. Without Colour
// the Record the card is the knob column's empty-queue child.
function listeningRoomCard(colour, knobs) {
  if (!colour) return Array.from(knobs.children || []).find(isEmptyQueueCard) || null;
  let card = colour;
  while (card && card.parentElement !== knobs) card = card.parentElement;
  if (!card) return null;
  // Colour the Record already in the knob column means its card was removed, so a deck mounted since is the card.
  if (card === colour) return Array.from(knobs.children || []).find(child => child.querySelector?.('.dn-deck')) || null;
  // A card carrying the player's own now-playing markup is the Enhanced Player, so it is never a knob column.
  if (card.querySelector('[data-part="player-bar-now"]')) return card;
  const knobLabels = [listeningRoomLabels.volume, listeningRoomLabels.bass, listeningRoomLabels.treble];
  const holdsKnob = listeningRoomControls(card).some(control =>
    knobLabels.some(pattern => listeningRoomLabelled(control, pattern)));
  return holdsKnob ? null : card;
}

// Listening Room hides the embedded card, moves Colour the Record out of it into the knob column, and hides the Sound
// and Colour the Record controls. The knobs stay where the service put them, and the black record still presses Colour.
let listeningRoomPlacement = null;
function restoreListeningRoom() {
  const placement = listeningRoomPlacement;
  if (!placement) return;
  const { colour, knobs, home, next, card } = placement;
  // Colour the Record only goes back to a card still on the page. If the service removed the card but kept the
  // knob column, Colour the Record stays in the knob column rather than moving into a detached card.
  if (colour && home) {
    const homeAttached = home.isConnected || !knobs.isConnected;
    if (homeAttached && colour.parentElement === knobs && home !== knobs) {
      if (next && next.parentElement === home) home.insertBefore(colour, next);
      else home.append(colour);
    }
  }
  card?.removeAttribute?.('data-dn-listening-room-card');
  listeningRoomPlacement = null;
}

function placeListeningRoom({ colour, knobs }) {
  const home = colour?.parentElement || null;
  const next = colour?.nextSibling || null;
  const card = listeningRoomCard(colour, knobs);
  if (card) {
    setAttrIfChanged(card, 'data-dn-listening-room-card', '');
    if (colour) knobs.append(colour);
  }
  return { colour, knobs, home, next, card };
}

let listeningRoomSound = null;
// The Sound control may be a tooltip wrapper, and only its inner button responds to a click.
function listeningRoomSoundButton() {
  if (!listeningRoomSound) return null;
  return listeningRoomSound.querySelector?.('button, [role="button"]') || listeningRoomSound;
}

function clearListeningRoomSound() {
  if (!listeningRoomSound) return;
  listeningRoomSound.removeAttribute?.('data-dn-listening-room-sound');
  listeningRoomSound = null;
}

let listeningRoomColour = null;
function clearListeningRoomColour() {
  if (!listeningRoomColour) return;
  listeningRoomColour.removeAttribute?.('data-dn-listening-room-colour');
  listeningRoomColour = null;
}

// Bass and Treble are drawn at the Volume knob's size. The size is read from Volume's own style rather than copied from
// the Turntable's container breakpoints, and a resize is watched because a container change writes no DOM mutation.
let listeningRoomToneKnobs = [];
let listeningRoomSizeWatch = null;
function listeningRoomKnob(controls, pattern) {
  return controls.find(control => listeningRoomLabelled(control, pattern))?.closest?.('.dn-knob') || null;
}

function syncListeningRoomToneSize(controls) {
  const volume = listeningRoomKnob(controls, listeningRoomLabels.volume);
  const size = volume && typeof getComputedStyle === 'function'
    ? getComputedStyle(volume).getPropertyValue('--knob-size').trim()
    : '';
  const tone = size
    ? [listeningRoomLabels.bass, listeningRoomLabels.treble].map(pattern => listeningRoomKnob(controls, pattern)).filter(Boolean)
    : [];
  for (const knob of listeningRoomToneKnobs) {
    if (!tone.includes(knob)) knob.style.removeProperty('--knob-size');
  }
  for (const knob of tone) {
    if (knob.style.getPropertyValue('--knob-size') !== size) knob.style.setProperty('--knob-size', size);
  }
  listeningRoomToneKnobs = tone;
  watchListeningRoomSize(volume);
}

function watchListeningRoomSize(knob) {
  if (listeningRoomSizeWatch?.knob === knob || typeof ResizeObserver !== 'function') return;
  listeningRoomSizeWatch?.observer.disconnect();
  listeningRoomSizeWatch = null;
  if (!knob) return;
  const observer = new ResizeObserver(() => syncListeningRoom());
  observer.observe(knob);
  listeningRoomSizeWatch = { knob, observer };
}

function clearListeningRoomToneSize() {
  for (const knob of listeningRoomToneKnobs) knob.style.removeProperty('--knob-size');
  listeningRoomToneKnobs = [];
  listeningRoomSizeWatch?.observer.disconnect();
  listeningRoomSizeWatch = null;
}

function syncListeningRoom() {
  const turntable = playerBarPreferenceEnabled ? listeningRoomTurntable() : null;
  const root = document.documentElement;
  if (!turntable) {
    restoreListeningRoom();
    root?.removeAttribute?.('data-dn-listening-room');
    clearListeningRoomSound();
    clearListeningRoomColour();
    clearListeningRoomToneSize();
    return null;
  }

  // A placement is kept while the same Colour the Record and knob column are present, so the moved
  // Colour the Record is not mistaken for a new layout on the observer's next pass. A card the service
  // removed ends the placement, so nothing is mirrored from a detached card.
  const placement = listeningRoomPlacement;
  const cardRemoved = Boolean(placement?.card && !placement.card.isConnected);
  // A placement left without a card is placed again once the service mounts a deck in the knob column.
  const cardMounted = Boolean(placement && !placement.card && listeningRoomCard(turntable.colour, turntable.knobs));
  if (!placement || cardRemoved || cardMounted || placement.colour !== turntable.colour || placement.knobs !== turntable.knobs) {
    restoreListeningRoom();
    listeningRoomPlacement = placeListeningRoom(turntable);
  }
  setAttrIfChanged(root, 'data-dn-listening-room', '');
  const sound = turntable.controls.map(control => listeningRoomLabelled(control, listeningRoomLabels.sound)).find(Boolean) || null;
  // A re-rendered Turntable leaves the previous Sound control marked, so it is unmarked before the new one is.
  if (listeningRoomSound !== sound) clearListeningRoomSound();
  listeningRoomSound = sound;
  if (sound) setAttrIfChanged(sound, 'data-dn-listening-room-sound', '');
  if (listeningRoomColour !== turntable.colour) clearListeningRoomColour();
  listeningRoomColour = turntable.colour;
  if (turntable.colour) setAttrIfChanged(turntable.colour, 'data-dn-listening-room-colour', '');
  syncListeningRoomToneSize(turntable.controls);
  return listeningRoomPlacement.card;
}


// These sync functions run from a MutationObserver that watches childList and attributes of the
// whole document. Any write they make re-triggers the observer, so every write must be skipped when
// the value is already current; otherwise the renderer spins in a microtask loop and freezes.
function setAttrIfChanged(element, name, value) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function setLinkHref(link, href) {
  if (href) setAttrIfChanged(link, 'href', href);
  else if (link.hasAttribute('href')) link.removeAttribute('href');
}

function setPropIfChanged(element, name, value) {
  if (element[name] !== value) element[name] = value;
}

function setClassIfChanged(element, value) {
  if (element.className !== value) element.className = value;
}

function setHtmlIfChanged(element, value) {
  if (element._dnHtml !== value) {
    element._dnHtml = value;
    element.innerHTML = value;
  }
}

function setTextIfChanged(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function setStyleIfChanged(element, name, value) {
  if (element.style[name] !== value) element.style[name] = value;
}

const staticFavouriteSelector = '[data-part="player-bar-now"] button[aria-label*="favour" i], [data-part="player-bar-now"] button[aria-label*="favorite" i], [data-part="player-bar-controls"] button[aria-label*="favour" i], [data-part="player-bar-controls"] button[aria-label*="favorite" i]';
// The Listening Room card may lack the player's data-part markup, so its favourite is also found by label.
const staticFavouriteFallbackSelector = 'button[aria-label*="favour" i]:not([data-dn-static-favourite]), button[aria-label*="favorite" i]:not([data-dn-static-favourite])';
function nativeFavouriteButton(root) {
  if (!root) return null;
  return root.querySelector(staticFavouriteSelector) || root.querySelector(staticFavouriteFallbackSelector);
}
function staticFavouriteHeartHtml(filled) {
  return `<svg viewBox="0 0 24 24" width="24" height="24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-heart size-5${filled ? ' text-error' : ''}" aria-hidden="true"><path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"></path></svg>`;
}
const staticDetailsMusicHtml = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-music size-5" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>';

function syncStaticFavouriteButton() {
  const player = nativePlayerRoot();
  const visible = visiblePlayerRoot();
  if (!player || !visible) return;

  const tools = visible.querySelector('.dn-player__tools');
  const cluster = tools && tools.firstElementChild;
  if (!cluster) return;

  const original = nativeFavouriteButton(player);
  let button = visible.querySelector('[data-dn-static-favourite]');
  if (!button) {
    button = document.createElement('button');
    button.setAttribute('type', 'button');
    button.setAttribute('data-dn-static-favourite', '');
    button.setAttribute('data-part', 'button');
  }

  const label = original ? (original.getAttribute('aria-label') || 'Toggle favourite') : 'Favourite';
  const isActive = Boolean(original && (/remove|unfavourite/i.test(label) || (typeof original.className === 'string' && original.className.includes('text-error'))));
  setAttrIfChanged(button, 'aria-label', label);
  setAttrIfChanged(button, 'title', label);
  if (button.hasAttribute('aria-pressed')) button.removeAttribute('aria-pressed');
  const disabled = !nativeTrackActive() || !original || Boolean(original.disabled);
  if (button.disabled !== disabled) button.disabled = disabled;
  setClassIfChanged(button, 'btn dn-btn-neutral dn-btn-md btn-square');
  setHtmlIfChanged(button, staticFavouriteHeartHtml(isActive));

  if (!button._dnStaticFavouriteBound) {
    button._dnStaticFavouriteBound = true;
    button.addEventListener('click', () => {
      if (button.disabled) return;
      const current = nativeFavouriteButton(nativePlayerRoot());
      if (current && typeof current.click === 'function') {
        current.click();
        setTimeout(syncStaticFavouriteButton, 0);
      }
    });
  }

  if (button.parentElement !== cluster) {
    cluster.prepend(button);
  }
}

// The Enhanced Player card keeps its format badge and scrobble status in the row beside its Colour the Record button.
function nowPlayingMarkup(player) {
  return player.querySelector('[data-part="player-bar-now"]')
    || player.querySelector('.dn-deck__tray .ml-auto')
    || player.querySelector('.dn-deck__display');
}

// The card has no source label, but it shows the drag-a-record hint only for a local track.
const staticLocalSourceIconHtml = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-folder-open size-4" aria-hidden="true"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"></path></svg>';
function deckLocalSource(player) {
  return Boolean(player.querySelector('.dn-deck__track') && player.querySelector('.dn-deck__hint'));
}

function removeStaticDetails() {
  const button = document.querySelector('[data-dn-static-details-live]');
  const panel = document.querySelector('[data-dn-static-details-popover]');
  if (button) button.remove();
  if (panel) panel.remove();
}

function positionStaticDetailsOverlays() {
  const player = visiblePlayerRoot();
  const controls = player && player.querySelector('[data-part="player-bar-controls"]');
  const repeat = controls && controls.querySelector('button[aria-label*="Repeat" i]');
  const button = document.querySelector('[data-dn-static-details-live]');
  const panel = document.querySelector('[data-dn-static-details-popover]');
  if (!repeat || !button) return;

  const repeatRect = repeat.getBoundingClientRect();
  setStyleIfChanged(button, 'position', 'fixed');
  setStyleIfChanged(button, 'zIndex', '57');
  setStyleIfChanged(button, 'left', `${Math.round(Math.max(8, repeatRect.right + 8))}px`);
  setStyleIfChanged(button, 'top', `${Math.round(Math.max(8, repeatRect.top))}px`);
  setStyleIfChanged(button, 'display', repeatRect.width > 0 && repeatRect.height > 0 ? 'inline-flex' : 'none');

  if (panel && !panel.hidden) {
    const rect = button.getBoundingClientRect();
    const panelWidth = panel.offsetWidth || 160;
    const left = Math.round(rect.left + (rect.width / 2) - (panelWidth / 2));
    setStyleIfChanged(panel, 'left', `${Math.max(8, Math.min(window.innerWidth - panelWidth - 8, left))}px`);
    setStyleIfChanged(panel, 'right', 'auto');
    setStyleIfChanged(panel, 'bottom', `${Math.round(Math.max(8, window.innerHeight - rect.top + 8))}px`);
  }
}

function syncStaticDetailsButton() {
  const visible = visiblePlayerRoot();
  const nativePlayer = nativePlayerRoot();
  const player = nativePlayer || visible;
  if (!player) {
    removeStaticDetails();
    return;
  }

  const controls = visible && visible.querySelector('[data-part="player-bar-controls"]');
  if (!controls) return;

  const repeat = controls.querySelector('button[aria-label*="Repeat" i]');
  if (!repeat) {
    removeStaticDetails();
    return;
  }

  let button = document.querySelector('[data-dn-static-details-live]');
  if (!button) {
    button = document.createElement('button');
    button.setAttribute('type', 'button');
    button.setAttribute('data-dn-static-details-live', '');
    button.setAttribute('data-part', 'button');
    button.setAttribute('aria-expanded', 'false');
  }

  setAttrIfChanged(button, 'aria-label', 'Track details');
  setAttrIfChanged(button, 'title', 'Track details');
  setAttrIfChanged(button, 'aria-haspopup', 'dialog');
  setClassIfChanged(button, 'btn btn-ghost dn-btn-ghost dn-btn-md btn-circle hidden sm:inline-flex');
  setHtmlIfChanged(button, staticDetailsMusicHtml);

  let panel = document.querySelector('[data-dn-static-details-popover]');
  if (!panel) {
    panel = document.createElement('section');
    panel.setAttribute('data-dn-static-details-popover', '');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Track details');
    panel.hidden = true;
    panel.innerHTML = '<div data-dn-details-row><span>Source</span><strong data-dn-details-source>-</strong></div><div data-dn-details-row><span>Format</span><strong data-dn-details-format>-</strong></div><div data-dn-details-row><span>Details</span><strong data-dn-details-file>-</strong></div><div data-dn-details-row><span>Scrobble</span><strong data-dn-details-tracking>-</strong></div>';
  }

  if (button.parentElement !== document.body) document.body.append(button);
  if (panel.parentElement !== document.body) document.body.append(panel);

  // The empty stand-in keeps the icon visible, but there is no track to describe, so it stays disabled and closed.
  const idle = !nativePlayer || !nativeTrackActive();
  if (button.disabled !== idle) button.disabled = idle;
  if (idle && !panel.hidden) {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }

  positionStaticDetailsOverlays();

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !window._dnStaticDetailsResizeBound) {
    window._dnStaticDetailsResizeBound = true;
    window.addEventListener('resize', positionStaticDetailsOverlays);
  }

  if (typeof ResizeObserver === 'function') {
    if (!button._dnStaticDetailsResizeObserver || button._dnStaticDetailsObservedRepeat !== repeat) {
      if (button._dnStaticDetailsResizeObserver) button._dnStaticDetailsResizeObserver.disconnect();
      button._dnStaticDetailsResizeObserver = new ResizeObserver(positionStaticDetailsOverlays);
      button._dnStaticDetailsResizeObserver.observe(repeat);
      button._dnStaticDetailsResizeObserver.observe(controls);
      button._dnStaticDetailsObservedRepeat = repeat;
    }
  }

  const source = player.querySelector('.dn-player__source');
  const deckLocal = !source && deckLocalSource(player);
  const sourceText = source ? source.textContent.replace(/\s+/g, ' ').trim() : (deckLocal ? 'Local' : '-');
  const sourceParts = sourceText === '-'
    ? ['-', '-']
    : sourceText.split(/\s*[·|]\s*/).map(part => part.trim()).filter(Boolean);
  const sourceName = sourceParts[0] || '-';
  const sourceFormat = (sourceParts[1] || '-').toUpperCase();
  const sourceSvg = source?.querySelector?.('svg');
  const sourceIcon = sourceSvg?.outerHTML || (deckLocal ? staticLocalSourceIconHtml : '');
  const sourceStyle = sourceSvg && typeof getComputedStyle === 'function' ? getComputedStyle(sourceSvg) : null;
  const escapedSourceName = String(sourceName).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const sourceLabel = panel.querySelector('[data-dn-details-source]');
  if (sourceLabel) {
    setHtmlIfChanged(sourceLabel, sourceName === '-'
      ? '-'
      : `<span data-dn-source-icon>${sourceIcon}</span><span>${escapedSourceName}</span>`);
    // The pill's colour is inherited from the service's wrapper, which the popup lacks, so it is pinned on the copy through CSSOM.
    const copiedIcon = sourceLabel.querySelector('[data-dn-source-icon] svg');
    if (copiedIcon && sourceStyle) {
      setStyleIfChanged(copiedIcon, 'color', sourceStyle.color);
      setStyleIfChanged(copiedIcon, 'stroke', sourceStyle.stroke);
    } else if (copiedIcon && deckLocal) {
      setStyleIfChanged(copiedIcon, 'color', 'rgb(var(--brand-localfiles))');
    }
  }
  let fileDetails = '-';
  let losslessLabel = '';
  let badgeFormat = '';
  const now = nowPlayingMarkup(player);
  if (now && typeof now.querySelectorAll === 'function') {
    const badges = Array.from(now.querySelectorAll('[title]')).slice(0, 32);
    const badge = badges.find(element => {
      const title = element.getAttribute('title') || '';
      return /Lossless|Mbps|kHz|Stereo/i.test(title);
    });
    if (badge) {
      badgeFormat = badge.textContent.trim().toUpperCase();
      const badgeTitle = (badge.getAttribute('title') || '').trim();
      const titleParts = badgeTitle.split(/\s*[·|]\s*/).map(part => part.trim()).filter(Boolean);
      losslessLabel = titleParts.find(part => /^lossless$/i.test(part)) || titleParts.find(part => /lossless/i.test(part)) || '';
      const remainingParts = titleParts.filter(part => part !== losslessLabel);
      fileDetails = remainingParts.join(' · ') || '-';
    }
  }

  const formatText = [sourceFormat !== '-' ? sourceFormat : badgeFormat, losslessLabel].filter(Boolean).join(' · ') || '-';
  const formatLabel = panel.querySelector('[data-dn-details-format]');
  if (formatLabel) setTextIfChanged(formatLabel, formatText);
  const fileLabel = panel.querySelector('[data-dn-details-file]');
  if (fileLabel) setTextIfChanged(fileLabel, fileDetails);

  let trackingText = 'TRACKING';

  const trackingNow = nowPlayingMarkup(player);
  if (trackingNow && typeof trackingNow.querySelectorAll === 'function') {
    const candidates = Array.from(trackingNow.querySelectorAll('span[data-tip], span, p, div, button')).slice(0, 128);
    const statusText = element => [
      element.getAttribute?.('data-tip'),
      element.textContent,
      element.getAttribute?.('aria-label'),
      element.getAttribute?.('title'),
      element.dataset?.scrobble,
      element.dataset?.tracking
    ].filter(Boolean).join(' ').trim().toUpperCase();

    // Ancestors contain their descendants' text, so only the innermost element supplies text; a
    // tooltip wrapper is read from its data-tip instead.
    const isInnermost = element => !element.querySelector?.('span[data-tip], span, p, div, button');
    const statusOf = element => (element.getAttribute?.('data-tip') || '').trim().toUpperCase() || (isInnermost(element) ? statusText(element) : '');

    // A completed badge reads 'Scrobbling to ListenBrainz' in its data-tip; the pending badge reads 'Tracking'.
    const trackedMatch = candidates.find(element => /\b(?:TRACKED|SCROBBLED|SENT|CONFIRMED)\b|^SCROBBLING TO\b/.test(statusOf(element)));
    const trackingMatch = trackedMatch ? null : candidates.find(element => /\b(?:TRACKING|PENDING|WAITING)\b/.test(statusOf(element)));

    const match = trackedMatch || trackingMatch;
    if (trackedMatch) {
      trackingText = 'TRACKED';
    } else if (trackingMatch) {
      trackingText = 'TRACKING';
    }

    if (match) {
      // Climb only through wrappers that hold nothing but the badge, so the title, artist and
      // rating row are never hidden with it. The hide is a scoped CSS rule rather than an inline
      // style, so it lifts automatically when the static player bar is turned off.
      let badge = match;
      const badgeText = match.textContent.trim();
      while (badgeText && badge.parentElement && badge.parentElement !== trackingNow && badge.parentElement.textContent.trim() === badgeText) {
        badge = badge.parentElement;
      }
      setAttrIfChanged(badge, 'data-dn-scrobble-hidden', '');
    }
  }
  const trackingLabel = panel.querySelector('[data-dn-details-tracking]');
  if (trackingLabel) {
    if (trackingText === 'TRACKING') {
      setHtmlIfChanged(trackingLabel, '<span data-dn-scrobble-confirmed><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg><span>TRACKING</span></span>');
    } else if (trackingText === 'TRACKED') {
      setHtmlIfChanged(trackingLabel, '<span data-dn-scrobble-tracked><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg><span>TRACKED</span></span>');
    } else {
      setHtmlIfChanged(trackingLabel, '-');
    }
  }

  if (!button._dnStaticDetailsBound) {
    button._dnStaticDetailsBound = true;
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const opening = panel.hidden;
      panel.hidden = !opening;
      button.setAttribute('aria-expanded', opening ? 'true' : 'false');
      if (opening) positionStaticDetailsOverlays();
    });
  }
}

function syncStaticVolumeDivider() {
  const root = visiblePlayerRoot();
  const tools = root && root.querySelector('.dn-player__tools');
  const volume = tools && tools.querySelector('input[aria-label="Volume"]');
  if (!volume) return;

  // The first rule after Volume in document order is the divider to its right, however the service nests the control.
  const divider = Array.from(tools.querySelectorAll('.dn-player__rule'))
    .find(rule => volume.compareDocumentPosition(rule) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (divider) setAttrIfChanged(divider, 'data-dn-volume-divider-hidden', '');
}

// The popover opens as a sibling of the Skip button. Centring it with a :has() selector made Chromium re-match
// across the bar on every DOM change, so the wrapper is tagged here instead.
function syncStaticSkipRating() {
  const root = visiblePlayerRoot();
  const skip = root && root.querySelector('button[aria-label="Skip by rating"]');
  if (skip && skip.parentElement) setAttrIfChanged(skip.parentElement, 'data-dn-skip-rating', '');
}

const staticMenuItems = [
  { key: 'queue', label: 'Playlist', selector: 'button[aria-label*="queue" i]' },
  { key: 'lyrics', label: 'Lyrics', selector: 'button[aria-label*="lyrics" i]' },
  { key: 'sound', label: 'Sound', selector: 'button[aria-label*="sound" i]' }
];
const staticMenuDotsHtml = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon size-5" aria-hidden="true"><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg>';

function staticMenuOriginal(item) {
  const card = document.querySelector('[data-dn-listening-room-card]');
  if (card) return listeningRoomSource(card, item.key);
  const player = nativePlayerRoot();
  const cluster = player && player.querySelector('.dn-player__tools')?.firstElementChild;
  return cluster ? cluster.querySelector(item.selector) : null;
}

function setStaticMenuOpen(open) {
  const panel = document.querySelector('[data-dn-static-menu-popover]');
  const button = visibleStaticControl('[data-dn-static-menu]');
  if (panel) panel.hidden = !open;
  if (button) setAttrIfChanged(button, 'aria-expanded', open ? 'true' : 'false');
}

function refreshStaticMenuItems() {
  const panel = document.querySelector('[data-dn-static-menu-popover]');
  if (!panel) return;

  for (const item of staticMenuItems) {
    const entry = panel.querySelector(`[data-dn-static-menu-item="${item.key}"]`);
    if (!entry) continue;
    const original = staticMenuOriginal(item);
    const icon = original?.querySelector?.('svg')?.outerHTML || '';
    const card = document.querySelector('[data-dn-listening-room-card]');
    const badge = original?.nextElementSibling;
    const count = card
      ? (item.key === 'queue' ? listeningRoomQueueCount(card) : '')
      : (badge?.classList?.contains('dn-player__count') ? badge.textContent.trim() : '');
    setHtmlIfChanged(entry, `${icon}<span>${item.label}</span>${count ? `<span data-dn-menu-count>${count}</span>` : ''}`);
    const disabled = !nativeTrackActive() || !original || Boolean(original.disabled);
    if (entry.disabled !== disabled) entry.disabled = disabled;
    const checked = card && listeningRoomDrawerTabs[item.key]
      ? playerDrawerShownTab() === listeningRoomDrawerTabs[item.key]
      : Boolean(original && original.getAttribute('aria-pressed') === 'true');
    setAttrIfChanged(entry, 'aria-checked', checked ? 'true' : 'false');
  }
}

function positionStaticMenu() {
  const panel = document.querySelector('[data-dn-static-menu-popover]');
  const button = visibleStaticControl('[data-dn-static-menu]');
  if (!panel || panel.hidden) return;

  const rect = button ? button.getBoundingClientRect() : null;
  if (!rect || rect.width === 0 || rect.height === 0) {
    setStaticMenuOpen(false);
    return;
  }
  setStyleIfChanged(panel, 'left', 'auto');
  setStyleIfChanged(panel, 'right', `${Math.round(Math.max(8, window.innerWidth - rect.right))}px`);
  setStyleIfChanged(panel, 'bottom', `${Math.round(Math.max(8, window.innerHeight - rect.top + 8))}px`);
}

function syncStaticMenu() {
  // The stand-in ships its own More control, so with no service player mounted it is refreshed in place, not removed.
  const cluster = visiblePlayerRoot()?.querySelector('.dn-player__tools')?.firstElementChild;
  if (!cluster) {
    removeStaticMenu();
    return;
  }

  let button = cluster.querySelector('[data-dn-static-menu]');
  if (!button) {
    button = document.createElement('button');
    button.setAttribute('type', 'button');
    button.setAttribute('data-dn-static-menu', '');
    button.setAttribute('data-part', 'button');
    button.setAttribute('aria-expanded', 'false');
  }
  setAttrIfChanged(button, 'aria-label', 'More player options');
  setAttrIfChanged(button, 'title', 'More player options');
  setAttrIfChanged(button, 'aria-haspopup', 'menu');
  setPropIfChanged(button, 'disabled', !nativeTrackActive());
  setClassIfChanged(button, 'btn dn-btn-neutral dn-btn-md btn-square');
  setHtmlIfChanged(button, staticMenuDotsHtml);
  if (button.parentElement !== cluster) cluster.append(button);

  let panel = document.querySelector('[data-dn-static-menu-popover]');
  if (!panel) {
    panel = document.createElement('div');
    panel.setAttribute('data-dn-static-menu-popover', '');
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', 'Player options');
    panel.hidden = true;
    for (const item of staticMenuItems) {
      const entry = document.createElement('button');
      entry.setAttribute('type', 'button');
      entry.setAttribute('role', 'menuitemcheckbox');
      entry.setAttribute('data-dn-static-menu-item', item.key);
      entry.setAttribute('data-part', 'button');
      entry.addEventListener('click', () => {
        const original = staticMenuOriginal(item);
        const card = document.querySelector('[data-dn-listening-room-card]');
        if (original && !original.disabled) {
          if (card && listeningRoomDrawerTabs[item.key]) toggleListeningRoomDrawer(card, item.key);
          else original.click();
        }
        setStaticMenuOpen(false);
      });
      panel.append(entry);
    }
  }
  if (panel.parentElement !== document.body) document.body.append(panel);

  refreshStaticMenuItems();
  positionStaticMenu();

  if (!button._dnStaticMenuBound) {
    button._dnStaticMenuBound = true;
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const current = document.querySelector('[data-dn-static-menu-popover]');
      if (!current) return;
      const opening = current.hidden;
      setStaticMenuOpen(opening);
      if (opening) {
        refreshStaticMenuItems();
        positionStaticMenu();
      }
    });
  }

  if (!document._dnStaticMenuDismissBound) {
    document._dnStaticMenuDismissBound = true;
    document.addEventListener('click', event => {
      const open = document.querySelector('[data-dn-static-menu-popover]');
      if (open && !open.hidden && !open.contains(event.target)) setStaticMenuOpen(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') setStaticMenuOpen(false);
    });
  }
  if (!window._dnStaticMenuResizeBound) {
    window._dnStaticMenuResizeBound = true;
    window.addEventListener('resize', positionStaticMenu);
  }
}

function removeStaticMenu() {
  const button = document.querySelector('[data-dn-static-menu]');
  if (button) button.remove();
  const panel = document.querySelector('[data-dn-static-menu-popover]');
  if (panel) panel.remove();
}

const staticRatingStarPath = 'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z';
const staticRatingLabel = stars => (stars === 1 ? '1 star' : `${stars} stars`);

function staticRatingStarHtml(filled) {
  return `<svg viewBox="0 0 24 24" width="24" height="24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-5" aria-hidden="true"><path d="${staticRatingStarPath}"></path></svg>`;
}

// The service's own rating stars stay in the track metadata, hidden in static mode. They are the
// source of truth: the current rating is the highest pressed star, and each choice clicks its star.
// They are found by their star labels, not the group around them, which the service may label differently.
function staticRatingOriginal(stars) {
  const player = nativePlayerRoot();
  return player ? player.querySelector(`button[aria-label="${staticRatingLabel(stars)}"]`) : null;
}

function staticRatingValue() {
  let value = 0;
  for (let stars = 1; stars <= 5; stars += 1) {
    const original = staticRatingOriginal(stars);
    if (original && original.getAttribute('aria-pressed') === 'true') value = stars;
  }
  return value;
}

function staticRatingsEnabled() {
  if (!nativeTrackActive()) return false;
  for (let stars = 1; stars <= 5; stars += 1) {
    const original = staticRatingOriginal(stars);
    if (original && !original.disabled) return true;
  }
  return false;
}

function setStaticRatingsOpen(open) {
  const panel = document.querySelector('[data-dn-static-ratings-popover]');
  const button = visibleStaticControl('[data-dn-static-ratings]');
  if (panel && panel.hidden !== !open) panel.hidden = !open;
  if (button) setAttrIfChanged(button, 'aria-expanded', open ? 'true' : 'false');
}

function positionStaticRatings() {
  const panel = document.querySelector('[data-dn-static-ratings-popover]');
  const button = visibleStaticControl('[data-dn-static-ratings]');
  if (!panel || panel.hidden) return;

  const rect = button ? button.getBoundingClientRect() : null;
  if (!rect || rect.width === 0 || rect.height === 0) {
    setStaticRatingsOpen(false);
    return;
  }
  const panelWidth = panel.offsetWidth || 180;
  const left = Math.round(rect.left + (rect.width / 2) - (panelWidth / 2));
  setStyleIfChanged(panel, 'left', `${Math.max(8, Math.min(window.innerWidth - panelWidth - 8, left))}px`);
  setStyleIfChanged(panel, 'bottom', `${Math.round(Math.max(8, window.innerHeight - rect.top + 8))}px`);
}

function refreshStaticRatings() {
  const panel = document.querySelector('[data-dn-static-ratings-popover]');
  const button = visibleStaticControl('[data-dn-static-ratings]');
  if (!panel || !button) return;

  const value = staticRatingValue();
  const enabled = staticRatingsEnabled();
  if (button.disabled !== !enabled) button.disabled = !enabled;
  setAttrIfChanged(button, 'aria-label', value ? `Ratings: ${value} of 5 stars` : 'Ratings');
  setAttrIfChanged(button, 'title', 'Ratings');
  setClassIfChanged(button, 'btn dn-btn-neutral dn-btn-md btn-square');
  setHtmlIfChanged(button, staticRatingStarHtml(value > 0));

  const wrap = button.parentElement;
  let badge = wrap.querySelector('[data-dn-static-ratings-count]');
  if (value > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.setAttribute('data-dn-static-ratings-count', '');
      wrap.append(badge);
    }
    setAttrIfChanged(badge, 'aria-hidden', 'true');
    setTextIfChanged(badge, String(value));
  } else if (badge) {
    badge.remove();
  }

  for (let stars = 1; stars <= 5; stars += 1) {
    const item = panel.querySelector(`[data-dn-static-rating-item="${stars}"]`);
    if (!item) continue;
    const filled = stars <= value;
    setAttrIfChanged(item, 'aria-label', staticRatingLabel(stars));
    setAttrIfChanged(item, 'aria-pressed', filled ? 'true' : 'false');
    setHtmlIfChanged(item, staticRatingStarHtml(filled));
    if (item.disabled !== !enabled) item.disabled = !enabled;
  }
}

function syncStaticRatingsButton() {
  // The stand-in ships its own Ratings control, so with no service player mounted it is refreshed in place, not removed.
  const cluster = visiblePlayerRoot()?.querySelector('.dn-player__tools')?.firstElementChild;
  const favourite = cluster && cluster.querySelector('[data-dn-static-favourite]');
  if (!favourite) {
    removeStaticRatings();
    return;
  }

  let button = cluster.querySelector('[data-dn-static-ratings]');
  let wrap = button ? button.parentElement : null;
  if (!button) {
    button = document.createElement('button');
    button.setAttribute('type', 'button');
    button.setAttribute('data-dn-static-ratings', '');
    button.setAttribute('data-part', 'button');
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    wrap = document.createElement('span');
    wrap.append(button);
  }
  setClassIfChanged(wrap, 'relative inline-flex');
  if (favourite.nextElementSibling !== wrap) favourite.after(wrap);

  let panel = document.querySelector('[data-dn-static-ratings-popover]');
  if (!panel) {
    panel = document.createElement('div');
    panel.setAttribute('data-dn-static-ratings-popover', '');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Track rating');
    panel.hidden = true;
    for (let stars = 1; stars <= 5; stars += 1) {
      const item = document.createElement('button');
      item.setAttribute('type', 'button');
      item.setAttribute('data-dn-static-rating-item', String(stars));
      item.setAttribute('data-part', 'button');
      item.addEventListener('click', () => {
        const original = staticRatingOriginal(stars);
        if (original && !original.disabled) original.click();
        setStaticRatingsOpen(false);
      });
      panel.append(item);
    }
  }
  if (panel.parentElement !== document.body) document.body.append(panel);

  if (!nativePlayerRoot()) setStaticRatingsOpen(false);
  refreshStaticRatings();
  positionStaticRatings();

  if (!button._dnStaticRatingsBound) {
    button._dnStaticRatingsBound = true;
    button.addEventListener('click', () => {
      const current = document.querySelector('[data-dn-static-ratings-popover]');
      if (!current) return;
      const opening = current.hidden;
      setStaticRatingsOpen(opening);
      if (opening) {
        refreshStaticRatings();
        positionStaticRatings();
      }
    });
  }

  if (!document._dnStaticRatingsDismissBound) {
    document._dnStaticRatingsDismissBound = true;
    // Capture phase, so a click on another player control closes this popup even when that control stops propagation.
    document.addEventListener('click', event => {
      const open = document.querySelector('[data-dn-static-ratings-popover]');
      const trigger = visibleStaticControl('[data-dn-static-ratings]');
      if (open && !open.hidden && !open.contains(event.target) && !(trigger && trigger.contains(event.target))) setStaticRatingsOpen(false);
    }, true);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') setStaticRatingsOpen(false);
    });
  }
  if (!window._dnStaticRatingsResizeBound) {
    window._dnStaticRatingsResizeBound = true;
    window.addEventListener('resize', positionStaticRatings);
  }
}

function removeStaticRatings() {
  const button = document.querySelector('[data-dn-static-ratings]');
  if (button && button.parentElement) button.parentElement.remove();
  const panel = document.querySelector('[data-dn-static-ratings-popover]');
  if (panel) panel.remove();
}

function removeStaticFavouriteButton() {
  const button = document.querySelector('[data-dn-static-favourite]');
  if (button && button.parentElement) button.remove();
}

// How long the last Listening Room bar is kept once its card is gone. The service mounts its own bar within a few
// frames, so a bar still missing after this means nothing is playing, and the empty bar takes over.
const listeningRoomHandoffMs = 1500;
const listeningRoomHandoffPollMs = 50;
let listeningRoomHandoffTimer = null;

// The service's bar is ready to be shown when it has its title and its cover is drawn: a real address (not the 1x1
// placeholder), loaded, and past the 300 ms fade-in its cover component starts from transparent. Shown any earlier,
// the cover would be empty or half faded under the bar that is being replaced.
function liveBarReady(bar) {
  const title = bar.querySelector('[data-part="player-bar-now"] p')?.textContent.trim();
  if (!title) return false;
  const cover = bar.querySelector('.dn-player__cover img');
  if (!cover) return true;
  const src = cover.getAttribute?.('src') || '';
  if (!src || src.startsWith('data:') || !cover.complete || !(cover.naturalWidth > 1)) return false;
  if (typeof getComputedStyle !== 'function') return true;
  return Number(getComputedStyle(cover).opacity) >= 0.99;
}

function holdListeningRoomHandoff(card) {
  const standIn = document.querySelector('[data-dn-empty-player]');
  if (card || !standIn?._dnMirrorCard || !standIn._dnHadTrack) return false;
  const now = Date.now();
  if (!standIn._dnLostAt) standIn._dnLostAt = now;
  const live = livePlayerRoot();
  if (live && liveBarReady(live)) return false;
  if (now - standIn._dnLostAt >= listeningRoomHandoffMs) return false;
  // Loading a cover changes no node, so the hold is re-checked on a short timer until the bar is ready or time is up.
  if (!listeningRoomHandoffTimer && typeof setTimeout === 'function') {
    listeningRoomHandoffTimer = setTimeout(() => {
      listeningRoomHandoffTimer = null;
      syncPlayerBar();
    }, listeningRoomHandoffPollMs);
  }
  return true;
}

let lastNowPlayingLinks = '';
// Sends the artist and album links of the player on screen only when they change, so Focused Play can link to them.
// The deck supplies them while the Listening Room card is shown; otherwise the service bar does.
function syncNowPlayingLinks() {
  const card = document.querySelector('[data-dn-listening-room-card]');
  let links = { artistHref: '', albumHref: '' };
  if (card) {
    const now = listeningRoomNowPlaying(card);
    links = { artistHref: now?.artistHref || '', albumHref: now?.albumHref || '' };
  } else {
    // The service bar lists the album link before the artist link, as the stand-in does.
    const [album, artist] = document.querySelectorAll(livePlayerLinkSelector);
    links = { artistHref: artist?.getAttribute('href') || '', albumHref: album?.getAttribute('href') || '' };
  }
  const serialized = JSON.stringify(links);
  if (serialized === lastNowPlayingLinks) return;
  lastNowPlayingLinks = serialized;
  ipcRenderer.send('now-playing-links', links);
}

// The Enhanced Player bar stays clickable beside Focused Play, so a metadata link in it closes the overlay as it navigates.
const playerBarLinkSelector = livePlayerLinkSelector + ', [data-dn-empty-player] .dn-player__link[href]';
function closeFocusedPlayForBarLink(event) {
  if (event.target?.closest?.(playerBarLinkSelector)) ipcRenderer.send('focused-play-close');
}

function syncPlayerBar() {
  const visible = playerBarPreferenceEnabled && isAuthenticatedServiceShell();
  const card = syncListeningRoom();
  // Leaving the Listening Room removes the card a moment before the service mounts its own bar. The last bar is kept
  // for that gap, instead of being rebuilt empty and then replaced, so the bar does not flash on the way to another page.
  if (visible && holdListeningRoomHandoff(card)) {
    syncLivePlayerShell(false);
    syncEmptyPlayerContent(true, true);
    return;
  }
  // The hidden Listening Room card can itself be the service's player bar, so its presence there must not
  // suppress the stand-in that replaces it on screen.
  const standIn = visible && (Boolean(card) || !document.querySelector('[data-part="player-bar"]'));
  syncLivePlayerShell(visible && !card);
  syncEmptyPlayerBar(standIn, card);
  syncPlayerVolume();
  syncEmptyPlayerContent(visible, standIn);
  if (visible) {
    syncStaticFavouriteButton();
    syncStaticRatingsButton();
    syncStaticDetailsButton();
    syncStaticVolumeDivider();
    syncStaticSkipRating();
    syncStaticMenu();
  } else {
    removeStaticFavouriteButton();
    removeStaticDetails();
    removeStaticMenu();
    removeStaticRatings();
  }
  if (visible === playerBarVisible) return;
  playerBarVisible = visible;
  refreshOverlayScrollbar();
}

function setupOverlayScrollbar() {
  if (document.getElementById('dn-desktop-overlay-scrollbar')) return () => {};

  const thumb = document.createElement('div');
  thumb.id = 'dn-desktop-overlay-scrollbar';
  thumb.setAttribute('aria-hidden', 'true');
  thumb.style.cssText =
    'position:fixed;z-index:2147483646;right:3px;width:4px;' +
    'border-radius:4px;background:rgba(183,193,182,.62);opacity:0;' +
    'pointer-events:none;cursor:default;touch-action:none;' +
    'transition:opacity 180ms ease';
  document.documentElement.append(thumb);

  const topInset = 54;
  const bottomInset = () => {
    if (!playerBarVisible) return 14;
    const bar = document.querySelector('[data-dn-live-player], [data-dn-empty-player], [data-part="player-bar"]:not([data-dn-player-husk])');
    return 14 + (bar ? Math.max(0, window.innerHeight - bar.getBoundingClientRect().top) : 0);
  };
  let fadeTimer = null;
  let dragging = false;
  let dragStartY = 0;
  let dragStartScroll = 0;
  let frame = 0;
  let revealOnFrame = false;

  const show = () => {
    thumb.style.opacity = '1';
    thumb.style.pointerEvents = 'auto';
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => {
      if (!dragging) {
        thumb.style.opacity = '0';
        thumb.style.pointerEvents = 'none';
      }
    }, 900);
  };

  thumb.addEventListener('pointerenter', () => {
    thumb.style.opacity = '1';
    thumb.style.background = ['dark', 'midnight'].includes(document.documentElement.dataset.theme)
      ? 'rgba(255,255,255,.82)' : 'rgba(90,112,96,.82)';
  });
  thumb.addEventListener('pointerleave', () => {
    thumb.style.background = 'rgba(183,193,182,.62)';
    show();
  });

  const measure = () => {
    const root = document.scrollingElement || document.documentElement;
    const viewportHeight = window.innerHeight || root.clientHeight || 0;
    const scrollHeight = Math.max(root.scrollHeight || 0, document.body?.scrollHeight || 0);
    const scrollTop = root.scrollTop || (root === document.documentElement ? window.scrollY : 0) || 0;
    const maxScroll = Math.max(0, scrollHeight - viewportHeight);
    const trackHeight = Math.max(1, viewportHeight - topInset - bottomInset());
    const thumbHeight = maxScroll > 0
      ? Math.max(28, Math.min(trackHeight, trackHeight * (viewportHeight / scrollHeight)))
      : 0;
    return { root, viewportHeight, scrollHeight, scrollTop, maxScroll, trackHeight, thumbHeight };
  };

  const update = () => {
    const metrics = measure();
    if (metrics.maxScroll <= 1 || metrics.thumbHeight <= 0) {
      thumb.style.display = 'none';
      thumb.style.opacity = '0';
      thumb.style.pointerEvents = 'none';
      return;
    }

    const thumbTop = topInset +
      (Math.min(metrics.maxScroll, metrics.scrollTop) / metrics.maxScroll) *
      (metrics.trackHeight - metrics.thumbHeight);
    thumb.style.display = 'block';
    thumb.style.top = `${Math.round(thumbTop)}px`;
    thumb.style.height = `${Math.round(metrics.thumbHeight)}px`;
    thumb.style.bottom = 'auto';
  };

  // Only user-driven scrolls and resizes reveal the thumb. DOM mutations keep it in sync without
  // revealing it, because live content such as countdowns would otherwise keep it visible forever.
  const scheduleUpdate = (reveal = true) => {
    if (reveal) revealOnFrame = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
      if (revealOnFrame) show();
      revealOnFrame = false;
    });
  };

  window.addEventListener('scroll', () => scheduleUpdate(), { passive: true });
  // Element scrolls, such as the album carousel's arrow paging, must not reveal the thumb, so no
  // capture-phase listener is registered on document. Page scrolls still reach the window listener.
  window.addEventListener('resize', () => scheduleUpdate());
  window.addEventListener('wheel', show, { passive: true });

  thumb.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    dragStartY = event.clientY;
    dragStartScroll = measure().scrollTop;
    thumb.setPointerCapture?.(event.pointerId);
    show();
    event.preventDefault();
  });

  thumb.addEventListener('pointermove', event => {
    if (!dragging) return;
    const metrics = measure();
    const availableTrack = metrics.trackHeight - metrics.thumbHeight;
    if (availableTrack <= 0) return;

    const nextScroll = dragStartScroll +
      ((event.clientY - dragStartY) / availableTrack) * metrics.maxScroll;
    const clampedScroll = Math.max(0, Math.min(metrics.maxScroll, nextScroll));
    if (metrics.root === document.documentElement) {
      window.scrollTo({ top: clampedScroll, behavior: 'auto' });
    } else {
      metrics.root.scrollTop = clampedScroll;
    }
    show();
  });

  const finishDrag = event => {
    dragging = false;
    try {
      thumb.releasePointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture may already be released after pointercancel.
    }
    show();
  };
  thumb.addEventListener('pointerup', finishDrag);
  thumb.addEventListener('pointercancel', finishDrag);

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => scheduleUpdate(false));
    observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
  }

  new MutationObserver(() => scheduleUpdate(false)).observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  update();
  return scheduleUpdate;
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

  const openPreview = (cover, keyboardActivation = false) => {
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
    closeButton.style.opacity = '0';
    closeButton.style.pointerEvents = 'none';
    closeButton.style.transition = 'opacity 120ms ease';

    let artHovered = false;
    let closeHovered = false;
    let suppressInitialHover = !keyboardActivation;
    const showClose = () => {
      closeButton.style.opacity = '1';
      closeButton.style.pointerEvents = 'auto';
    };
    const hideClose = () => {
      if (artHovered || closeHovered || document.activeElement === closeButton) return;
      closeButton.style.opacity = '0';
      closeButton.style.pointerEvents = 'none';
    };

    image.addEventListener('mouseenter', () => {
      artHovered = true;
      if (!suppressInitialHover) showClose();
    });
    image.addEventListener('mousemove', () => {
      if (!artHovered) return;
      suppressInitialHover = false;
      showClose();
    });
    image.addEventListener('mouseleave', () => {
      suppressInitialHover = false;
      artHovered = false;
      hideClose();
    });
    closeButton.addEventListener('mouseenter', () => {
      closeHovered = true;
      showClose();
    });
    closeButton.addEventListener('mouseleave', () => {
      closeHovered = false;
      hideClose();
    });
    closeButton.addEventListener('focus', showClose);
    closeButton.addEventListener('blur', hideClose);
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
    if (keyboardActivation) {
      closeButton.focus();
    } else {
      closeButton.blur();
      hideClose();
    }
    return true;
  };

  const activateCover = event => {
    const cover = event.target?.closest?.(coverSelector);
    if (!cover || cover.parentElement?.closest('a, button, [role="button"]')) return;
    if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
    if (openPreview(cover, event.type === 'keydown')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener('click', activateCover, true);
  window.addEventListener('keydown', activateCover, true);
}

// MediaSession and appearance are sampled without applying styles to remote content.
// Local album covers are served only to the signed-in service session, so Discord cannot fetch them.
// The same session can read the album detail, which carries the MusicBrainz release-group ID that
// the main process uses to build a public Cover Art Archive URL.
const releaseGroupLookups = new Map();
const releaseGroupLookupTimeoutMs = 5000;
const musicBrainzIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function albumDetailUrlForCover(artwork) {
  if (typeof artwork !== 'string') return null;

  let coverUrl;
  try {
    coverUrl = new URL(artwork, location.href);
  } catch {
    return null;
  }
  if (coverUrl.origin !== location.origin) return null;

  const match = coverUrl.pathname.match(/^(.*)\/api\/v3\/covers\/album\/([^/]+)$/);
  return match ? `${coverUrl.origin}${match[1]}/api/v3/library/albums/${match[2]}` : null;
}

async function fetchReleaseGroupId(detailUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), releaseGroupLookupTimeoutMs);
  try {
    const response = await fetch(detailUrl, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Album lookup failed with HTTP ${response.status}`);

    const album = await response.json();
    const releaseGroupId = album?.release_group_mbid;
    return typeof releaseGroupId === 'string' && musicBrainzIdPattern.test(releaseGroupId)
      ? releaseGroupId
      : null;
  } finally {
    clearTimeout(timeout);
  }
}

// Successful lookups are cached per album, including albums without a release group. Failures are
// not cached, so a later track update retries them.
function lookupReleaseGroupId(artwork) {
  const detailUrl = albumDetailUrlForCover(artwork);
  if (!detailUrl) return Promise.resolve(null);

  if (!releaseGroupLookups.has(detailUrl)) {
    releaseGroupLookups.set(detailUrl, fetchReleaseGroupId(detailUrl).catch(() => {
      releaseGroupLookups.delete(detailUrl);
      return null;
    }));
  }
  return releaseGroupLookups.get(detailUrl);
}

window.addEventListener('DOMContentLoaded', () => {
  window.addEventListener('click', handleExternalLink, true);
  window.addEventListener('auxclick', handleExternalLink, true);
  if (document.addEventListener) listenForPlayerVolume(document);
  window.addEventListener('click', event => {
    if (!playerBarPreferenceEnabled) return;
    const player = event.target?.closest?.('[data-dn-live-player], [data-part="player-bar"], [data-dn-empty-player]');
    // The service's Skip by rating popover lives inside its button's wrapper, so its empty space must not open Focused Play.
    if (!player || event.target.closest('button, a, input, select, textarea, [role="button"], [data-dn-static-ratings-popover], [data-dn-skip-rating]')) return;
    ipcRenderer.send('focused-play-toggle');
  }, true);
  window.addEventListener('click', closeFocusedPlayForBarLink, true);
  setupAlbumArtworkPreview();
  refreshOverlayScrollbar = setupOverlayScrollbar();
  syncEnhancedPlayerRootClass();
  // Render bursts can produce many mutation batches per frame. Syncing once per frame, before paint,
  // keeps the sync's layout reads from forcing a style/layout pass after every batch.
  let playerBarFrame = 0;
  // A rating changes only the service's aria-pressed, with no node added or removed. Watching it keeps the stand-in's stars in step without waiting for the 1 s poll.
  new MutationObserver(() => {
    if (playerBarFrame) return;
    playerBarFrame = requestAnimationFrame(() => {
      playerBarFrame = 0;
      syncPlayerBar();
      syncNowPlayingLinks();
    });
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-theme', 'href', 'aria-pressed']
  });
  syncPlayerBar();
  syncNowPlayingLinks();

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
  let trackRevision = 0;

  setInterval(() => {
    reportAppearancePreferences();
    syncPlayerBar();

    const metadata = navigator.mediaSession?.metadata;
    const playbackState = navigator.mediaSession?.playbackState || 'none';

    if (!metadata) {
      if (lastTrack || lastPlaybackState !== playbackState) {
        lastTrack = '';
        lastPlaybackState = playbackState;
        trackRevision++;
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

      // A newer track or playback change supersedes any update still waiting on its album lookup.
      const revision = ++trackRevision;
      const update = {
        title: metadata.title,
        artist: metadata.artist,
        album: metadata.album,
        artwork,
        paused: playbackState !== 'playing'
      };
      lookupReleaseGroupId(artwork).then(releaseGroupId => {
        if (revision !== trackRevision) return;
        ipcRenderer.send('track-update', { ...update, releaseGroupId });
      });
    }
  }, 1000);
});
}
