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
const playerBarScope = ':root :is([data-part="player-bar"], [data-dn-empty-player])';
const staticPlayerBarCss = `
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
    :root [data-part="player-bar"] button[aria-label="Close player"] {
      display: none !important;
    }
    ${playerBarScope} .dn-player__grid {
      display: grid; height: 100%; grid-template-columns: minmax(0, 1fr) auto;
      align-items: center; gap: .75rem; padding: 0 .5rem;
    }
    ${playerBarScope} .dn-player__now { display: flex; min-width: 0; align-items: center; gap: .75rem; }
    ${playerBarScope} .dn-player__now .dn-player__cover { width: 3.25rem; height: 3.25rem; flex-shrink: 0; }
    ${playerBarScope} .dn-player__mono {
      font-family: var(--font-mono); font-size: .6875rem; font-weight: 600; letter-spacing: .14em;
      text-transform: uppercase; color: var(--dn-muted);
    }
    ${playerBarScope} .dn-player__transport { display: flex; flex-direction: column; align-items: center; gap: .25rem; }
    ${playerBarScope} .dn-player__time {
      width: 2.75rem; flex-shrink: 0; font-family: var(--font-mono); font-size: .75rem;
      font-variant-numeric: tabular-nums; color: var(--dn-muted);
    }
    ${playerBarScope} .dn-player__tools { display: none; }
    ${playerBarScope} .dn-player__rule { width: 1px; height: 2.5rem; background: var(--dn-line); }
    ${playerBarScope} .dn-player__source {
      display: inline-flex; height: 2rem; align-items: center; gap: .375rem; padding: 0 .75rem;
      border: 1px solid var(--dn-edge); border-radius: 999px;
      font-size: .8125rem; font-weight: 600; white-space: nowrap;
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
      ${playerBarScope} .dn-player__grid { grid-template-columns: minmax(0, 1fr) auto auto; padding: 0 1rem 0 .4375rem; }
      ${playerBarScope} .dn-player__now .dn-player__cover { width: 4.5rem; height: 4.5rem; }
      ${playerBarScope} .dn-player__transport { width: clamp(12rem, 26vw, 30rem); }
      ${playerBarScope} .dn-player__tools { display: flex; align-items: center; justify-content: flex-end; gap: .75rem; }
    }
    @media (min-width: 768px) and (max-width: 1023.98px) {
      ${playerBarScope} .dn-player__rule { display: none; }
      ${playerBarScope} .dn-player__source { padding: 0 .5rem; }
      ${playerBarScope} .dn-player__source-name {
        position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
      }
    }
    @media (min-width: 1024px) {
      ${playerBarScope} .dn-player__tools { gap: 1rem; }
      ${playerBarScope} .dn-player__source { min-width: 8rem; }
    }
    @media (min-width: 1280px) {
      ${playerBarScope} .dn-player__grid { grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); }
      ${playerBarScope} .dn-player__tools { gap: 1.25rem; }
    }
    :root [data-dn-empty-player] .dn-player__now .flex-wrap > span:first-child > span:first-child {
      min-width: 2.75rem; justify-content: center;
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

function applyStaticPlayerBarCss() {
  if (playerBarPreferenceEnabled && staticPlayerBarCssKey === null) {
    staticPlayerBarCssKey = webFrame.insertCSS(staticPlayerBarCss);
  } else if (!playerBarPreferenceEnabled && staticPlayerBarCssKey !== null) {
    webFrame.removeInsertedCSS(staticPlayerBarCssKey);
    staticPlayerBarCssKey = null;
  }
}

applyStaticPlayerBarCss();
ipcRenderer.on('primary-player-bar-preference', (_event, enabled) => {
  playerBarPreferenceEnabled = enabled === true;
  applyStaticPlayerBarCss();
  syncPlayerBar();
});

// With nothing queued the service unmounts its player, so a stand-in takes its place. Its markup
// and classes mirror the real player bar minus the tabs and phone-only pieces, so the scoped CSS
// above reproduces the same layout. The service's own Svelte-scoped rules need a component hash
// the stand-in lacks, which is why that CSS is repeated under [data-dn-empty-player]. Playback,
// rating, favourite, Queue, Lyrics and Sound are native disabled, so the service dims them as it
// does with no track. Shuffle, Repeat and Skip by rating are disabled too, since no live state is wired to them. Seek is
// inert. Volume looks usable but is not wired to the service. Source and file type carry aria-disabled for
// assistive tech only. The stand-in sits on body, outside the service's Svelte tree, so the service
// never reconciles or removes it.
const emptyPlayerBarHtml = `
  <div class="dn-player__grid">
    <div class="dn-player__now" data-part="player-bar-now">
      <div class="relative overflow-hidden shrink-0 bg-base-200 rounded-sm sleeve-shadow dn-player__cover">
        <div aria-hidden="true" data-testid="cover-placeholder" class="pointer-events-none absolute inset-0 flex items-center justify-center text-(--color-cover-ink)" style="background-image: linear-gradient(315deg, var(--color-cover-3), var(--color-cover-2));">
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
        <p class="truncate text-xs text-muted md:text-[0.8125rem]">-<span class="px-1" aria-hidden="true">·</span>-</p>
        <p class="dn-player__mono mt-0.5 hidden sm:block">Track - of -</p>
        <div class="mt-1 hidden items-center gap-1.5 sm:flex">
          <span class="inline-flex items-center -ml-1.5">
            <button type="button" aria-label="Favourite" title="Favourite" data-part="button" class="btn btn-ghost dn-btn-ghost text-error btn-xs btn-square" disabled>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-heart size-3.5" aria-hidden="true"><path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"></path></svg>
            </button>
            <div role="group" aria-label="Track rating unavailable" class="inline-flex shrink-0 items-center hidden lg:inline-flex">
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="1 star" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="2 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="3 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="4 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
              <button type="button" class="btn btn-ghost dn-btn-ghost btn-square btn-xs" aria-label="5 stars" aria-pressed="false" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-star size-3.5 text-[color:var(--dn-quiet-ink,var(--dn-line))]" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path></svg></button>
            </div>
          </span>
          <span class="inline-flex flex-wrap items-center gap-1">
            <span class="inline-flex" title="No file">
              <span class="inline-flex gap-1 shrink-0 items-center whitespace-nowrap leading-none h-5 rounded-full px-1.5 border text-xs font-bold tracking-wide uppercase border-base-300 text-muted" aria-disabled="true">-</span>
            </span>
          </span>
        </div>
      </div>
    </div>
    <div class="dn-player__transport" data-part="player-bar-controls">
      <div class="flex items-center gap-1 sm:gap-2.5">
        <div class="relative hidden sm:block">
          <button type="button" aria-label="Skip by rating" title="Skip by rating" aria-pressed="false" data-dn-control="skip" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md rounded-full [&>svg]:size-5 btn-circle" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-list-filter size-4" aria-hidden="true"><path d="M2 5h20"></path><path d="M6 12h12"></path><path d="M9 19h6"></path></svg></button>
        </div>
        <button type="button" aria-pressed="false" aria-label="Toggle shuffle" title="Toggle shuffle" data-dn-control="shuffle" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle hidden sm:inline-flex" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-shuffle size-5" aria-hidden="true"><path d="m18 14 4 4-4 4"></path><path d="m18 2 4 4-4 4"></path><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"></path><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"></path><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"></path></svg></button>
        <button type="button" aria-label="Previous" title="Previous" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle [&_svg]:fill-current" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-skip-back size-5" aria-hidden="true"><path d="M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z"></path><path d="M3 20V4"></path></svg></button>
        <button type="button" aria-label="Play" title="Play" data-part="button" class="btn dn-btn-action btn-lg btn-circle [&_svg]:fill-current" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-play size-6" aria-hidden="true"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"></path></svg></button>
        <button type="button" aria-label="Next" title="Next" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle [&_svg]:fill-current" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-skip-forward size-5" aria-hidden="true"><path d="M21 4v16"></path><path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z"></path></svg></button>
        <button type="button" aria-pressed="false" aria-label="Repeat: off" title="Repeat: off" data-dn-control="repeat" data-part="button" class="btn btn-ghost dn-btn-ghost dn-btn-md btn-circle hidden sm:inline-flex" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-repeat size-5" aria-hidden="true"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg></button>
      </div>
      <div class="hidden w-full items-center gap-2.5 sm:flex">
        <span class="dn-player__time text-right">0:00</span>
        <input type="range" class="dn-range min-w-0 flex-1" min="0" max="1" value="0" step="any" aria-label="Seek" inert style="--fill: 0%;">
        <span class="dn-player__time">0:00</span>
      </div>
    </div>
    <div class="dn-player__tools">
      <div class="flex items-center gap-2">
        <span class="relative inline-flex">
          <button type="button" aria-pressed="false" aria-label="Toggle queue" title="Toggle queue" data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-list-music size-5" aria-hidden="true"><path d="M16 5H3"></path><path d="M11 12H3"></path><path d="M11 19H3"></path><path d="M21 16V5"></path><circle cx="18" cy="16" r="3"></circle></svg></button>
        </span>
        <button type="button" aria-pressed="false" aria-label="Toggle lyrics" title="Toggle lyrics" data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-file-text size-5" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"></path><path d="M14 2v5a1 1 0 0 0 1 1h5"></path><path d="M10 9H8"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg></button>
        <span class="relative inline-flex">
          <button type="button" aria-pressed="false" aria-label="Toggle sound" title="Toggle sound" data-part="button" class="btn dn-btn-neutral dn-btn-md btn-square" disabled><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-sliders-horizontal size-5" aria-hidden="true"><path d="M10 5H3"></path><path d="M12 19H3"></path><path d="M14 3v4"></path><path d="M16 17v4"></path><path d="M21 12h-9"></path><path d="M21 19h-5"></path><path d="M21 5h-7"></path><path d="M8 10v4"></path><path d="M8 12H3"></path></svg></button>
        </span>
      </div>
      <span class="dn-player__rule"></span>
      <div class="flex flex-col gap-1">
        <span class="hidden items-baseline justify-between lg:flex" aria-hidden="true"><span class="text-xs font-semibold">Volume</span> <span class="dn-player__mono">100</span></span>
        <input type="range" class="dn-range w-20 lg:w-28" min="0" max="100" value="100" aria-label="Volume" style="--fill: 100%;">
      </div>
      <span class="dn-player__rule"></span>
      <span class="dn-player__source" aria-disabled="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide-icon lucide lucide-music size-4" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>
        <span class="dn-player__source-name">-</span>
        <span class="dn-player__source-name" aria-hidden="true">·</span>
        <span class="dn-player__source-name font-mono uppercase">-</span></span>
    </div>
  </div>
