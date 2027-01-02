'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const hueGap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// Runs the shipped artwork palette picker on a synthetic 64x64 cover. Each fill is [rgb, share], and the shares sum to 1.
const artworkPalette = fills => {
  const shell = read('preload/primary-shell-preload.js');
  const section = (start, end) => {
    const from = shell.indexOf(start);
    const to = shell.indexOf(end, from);
    assert.notEqual(from, -1, `missing ${start}`);
    assert.notEqual(to, -1, `missing ${end}`);
    return shell.slice(from, to);
  };
  const pixels = [];
  fills.forEach(([rgb, share], index) => {
    const count = index === fills.length - 1 ? 4096 - pixels.length / 4 : Math.round(4096 * share);
    for (let i = 0; i < count; i += 1) pixels.push(...rgb, 255);
  });
  const context = { drawImage() {}, getImageData: () => ({ data: Uint8ClampedArray.from(pixels) }) };
  const { buildFocusedPlayPalette, focusedPlayOklch } = new Function('document', [
    section('  const focusedPlayLuminance', '  const sampleFocusedPlayPalette'),
    section('  const focusedPlayLinear', '  const focusedPlayRgb'),
    'return { buildFocusedPlayPalette, focusedPlayOklch };',
  ].join('\n'))({ createElement: () => ({ getContext: () => context }) });
  return { stops: buildFocusedPlayPalette({}), oklch: focusedPlayOklch };
};