`;

function syncEmptyPlayerBar(show) {
  const standIn = document.querySelector('[data-dn-empty-player]');
  if (show && !standIn) {
    const bar = document.createElement('section');
    bar.setAttribute('data-dn-empty-player', '');
    bar.setAttribute('aria-label', 'Player, nothing playing');
    bar.innerHTML = emptyPlayerBarHtml;

    document.body.append(bar);
  } else if (!show && standIn) {
    standIn.remove();
  }
}

function syncPlayerBar() {
  const visible = playerBarPreferenceEnabled && isAuthenticatedServiceShell();
  syncEmptyPlayerBar(visible && !document.querySelector('[data-part="player-bar"]'));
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
    'border-radius:4px;background:rgba(183,193,182,.62);opacity:0;'
    'pointer-events:none;cursor:default;touch-action:none;' +
    'transition:opacity 180ms ease';
  document.documentElement.append(thumb);

  const topInset = 54;
  const bottomInset = () => {
    if (!playerBarVisible) return 14;
    const bar = document.querySelector('[data-part="player-bar"], [data-dn-empty-player]');
    return 14 + (bar ? Math.max(0, window.innerHeight - bar.getBoundingClientRect().top) : 0);
  };
  let fadeTimer = null;
  let dragging = false;
  let dragStartY = 0;
  let dragStartScroll = 0;
  let frame = 0;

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

  const scheduleUpdate = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
      show();
    });
  };

  window.addEventListener('scroll', scheduleUpdate, { passive: true });
  document.addEventListener('scroll', scheduleUpdate, { passive: true, capture: true });
  window.addEventListener('resize', scheduleUpdate);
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
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
  }

  new MutationObserver(scheduleUpdate).observe(document.documentElement, {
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
window.addEventListener('DOMContentLoaded', () => {
  window.addEventListener('click', handleExternalLink, true);
  window.addEventListener('auxclick', handleExternalLink, true);
  setupAlbumArtworkPreview();
  refreshOverlayScrollbar = setupOverlayScrollbar();
  new MutationObserver(syncPlayerBar).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-theme']
  });
  syncPlayerBar();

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
    syncPlayerBar();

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