test('Focused Play is a primary-shell overlay with a title-bar-safe close control', () => {
  const shell = read('preload/primary-shell-preload.js');
  const main = read('main/ipc/focusedPlay.js');

  assert.match(shell, /focusedPlay\.id = 'dn-focused-play';/);
  assert.match(shell, /focusedPlay\.setAttribute\('aria-label', 'Focused Play'\)/);
  assert.match(shell, /focusedPlayClose\.setAttribute\('aria-label', 'Close Focused Play'\)/);
  assert.match(shell, /if \(event\.isTrusted\) ipcRenderer\.send\('focused-play-close'\)/);
  assert.match(shell, /setFocusedPlayArtwork\(focusedPlayArtwork, track\.artwork\)/);
  assert.match(main, /ipcMain\.on\('focused-play-close', event => \{/);

  assert.match(shell, /#dn-focused-play \{\s*position: fixed; inset: 0 0 var\(--dn-focused-bottom, 0px\) 0; z-index: 55;/);
  assert.match(shell, /#dn-focused-play \.dn-focused-play__close,\s*#dn-focused-play \.dn-focused-play__visualizer-toggle \{\s*position: absolute; top: 10px; -webkit-app-region: no-drag;/);
  assert.match(shell, /#dn-focused-play \.dn-focused-play__close \{ left: 10px; \}/);
  assert.match(shell, /#dn-prototype-titlebar \{[^}]*-webkit-app-region: drag;/);
  assert.match(shell, /html\.dn-focused-play-open #dn-prototype-titlebar \{ z-index: 53; \}/);
});

test('the service update notice is hidden under Focused Play and clears the top bar otherwise', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /html\.dn-focused-play-open \[role="status"\]\.banner-enter \{ display: none !important; \}/);
  assert.match(shell, /html:not\(\.dn-focused-play-open\) \[role="status"\]\.banner-enter \{ margin-top: calc\(40px \+ 0\.5rem\) !important; \}/);
  assert.doesNotMatch(shell, /\[role="status"\] \{/);
});

test('Focused Play opens from the enhanced player negative space', () => {
  const remote = read('preload/primary-remote-preload.js');
  const main = read('main/ipc/focusedPlay.js');
  const shell = read('preload/primary-shell-preload.js');

  assert.match(remote, /closest\?\.\('\[data-dn-live-player\], \[data-part="player-bar"\], \[data-dn-empty-player\]'\)/);
  assert.match(remote, /ipcRenderer\.send\('focused-play-toggle'\)/);
  assert.match(main, /ipcMain\.on\('focused-play-toggle'/);
  assert.match(main, /sendFocusedPlayState\(\)/);
  assert.match(main, /ipcMain\.handle\('focused-play-state'/);
  assert.match(shell, /ipcRenderer\.invoke\('focused-play-state'\)\.then\(renderFocusedPlay\)/);
});

test('Focused Play opens only from the Enhanced Media Player bar', () => {
  const remote = read('preload/primary-remote-preload.js');
  const main = read('main/ipc/focusedPlay.js');
  const player = read('main/ipc/player.js');

  assert.match(remote, /window\.addEventListener\('click', event => \{\s*if \(!playerBarPreferenceEnabled\) return;\s*const player = event\.target\?\.closest/);
  assert.match(main, /state\.focusedPlayOpen = !state\.focusedPlayOpen && Boolean\(state\.latestTrack\?\.title\) &&\s*serverConfig\.getStaticPlayerBarEnabled\(\);/);
  assert.match(player, /if \(!isEnabled && state\.focusedPlayOpen\) \{\s*state\.focusedPlayOpen = false;\s*sendFocusedPlayState\(\);\s*\}/);
});

test('a separate toggle beside the close chevron turns the visualizer on inside Focused Play only', () => {
  const shell = read('preload/primary-shell-preload.js');
  const remote = read('preload/primary-remote-preload.js');

  assert.match(shell, /const focusedPlayContent = document\.createElement\('div'\);/);
  assert.match(shell, /focusedPlayVisualizerToggle = document\.createElement\('button'\);/);
  assert.match(shell, /focusedPlayVisualizerToggle\.className = 'dn-focused-play__visualizer-toggle';/);
  assert.doesNotMatch(shell, /focusedPlayVisualizerToggle\.setAttribute\('aria-pressed'/);
  assert.match(shell, /focusedPlayVisualizerToggle\.addEventListener\('click', toggleFocusedPlayVisualizer\);/);
  assert.match(shell, /focusedPlay\.append\(focusedPlayVisualizerCanvas, focusedPlayClose, focusedPlayVisualizerToggle, focusedPlayContent\);/);
  assert.match(shell, /const toggleFocusedPlayVisualizer = \(\) => \{\s*if \(focusedPlayVisualizerOn\) stopFocusedPlayVisualizer\(\);\s*else startFocusedPlayVisualizer\(\);/);
  assert.match(shell, /focusedPlay\.setAttribute\('data-visualizer', ''\);\s*syncFocusedPlayVisualizerToggle\(\);/);
  assert.match(shell, /focusedPlay\?\.removeAttribute\('data-visualizer'\);\s*syncFocusedPlayVisualizerToggle\(\);/);
  assert.match(shell, /#dn-focused-play \.dn-focused-play__visualizer-toggle \{ left: calc\(10px \+ 2rem \+ 0\.5rem\); \}/);
  assert.match(shell, /focusedPlayArtFrame = document\.createElement\('div'\);/);
  assert.doesNotMatch(shell, /focusedPlayArtFrame\.addEventListener\('click'/);
  assert.doesNotMatch(remote, /visualizer/i);
});

test('the close and visualizer buttons darken on hover in light mode', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /html\[data-theme="light"\] #dn-focused-play \.dn-focused-play__close:hover, html\[data-theme="light"\] #dn-focused-play \.dn-focused-play__visualizer-toggle:hover \{ background: rgba\(0, 0, 0, 0\.12\); \}/);
});

test('the visualizer toggle names the view it switches to and drops aria-pressed', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const syncFocusedPlayVisualizerToggle = \(\) => \{\s*const toggle = focusedPlayVisualizerToggle;\s*if \(!toggle\) return;\s*const label = focusedPlayVisualizerOn \? 'Show album art' : 'Show visualizer';\s*toggle\.setAttribute\('aria-label', label\);\s*toggle\.title = label;/);
  assert.match(shell, /focusedPlayVisualizerTogglePath\.setAttribute\('d', focusedPlayVisualizerOn\s*\? 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0M21 15l-3\.086-3\.086a2 2 0 0 0-2\.828 0L6 21'\s*: 'M5 19V11M10 19V5M15 19v-6M20 19V9'\);/);
  assert.match(shell, /focusedPlayVisualizerTogglePath = document\.createElementNS\(icon\.namespaceURI, 'path'\);\s*icon\.append\(focusedPlayVisualizerTogglePath\);\s*focusedPlayVisualizerToggle\.append\(icon\);\s*focusedPlayVisualizerToggle\.addEventListener\('click', toggleFocusedPlayVisualizer\);\s*syncFocusedPlayVisualizerToggle\(\);/);
  assert.doesNotMatch(shell, /Toggle visualizer|focusedPlayVisualizerToggle\.setAttribute\('aria-pressed'/);
});

test('the visualizer toggle is dim at rest like the close chevron in both views', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /#dn-focused-play \.dn-focused-play__close,\s*#dn-focused-play \.dn-focused-play__visualizer-toggle \{[^}]*opacity: \.35; transition: opacity 200ms ease;/);
  assert.match(shell, /#dn-focused-play:hover \.dn-focused-play__visualizer-toggle, #dn-focused-play \.dn-focused-play__visualizer-toggle:focus-visible \{ opacity: 1; \}/);
  assert.doesNotMatch(shell, /visualizer-toggle\[aria-pressed/);
});

test('the LED meter stops when Focused Play closes and stays on across track changes', () => {
  const shell = read('preload/primary-shell-preload.js');
  const render = shell.match(/const renderFocusedPlay = state => \{[\s\S]*?\n  \};\n/)?.[0] ?? '';

  assert.notEqual(render, '');
  assert.match(shell, /const finishFocusedPlayClose = \(\) => \{\s*stopFocusedPlayVisualizer\(\);/);
  assert.doesNotMatch(render, /Visualizer/);
  assert.match(render, /focusedPlayArtFrame\.hidden = !track\.artwork;/);
});

test('stopping the LED meter cancels its frame and releases the display capture', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const stopFocusedPlayVisualizer = \(\) => \{\s*focusedPlayVisualizerOn = false;\s*cancelAnimationFrame\(focusedPlayVisualizerFrame\);[\s\S]*?stopFocusedPlayCapture\(\);\s*\};/);
  assert.match(shell, /const stopFocusedPlayCapture = \(\) => \{\s*focusedPlayCaptureRequest \+= 1;\s*focusedPlayCaptureSource\?\.disconnect\(\);\s*focusedPlayCaptureSource = null;\s*focusedPlayCaptureStream\?\.getTracks\(\)\.forEach\(track => track\.stop\(\)\);/);
  assert.doesNotMatch(shell, /audioContext\.close\(/);
});

test('the LED meter captures only this page audio, starting when the meter turns on', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const startFocusedPlayVisualizer = \(\) => \{[\s\S]*?startFocusedPlayCapture\(\);/);
  assert.match(shell, /navigator\.mediaDevices\.getDisplayMedia\(\{ audio: true, video: true \}\)/);
  assert.match(shell, /focusedPlayCaptureSource = focusedPlayAudioContext\.createMediaStreamSource\(new MediaStream\(stream\.getAudioTracks\(\)\)\);/);
  assert.match(shell, /focusedPlayCaptureSource\.connect\(focusedPlayAnalyser\);/);
  assert.match(shell, /const dropFocusedPlay = \(\) => \{\s*\/\/[^\n]*\n\s*stopFocusedPlayCapture\(\);/);
  assert.doesNotMatch(shell, /createMediaElementSource|captureStream|querySelectorAll\('audio'\)|createMediaStreamSource\([^;]*destination/);
});

test('a stale or denied capture cannot leave a stream running or the meter on', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /if \(request !== focusedPlayCaptureRequest\) \{\s*stream\.getTracks\(\)\.forEach\(track => track\.stop\(\)\);\s*return;\s*\}/);
  assert.match(shell, /\.catch\(error => \{\s*if \(request !== focusedPlayCaptureRequest\) return;\s*console\.warn\('\[Focused Play visualizer\] audio capture unavailable', error\);\s*stopFocusedPlayVisualizer\(\);\s*\}\);/);
});

test('display capture is approved only for the open Focused Play page frame and returns its audio alone', () => {
  const main = read('main.js');
  const trust = read('main/trust.js');

  assert.match(trust, /function isFocusedPlayCaptureRequest\(request\) \{\s*if \(!state\.focusedPlayOpen \|\| !state\.remoteView \|\| !state\.mainWindow\) return false;/);
  assert.match(trust, /if \(!configuredIdentity \|\| configuredIdentity !== state\.remoteServerIdentity\) return false;\s*try \{\s*return isDisplayCaptureFromOrigin\(request, state\.remoteView\.webContents, new URL\(configuredUrl\)\.origin\);/);
  assert.match(trust, /setDisplayMediaRequestHandler\(\(request, callback\) => \{\s*if \(!isFocusedPlayCaptureRequest\(request\)\) \{\s*callback\(null\);\s*return;\s*\}/);
  assert.match(trust, /callback\(\{ video: request\.frame, audio: request\.frame, enableLocalEcho: true \}\);/);
  assert.match(main, /createTrust\(\{\s*state: viewState,\s*serverConfig,\s*getServerIdentity,\s*session: electronSession\s*\}\);/);
  assert.match(main, /registerPreloadScripts\(\{[\s\S]*?\}\);\s*registerDisplayMediaHandler\(\);\s*createWindow\(\);/);
});

test('the saved first view opens Focused Play on album art or the visualizer, and track updates keep the current view', () => {
  const shell = read('preload/primary-shell-preload.js');
  const render = shell.match(/const renderFocusedPlay = state => \{[\s\S]*?\n  \};\n/)?.[0] ?? '';
  const apply = shell.match(/const applyFocusedPlayFirstView = view => \{[\s\S]*?\n  \};\n/)?.[0] ?? '';

  assert.match(apply, /if \(focusedPlayVisualizerOn\) stopFocusedPlayVisualizer\(\);\s*if \(view === 'visualizer'\) startFocusedPlayVisualizer\(\);/);
  assert.match(render, /const opening = focusedPlay\.hidden \|\| focusedPlay\.hasAttribute\('data-closing'\);/);
  assert.match(render, /if \(opening\) \{\s*closeListeningRoomDrawer\(\);[\s\S]*?applyFocusedPlayFirstView\(state\.view\);/);
  // The view is set before the overlay is revealed, so its content is never styled at full opacity and then faded to the meter.
  assert.ok(render.indexOf('applyFocusedPlayFirstView(state.view)') < render.indexOf('focusedPlay.hidden = false;'));
  assert.equal(render.match(/applyFocusedPlayFirstView\(/g).length, 1);
  assert.doesNotMatch(render, /applyFocusedPlayFirstView\((?!state\.view\))/);
});

test('main process sends the saved first view and guards both preference channels to local content', () => {
  const focusedPlay = read('main/focusedPlay.js');
  const focusedPlayIpc = read('main/ipc/focusedPlay.js');
  const localPreload = read('preload/local-preload.js');

  assert.match(focusedPlay, /function focusedPlayState\(\) \{\s*return \{\s*open: state\.focusedPlayOpen,\s*view: serverConfig\.getFocusedPlayView\(\),/);
  assert.match(focusedPlayIpc, /ipcMain\.handle\('get-focused-play-view', event => \{\s*if \(!isLocalContentSender\(event\)\) \{\s*throw new Error\('Unauthorized Focused Play preference request\.'\);\s*\}\s*return serverConfig\.getFocusedPlayView\(\);/);
  assert.match(focusedPlayIpc, /ipcMain\.handle\('set-focused-play-view', \(event, view\) => \{\s*if \(!isLocalContentSender\(event\)\) \{\s*throw new Error\('Unauthorized Focused Play preference update\.'\);\s*\}\s*serverConfig\.setFocusedPlayView\(view\);\s*return serverConfig\.getFocusedPlayView\(\);/);
  assert.match(localPreload, /getFocusedPlayView: \(\) => ipcRenderer\.invoke\('get-focused-play-view'\)/);
  assert.match(localPreload, /setFocusedPlayView: view => ipcRenderer\.invoke\('set-focused-play-view', view\)/);
});

test('Settings lists Album art and Visualizer under Focused Play, saves immediately, and rolls back on failure', () => {
  const html = read('assets/settings.html');
  const settings = read('assets/settings.js');

  assert.match(html, /<section class="settings-section" aria-labelledby="focused-play-title">[\s\S]*?<h3 id="focused-play-title">Focused Play<\/h3>/);
  assert.match(html, /<input id="focused-play-view-album-art" type="radio" name="focused-play-view" value="album-art" disabled>/);
  assert.match(html, /<input id="focused-play-view-visualizer" type="radio" name="focused-play-view" value="visualizer" disabled>/);
  assert.match(html, /id="focused-play-status-message"[^>]*role="status"/);
  assert.match(settings, /let savedFocusedPlayView = 'album-art';/);
  assert.match(settings, /savedFocusedPlayView = await window\.serverAPI\.getFocusedPlayView\(\);/);
  assert.match(settings, /savedFocusedPlayView = await window\.serverAPI\.setFocusedPlayView\(input\.value\);/);
  assert.match(settings, /finally \{\s*if \(request === focusedPlayViewRequest\) showFocusedPlayView\(savedFocusedPlayView\);\s*\}/);
  assert.match(settings, /Unable to load Focused Play\. Close and reopen settings to try again\./);
});

test('the LED meter fills the whole overlay and cross-fades with the artwork and metadata', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /#dn-focused-play \.dn-focused-play__visualizer \{\s*position: absolute; inset: 0; display: block; width: 100%; height: 100%; pointer-events: none;/);
  assert.match(shell, /#dn-focused-play\[data-visualizer\] \.dn-focused-play__visualizer \{ opacity: 1; \}/);
  assert.match(shell, /#dn-focused-play \.dn-focused-play__content \{ transition: opacity 400ms ease, visibility 400ms ease; \}/);
  assert.match(shell, /#dn-focused-play\[data-visualizer\] \.dn-focused-play__content \{ opacity: 0; visibility: hidden; \}/);
  assert.match(shell, /#dn-focused-play \.dn-focused-play__art \{\s*display: block; flex: none; width: var\(--dn-focused-art\);[^}]*aspect-ratio: 1; overflow: hidden;/);
  assert.match(shell, /html\.dn-focused-play-open\.dn-side-drawer-open\.dn-focused-play-settled #dn-focused-play \.dn-focused-play__art \{/);
  assert.doesNotMatch(shell, /#dn-focused-play img \{/);
  assert.match(shell, /const syncFocusedPlayVisualizerSize = \(\) => \{\s*const canvas = focusedPlayVisualizerCanvas;[\s\S]*?const width = canvas\.clientWidth;/);
  assert.match(shell, /new ResizeObserver\(\(\) => \{\s*if \(focusedPlayVisualizerOn\) syncFocusedPlayVisualizerSize\(\);\s*\}\)\.observe\(focusedPlayVisualizerCanvas\);/);
});

test('the visualizer draws round dots over the artwork with no dark canvas wash', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.doesNotMatch(shell, /rgba\(8, 10, 12, 0\.45\)/);
  assert.match(shell, /const drawFocusedPlayVisualizer = \(\) => \{\s*const \{ width, height \} = focusedPlayVisualizerSize;\s*const context = focusedPlayCanvasContext;\s*context\.clearRect\(0, 0, width, height\);\s*const pad/);
  assert.match(shell, /const pitch = innerHeight \/ focusedPlayLedRows;/);
  assert.match(shell, /const dotRadius = pitch \* 0\.31;/);
  assert.match(shell, /context\.beginPath\(\);\s*context\.arc\(x, y, dotRadius, 0, Math\.PI \* 2\);\s*context\.fill\(\);/);
  assert.doesNotMatch(shell, /context\.fillRect\(x, y, barWidth, ledHeight\)/);
});

test('the visualizer rings each lit LED with a faint 2px inner outline on dark and midnight themes only', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const outlined = document\.documentElement\.dataset\.theme !== 'light';/);
  assert.match(shell, /context\.strokeStyle = 'rgba\(184, 239, 100, 0\.35\)';\s*context\.lineWidth = 2;/);
  assert.match(shell, /context\.arc\(x, y, dotRadius, 0, Math\.PI \* 2\);\s*context\.fill\(\);\s*if \(outlined\) \{\s*context\.beginPath\(\);\s*context\.arc\(x, y, dotRadius - 1, 0, Math\.PI \* 2\);\s*context\.stroke\(\);\s*\}/);
  assert.doesNotMatch(shell, /shadowBlur|createRadialGradient|drawImage\(glow|dotRadius \+ 1/);
});

test('the artwork eases back to centre when the drawer closes, so its transitions sit on the base rules', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /#dn-focused-play \{\s*position: fixed;[^}]*padding: calc\(40px \+ 1rem\) 2rem 1rem;\s*transition: padding 400ms cubic-bezier\(\.2, \.8, \.2, 1\);/);
  assert.match(shell, /#dn-focused-play \.dn-focused-play__art \{[^}]*margin-bottom: 1\.5rem;\s*transition: width 400ms cubic-bezier\(\.2, \.8, \.2, 1\);/);
  assert.doesNotMatch(shell, /dn-focused-play-settled #dn-focused-play[^{]*\{[^}]*transition:/);
});

test('the visualizer spaces dots equally on both axes and merges bands when the width is short', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const columns = Math\.max\(1, Math\.min\(focusedPlayBandCount, Math\.floor\(innerWidth \/ pitch\)\)\);/);
  assert.match(shell, /const left = pad \+ \(innerWidth - columns \* pitch\) \/ 2;/);
  assert.match(shell, /const x = left \+ \(column \+ 0\.5\) \* pitch;/);
  assert.match(shell, /const y = pad \+ innerHeight - \(row \+ 0\.5\) \* pitch;/);
  assert.doesNotMatch(shell, /const slot = |rowHeight|innerWidth \/ focusedPlayBandCount/);
  assert.match(shell, /const focusedPlayColumnBands = \(column, columns\) => \[\s*Math\.floor\(\(column \* focusedPlayBandCount\) \/ columns\),\s*Math\.floor\(\(\(column \+ 1\) \* focusedPlayBandCount\) \/ columns\),\s*\];/);
  assert.match(shell, /level = Math\.max\(level, focusedPlayLevels\[band\]\);/);
  assert.match(shell, /peak = Math\.max\(peak, focusedPlayPeaks\[band\]\);/);
});

test('the floating sidebar keeps its width, padding and rounded edges during Focused Play', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /html\.dn-enhanced-player\.dn-side-drawer-open:not\(\.dn-focused-page-full\) \.dn-side-drawer \{\s*top: 40px !important;\s*right: 0 !important;/,
    'the docked column applies only once Focused Play has released the full-width page');
  assert.match(shell, /html\.dn-focused-play-open\.dn-side-drawer-open\.dn-focused-visualizer \.dn-side-drawer \{\s*right: var\(--dn-focused-pad\) !important;\s*bottom: calc\(var\(--dn-focused-bottom, 0px\) \+ 0\.75rem \+ 2rem\) !important;\s*\}/,
    'the visualizer state places the floating card at the transparent drawer content inset and lifts its bottom edge by the transparent bottom padding');
  assert.match(shell, /html\.dn-focused-play-open\.dn-side-drawer-open:not\(\.dn-focused-visualizer\) \.dn-side-drawer \{\s*width: calc\(var\(--dn-dock-width, min\(28rem, 100vw\)\) \+ var\(--dn-focused-pad\) - 0\.75rem\) !important;\s*padding: 0 calc\(var\(--dn-focused-pad\) - 0\.75rem\) 2rem 0 !important;\s*\}/,
    'the widening and padding over the artwork are scoped out while the visualizer is on');
  const placement = shell.match(/html\.dn-focused-play-open\.dn-side-drawer-open \.dn-side-drawer,\s*html\.dn-focused-play-open\.dn-side-drawer-open\.dn-enhanced-player \.dn-side-drawer \{([^}]*)\}/);
  assert.ok(placement, 'the placement rule for the Focused Play drawer exists');
  assert.doesNotMatch(placement[1], /(?:^|[\s;])(?:width|padding|background|border|border-radius|box-shadow):/,
    'the placement rule that applies in both states leaves the card sizing and backing to the service style');
});

test('the sidebar keeps its floating backing while the visualizer is on and is transparent only over the artwork', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.doesNotMatch(shell, /z-index: 56 !important;[^}]*background: transparent !important;/);
  assert.match(shell, /html\.dn-focused-play-open\.dn-side-drawer-open:not\(\.dn-focused-visualizer\) \.dn-side-drawer \{\s*background: transparent !important;\s*border: 0 !important;\s*box-shadow: none !important;\s*\}/);
  assert.match(shell, /html\.dn-focused-play-open\.dn-side-drawer-open:not\(\.dn-focused-visualizer\) \.dn-side-drawer > \* \{\s*background: transparent !important;\s*box-shadow: none !important;\s*\}/);
  assert.match(shell, /document\.documentElement\.classList\.add\('dn-focused-visualizer'\);/);
  assert.match(shell, /document\.documentElement\.classList\.remove\('dn-focused-visualizer'\);/);
});

test('the light-theme backdrop keeps the art colour and blur is softened without lightening the text wash', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /#dn-focused-play-backdrop img \{\s*position: absolute; left: -20%; top: -20%; width: 140%; height: 140%; max-width: none;\s*object-fit: cover; filter: blur\(30px\);\s*\}/);
  assert.match(shell, /html\[data-theme="light"\] #dn-focused-play-backdrop img \{ filter: blur\(40px\) saturate\(1\.3\); \}/);
  assert.match(shell, /#dn-focused-play-backdrop::after \{\s*content: ''; position: absolute; inset: 0;\s*background: color-mix\(in srgb, var\(--color-base-100, #090e0b\) 55%, transparent\);\s*\}/);
});

test('the visualizer peak caps fall slower than the level so they hang like the FFT reference', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const focusedPlayPeakFall = 0\.015;/);
  assert.match(shell, /focusedPlayPeaks\[band\] = Math\.max\(level, focusedPlayPeaks\[band\] - focusedPlayPeakFall\);/);
  assert.doesNotMatch(shell, /focusedPlayPeaks\[band\] - 0\.12/);
});

test('the LED gradient gives each major colour its share of rows and blends neighbours in OKLCH', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const focusedPlaySmooth = t => \{/);
  assert.match(shell, /const focusedPlayOklch = \(\[r, g, b\]\) => \{/);
  assert.match(shell, /Math\.atan2\(Bb, A\)/);
  assert.match(shell, /const focusedPlayMix = \(from, to, t\) => \{/);
  assert.match(shell, /while \(index \+ 1 < stops\.length && fraction > stops\[index \+ 1\]\.center\) index \+= 1;/);
  assert.match(shell, /const t = focusedPlaySmooth\(\(fraction - stops\[index\]\.center\) \/ \(stops\[index \+ 1\]\.center - stops\[index\]\.center\)\);/);
  assert.doesNotMatch(shell, /focusedPlayBlend/);
  assert.doesNotMatch(shell, /focusedPlayPaletteColor/);
});

test('the visualizer lower LEDs use the DroppedNeedle flair colour for each theme', () => {
  const shell = read('preload/primary-shell-preload.js');
  const launch = read('assets/launch.css');

  assert.doesNotMatch(shell, /#4cd964/);
  assert.match(shell, /const focusedPlayFlairColor = \(\) => \(document\.documentElement\.dataset\.theme === 'light' \? '#4f8f2a' : '#b8ef64'\);/);
  assert.match(shell, /const rowColors = focusedPlayRowColors\(flair\);/);
  assert.match(shell, /if \(fraction <= 0\.6\) return flair;/);
  assert.match(launch, /:root \{[^}]*--dn-frit: #b8ef64;/);
  assert.match(launch, /html\[data-theme="light"\] \{[^}]*--dn-frit: #4f8f2a;/);
});

test('the LED gradient samples the album art from the bottom to the top, with a lime peak accent', () => {
  const shell = read('preload/primary-shell-preload.js');
  const launch = read('assets/launch.css');

  assert.match(shell, /sampleFocusedPlayPalette\(track\.artwork\);/);
  assert.match(shell, /image\.crossOrigin = 'anonymous';/);
  assert.match(shell, /const size = 64;/);
  assert.match(shell, /addSwatches\(swatches\.filter\(swatch => swatch\.share >= 0\.005 && isAccent\(swatch\)\)\.sort\(\(a, b\) => vividScore\(b\) - vividScore\(a\)\), 5, Math\.PI \/ 9\);/);
  assert.match(shell, /if \(picks\.length < 2\) addSwatches\(\[\.\.\.swatches\.filter\(swatch => !isNearWhite\(swatch\)\)\.sort\(byNeutral\), \.\.\.swatches\.filter\(isNearWhite\)\.sort\(byNeutral\)\], 2\);/);
  assert.match(shell, /const focusedPlayChroma = \(\[r, g, b\]\) => Math\.max\(r, g, b\) - Math\.min\(r, g, b\);/);
  assert.match(shell, /const stops = picks\.sort\(\(a, b\) => focusedPlayLuminance\(a\.color\) - focusedPlayLuminance\(b\.color\)\)\.map\(pick => \(\{/);
  assert.match(shell, /weight: 1,/);
  assert.match(shell, /if \(focusedPlayPaletteSource === src\) return;/);
  assert.match(shell, /const stops = focusedPlayPalette && focusedPlayThemedStops\(focusedPlayPalette\);/);
  assert.match(shell, /if \(stops\) return focusedPlayStopColor\(stops, row \/ \(focusedPlayLedRows - 1\)\);/);
  assert.match(shell, /const focusedPlayPeakColor = '#b8ef64';/);
  assert.match(shell, /context\.fillStyle = isPeak \? focusedPlayPeakColor : rowColors\[row\];/);
  assert.match(launch, /--dn-action: #b8ef64;/);
  assert.doesNotMatch(shell, /#ffe45c/);
});

test('vivid palette picks spread across hue families so similar shades cannot crowd out a contrasting hue', () => {
  const shell = read('preload/primary-shell-preload.js');

  assert.match(shell, /const focusedPlayHueGap = \(a, b\) => \{/);
  assert.match(shell, /const gap = Math\.abs\(a - b\) % \(2 \* Math\.PI\);/);
  assert.match(shell, /return Math\.min\(gap, 2 \* Math\.PI - gap\);/);
  assert.match(shell, /chroma: focusedPlayChroma\(color\), saliency: cluster\.saliency \/ cluster\.count, lightness, hue \};/);
  assert.match(shell, /const vividScore = swatch => swatch\.chroma \* \(0\.5 \+ swatch\.saliency\);/);
  assert.match(shell, /const contrast = Math\.abs\(4 \* at\(x, y\) - at\(x - 1, y\) - at\(x \+ 1, y\) - at\(x, y - 1\) - at\(x, y \+ 1\)\);/);
  assert.match(shell, /const addSwatches = \(ranked, limit, hueGap = 0\) => \{/);
  assert.match(shell, /focusedPlayColorDistance\(pick\.color, swatch\.color\) >= 48 && focusedPlayHueGap\(pick\.hue, swatch\.hue\) >= hueGap/);
  assert.match(shell, /const clusters = \[\];/);
  assert.match(shell, /const cluster = clusters\.find\(candidate => focusedPlayColorDistance\(candidate\.sum\.map\(channel => channel \/ candidate\.count\), color\) < 48\);/);
  assert.match(shell, /cluster\.sum = cluster\.sum\.map\(\(channel, i\) => channel \+ bucket\.sum\[i\]\);/);
  assert.match(shell, /const swatches = clusters\.map\(cluster => \{/);
});

test('artwork palette skips dark brown and keeps the vivid accents', () => {
  const shell = read('preload/primary-shell-preload.js');
  const section = (start, end) => {
    const from = shell.indexOf(start);
    const to = shell.indexOf(end, from);
    assert.notEqual(from, -1, `missing ${start}`);
    assert.notEqual(to, -1, `missing ${end}`);
    return shell.slice(from, to);
  };
  const pixels = [];
  const fill = (rgb, share) => {
    for (let i = 0; i < 4096 * share; i += 1) pixels.push(...rgb, 255);
  };
  fill([106, 60, 54], 0.6);
  fill([32, 217, 218], 0.1);
  fill([240, 90, 160], 0.1);
  fill([128, 128, 128], 0.2);
  const context = { drawImage() {}, getImageData: () => ({ data: Uint8ClampedArray.from(pixels) }) };
  const buildFocusedPlayPalette = new Function('document', [
    section('  const focusedPlayLuminance', '  const sampleFocusedPlayPalette'),
    section('  const focusedPlayLinear', '  const focusedPlayRgb'),
    'return buildFocusedPlayPalette;',
  ].join('\n'))({ createElement: () => ({ getContext: () => context }) });
  const stops = buildFocusedPlayPalette({});

  assert.ok(stops, 'a palette is built from the artwork');
  assert.equal(stops.length, 2);
  for (const stop of stops) assert.ok(stop.lch[0] >= 0.6, `pick lightness ${stop.lch[0]} is too dark`);
  const hues = stops.map(stop => stop.lch[2]);
  assert.ok(hues.some(hue => Math.abs(Math.atan2(Math.sin(hue - 3.4), Math.cos(hue - 3.4))) < 0.4), 'cyan is picked');
});

test('darker vivid reds and blues are picked as accents rather than left to pale or brown swatches', () => {
  const { stops, oklch } = artworkPalette([
    [[150, 20, 30], 0.3],
    [[25, 50, 160], 0.3],
    [[200, 200, 200], 0.4],
  ]);

  assert.equal(stops.length, 2);
  assert.ok(stops.some(stop => hueGap(stop.lch[2], oklch([150, 20, 30])[2]) < 0.2), 'dark red is picked');
  assert.ok(stops.some(stop => hueGap(stop.lch[2], oklch([25, 50, 160])[2]) < 0.2), 'dark blue is picked');
});

test('near-white is not picked as an accent while saturated colours are available', () => {
  const { stops, oklch } = artworkPalette([
    [[238, 234, 252], 0.6],
    [[40, 200, 210], 0.2],
    [[230, 90, 150], 0.2],
  ]);

  assert.equal(stops.length, 2);
  for (const stop of stops) assert.ok(stop.lch[0] < 0.85, `near-white lightness ${stop.lch[0]} was picked`);
  assert.ok(stops.some(stop => hueGap(stop.lch[2], oklch([40, 200, 210])[2]) < 0.2), 'cyan is picked');
  assert.ok(stops.some(stop => hueGap(stop.lch[2], oklch([230, 90, 150])[2]) < 0.2), 'pink is picked');
});

test('near-white fills a neutral slot only when the artwork has no other colour', () => {
  const { stops } = artworkPalette([
    [[238, 234, 252], 0.5],
    [[128, 128, 128], 0.5],
  ]);

  assert.equal(stops.length, 2);
  assert.ok(stops.some(stop => stop.lch[0] >= 0.85), 'near-white is the fallback when nothing else is left');
});

test('a shade too close in hue to a vivid pick does not take a row block of its own', () => {
  const { stops, oklch } = artworkPalette([
    [[220, 40, 40], 0.3],
    [[30, 60, 200], 0.2],
    [[60, 120, 220], 0.2],
    [[200, 200, 200], 0.3],
  ]);

  assert.equal(stops.length, 2);
  const blue = stops.find(stop => hueGap(stop.lch[2], oklch([30, 60, 200])[2]) < 0.2);
  const red = stops.find(stop => hueGap(stop.lch[2], oklch([220, 40, 40])[2]) < 0.2);
  assert.ok(blue && red, 'red and blue are both picked');
  assert.ok(Math.abs(blue.center - 0.25) < 1e-9, `blue centre ${blue.center}`);
  assert.ok(Math.abs(red.center - 0.75) < 1e-9, `red centre ${red.center}`);
});

test('every picked colour gets the same block of rows, whatever its share of the artwork', () => {
  const { stops, oklch } = artworkPalette([
    [[220, 40, 40], 0.5],
    [[240, 150, 40], 0.25],
    [[40, 90, 220], 0.25],
  ]);

  assert.equal(stops.length, 3);
  for (const stop of stops) assert.equal(stop.weight, 1);
  const family = rgb => stops.find(stop => hueGap(stop.lch[2], oklch(rgb)[2]) < 0.2);
  const expected = { red: 1 / 6, blue: 1 / 2, orange: 5 / 6 };
  const centres = { red: family([220, 40, 40]).center, blue: family([40, 90, 220]).center, orange: family([240, 150, 40]).center };
  for (const [name, centre] of Object.entries(centres)) assert.ok(Math.abs(centre - expected[name]) < 1e-9, `${name} centre ${centre}`);
});

test('light theme LEDs darken and saturate the artwork stops, while dark and midnight keep them', () => {
  const shell = read('preload/primary-shell-preload.js');
  const section = (start, end) => {
    const from = shell.indexOf(start);
    const to = shell.indexOf(end, from);
    assert.notEqual(from, -1, `missing ${start}`);
    assert.notEqual(to, -1, `missing ${end}`);
    return shell.slice(from, to);
  };
  const documentElement = { dataset: { theme: 'dark' } };
  const { focusedPlayRowColors, focusedPlayOklch, focusedPlayRgb, focusedPlayLightLch, setPalette } = new Function('document', [
    'let focusedPlayPalette = null;',
    'const focusedPlayLedRows = 24;',
    section('  const focusedPlaySmooth', '  // Each displayed column takes'),
    'return { focusedPlayRowColors, focusedPlayOklch, focusedPlayRgb, focusedPlayLightLch, setPalette: stops => { focusedPlayPalette = stops; } };',
  ].join('\n'))({ documentElement });
  const cover = { pink: [239, 139, 162], cyan: [32, 217, 218], lavender: [213, 214, 244] };
  const picks = Object.values(cover);
  setPalette(picks.map((rgb, index) => ({ lch: focusedPlayOklch(rgb), center: (index + 0.5) / picks.length })));
  const rowsFor = theme => {
    documentElement.dataset.theme = theme;
    return focusedPlayRowColors('#b8ef64');
  };

  const dark = rowsFor('dark');
  assert.deepEqual(rowsFor('midnight'), dark);
  const light = rowsFor('light');
  assert.notDeepEqual(light, dark);
  assert.deepEqual(rowsFor('dark'), dark, 'switching back to dark restores the artwork colours without resampling');

  for (const rgb of picks) {
    const round = focusedPlayRgb(focusedPlayOklch(rgb));
    rgb.forEach((channel, i) => assert.ok(Math.abs(round[i] - channel) <= 1, `dark round trip ${rgb} gave ${round}`));
  }
  // Reads the light-theme backdrop from html[data-theme="light"] --color-base-100 in assets/launch.css.
  const lightBase = [246, 243, 232];
  const luminance = rgb => {
    const [r, g, b] = rgb.map(channel => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const [name, rgb] of Object.entries(cover)) {
    const lch = focusedPlayOklch(rgb);
    const lightLch = focusedPlayLightLch(lch);
    const lightRgb = focusedPlayRgb(lightLch);
    const hueDrift = Math.atan2(Math.sin(focusedPlayOklch(lightRgb)[2] - lch[2]), Math.cos(focusedPlayOklch(lightRgb)[2] - lch[2]));
    assert.ok(lightLch[0] <= 0.6 + 1e-9, `${name} light lightness ${lightLch[0]} is above the cap`);
    assert.ok(Math.abs(hueDrift) < 0.05, `${name} light hue drifted by ${hueDrift}`);
    assert.ok(contrast(lightRgb, lightBase) >= 3, `${name} light contrast ${contrast(lightRgb, lightBase)} is below 3:1`);
  }
  for (const name of ['pink', 'lavender']) {
    const lch = focusedPlayOklch(cover[name]);
    assert.ok(focusedPlayLightLch(lch)[1] > lch[1], `${name} gains chroma on the light theme`);
  }
  assert.deepEqual(focusedPlayLightLch([0.8, 0, 0]), [0.6, 0, 0], 'greys stay grey');
  assert.equal(focusedPlayLightLch([0.4, 0.05, 1])[0], 0.4, 'stops already darker than the cap keep their lightness');
});
