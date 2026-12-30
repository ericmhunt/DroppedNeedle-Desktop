'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// The Enhanced Player states named in docs/project/requirements.md ("Enhanced Player state parity").
// The service unmounts its player bar when nothing is queued, so an empty queue is the stand-in state, not a bar state.
const PLAYER_STATES = Object.freeze({
  'service-track': 'the service player bar with a track',
  'card-track': 'the Listening Room card with a track, on the stand-in',
  'card-empty': 'the Listening Room card with no track, on the stand-in',
  'stand-in-empty': 'the empty stand-in with no service player and no card'
});

const STATE_IDS = Object.freeze(Object.keys(PLAYER_STATES));

// Every ordered pair of different states is a transition the player can make.
const PLAYER_TRANSITIONS = Object.freeze(STATE_IDS.flatMap(from =>
  STATE_IDS.filter(to => to !== from).map(to => Object.freeze([from, to]))));

// The real preload sync code, from the static bar block up to the overlay scrollbar.
function playerBarBlock(source) {
  const start = source.indexOf('// The static bar pins');
  const end = source.indexOf('function setupOverlayScrollbar()');
  assert.ok(start > 0 && end > start, 'player bar block should be extractable');
  return source.slice(start, end);
}

const playerBlock = playerBarBlock(read('preload/primary-remote-preload.js'));
const serviceBarFixture = read('tests/fixtures/service-player-bar.html');

// A Listening Room hand-off waits 1500 ms before it lets go of the stand-in, so the harness settles by moving past it.
const SETTLE_MS = 10000;

function serviceBar(document) {
  const holder = document.createElement('div');
  holder.innerHTML = serviceBarFixture;
  const bar = holder.querySelector('[data-part="player-bar"]');
  // The service's artwork has loaded and faded in, so the bar is ready to take over from a card.
  const cover = bar.querySelector('.dn-player__cover img');
  cover.setAttribute('src', '/api/v3/covers/album/1?size=250');
  cover.style.opacity = '1';
  Object.defineProperties(cover, { complete: { value: true }, naturalWidth: { value: 300 } });
  return bar;
}

// The embedded Enhanced Player card: knob column (Volume, Bass, Treble, Sound) holding the deck card, which holds
// Colour the Record, the transport, the queue count, and the rating stars. The deck title is the only track signal.
// With no track the service draws its "Drop the needle" panel in place of the deck, and Colour the Record is not drawn.
function listeningRoomCard(document, track) {
  const column = document.createElement('section');
  column.setAttribute('data-part', 'turntable');
  const disabled = track ? '' : ' disabled';
  const button = (label, extra = '') => `<button type="button" aria-label="${label}"${extra}${disabled}><svg viewBox="0 0 24 24"></svg></button>`;
  const stars = [1, 2, 3, 4, 5].map(count => `<button type="button" aria-label="${count === 1 ? '1 star' : `${count} stars`}" aria-pressed="false"${disabled}></button>`).join('');
  const artwork = track ? ' data-src="/api/v3/covers/album/1?size=250"' : '';
  const artist = track
    ? '<a class="dn-deck__link" href="/artist/w1">Wage War</a><span> · <a class="dn-deck__link" href="/album/l1">Landfall</a></span>'
    : '';
  const knobs = `
    <div class="dn-knob"><div role="slider" aria-label="Volume" aria-valuenow="61"></div></div>
    <div class="dn-knob"><div role="slider" aria-label="Bass"></div></div>
    <div class="dn-knob"><div role="slider" aria-label="Treble"></div></div>
    <div data-tip="Sound"><button type="button" aria-label="Open sound"></button></div>`;
  if (!track) {
    column.innerHTML = `${knobs}
    <div class="dn-panel"><h2 class="dn-deck__cue">Drop the needle</h2><span class="indicator">${button('Open queue')}<span class="indicator-item">0</span></span><button type="button" aria-label="Browse"></button></div>`;
    return column;
  }
  column.innerHTML = `${knobs}
    <div class="dn-deck">
      <div class="dn-deck__thumb"><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="${artwork}></div>
      <div class="dn-deck__track">${track ? '<span class="truncate">Song</span>' : ''}</div>
      <div class="dn-deck__artist">${artist}</div>
      <div class="dn-deck__seek"><span>${track ? '0:42' : '0:00'}</span><input type="range" aria-label="Seek" min="0" max="200" step="1" value="${track ? 50 : 0}"${disabled}><span>${track ? '3:20' : '0:00'}</span></div>
      <div class="dn-deck__controls">
        ${button('Previous')}${button('Play')}${button('Next')}
        ${button('Shuffle', ' aria-pressed="false"')}${button('Repeat', ' aria-pressed="false"')}
        <span class="indicator">${button('Open queue')}<span class="indicator-item">${track ? 8 : 0}</span></span>
        ${button('Open lyrics')}${button('Colour the Record')}
      </div>
      <div class="dn-deck__ratings">${stars}</div>
    </div>`;
  return column;
}

// Creates one fresh world per test: a jsdom window that holds the real preload sync code. Electron's IPC and
// webFrame are stubbed, and the preference is on, so the sync runs as it does in the signed-in service shell.
function createPlayerHarness() {
  return {
    create() {
      const dom = new JSDOM(
        '<!doctype html><html data-theme="dark"><body><aside data-part="sidebar"></aside>' +
        '<main class="droppedneedle-main-content"></main></body></html>',
        { runScripts: 'outside-only', url: 'https://dn.example.test/' });
      const { window } = dom;
      const clock = { now: 1000000 };
      window.Date.now = () => clock.now;
      window.ipcRenderer = { sendSync: () => true, on() {} };
      window.webFrame = { insertCSS: () => 'key', removeInsertedCSS() {} };
      const context = dom.getInternalVMContext();
      vm.runInContext(playerBlock, context);
      return { dom, window, document: window.document, clock, run: code => vm.runInContext(code, context) };
    },
    // Replaces the service-owned markup for the state. The stand-in belongs to the preload, so it stays in place and
    // the sync decides what happens to it, the same way it does when the service changes page.
    enter(world, state) {
      const { document } = world;
      for (const node of document.querySelectorAll('[data-part="player-bar"], [data-part="turntable"]')) node.remove();
      if (state === 'service-track') document.body.append(serviceBar(document));
      if (state === 'card-track' || state === 'card-empty') {
        document.querySelector('.droppedneedle-main-content').append(listeningRoomCard(document, state === 'card-track'));
      }
    },
    sync(world) {
      world.run('syncPlayerBar()');
      world.clock.now += SETTLE_MS;
      world.run('syncPlayerBar()');
    },
    dispose(world) {
      world.window.close();
    }
  };
}

// Asserts that the one control matching the selector sits in the tool cluster of the bar on screen (the stand-in
// while it is shown, otherwise the service bar), with the expected disabled state.
function assertToolControl(world, selector, { name, disabled }) {
  const { document } = world;
  const controls = Array.from(document.querySelectorAll(selector));
  assert.equal(controls.length, 1, `${name} has exactly one control`);
  const bar = document.querySelector('[data-dn-empty-player]') || document.querySelector('[data-part="player-bar"]');
  const cluster = bar?.querySelector('.dn-player__tools')?.firstElementChild;
  assert.ok(cluster?.contains(controls[0]), `${name} sits in the tool cluster of the bar on screen`);
  assert.equal(controls[0].disabled, disabled, `${name} is ${disabled ? 'disabled' : 'enabled'}`);
  return controls[0];
}

// Asserts that the More menu holds exactly one entry for the key, in the popover on body, labelled as the bar names it.
// The entry's disabled and checked state must match, and its queue count must match when one is expected (null means none).
function assertMenuItem(world, key, { label, disabled, checked, count = null }) {
  const { document } = world;
  const entries = Array.from(document.querySelectorAll(`[data-dn-static-menu-item="${key}"]`));
  assert.equal(entries.length, 1, `${label} menu entry exists exactly once`);
  const entry = entries[0];
  const popover = entry.closest('[data-dn-static-menu-popover]');
  assert.ok(popover && popover.parentElement === document.body, `${label} menu entry sits in the popover on body`);
  assert.equal(entry.querySelector('span:not([data-dn-menu-count])')?.textContent, label, `${label} menu entry is labelled ${label}`);
  assert.equal(entry.querySelector('[data-dn-menu-count]')?.textContent ?? null, count, `${label} menu entry shows ${count ?? 'no count'}`);
  assert.equal(entry.disabled, disabled, `${label} menu entry is ${disabled ? 'disabled' : 'enabled'}`);
  assert.equal(entry.getAttribute('aria-checked'), checked ? 'true' : 'false', `${label} menu entry is ${checked ? 'checked' : 'unchecked'}`);
  return entry;
}

// Asserts that both metadata links on the bar on screen match the state: linked means each has an address, and
// unlinked means neither does. A linked link navigates and sends focused-play-close; an unlinked one stays inert.
// Either way the default action is never cancelled, so the link still navigates.
function assertBarMetadataLinks(world, { name, linked }) {
  const { document, window } = world;
  const bar = document.querySelector('[data-dn-empty-player]') || document.querySelector('[data-part="player-bar"]');
  const links = Array.from(bar?.querySelectorAll('.dn-player__link') || []);
  assert.equal(links.length, 2, `${name} has the album and artist links on the bar on screen`);
  for (const link of links) {
    assert.equal(link.hasAttribute('href'), linked, `${name} ${linked ? 'gives each link an address' : 'gives neither link an address'}`);
  }
  const sent = [];
  let defaultPrevented = null;
  world.window.ipcRenderer.send = channel => sent.push(channel);
  // Runs after the handler, so it reads the default action the handler left in place. It also stops jsdom from navigating.
  const probe = event => {
    defaultPrevented = event.defaultPrevented;
    event.preventDefault();
  };
  world.run('window.addEventListener("click", closeFocusedPlayForBarLink, true)');
  window.addEventListener('click', probe);
  try {
    for (const link of links) {
      sent.length = 0;
      defaultPrevented = null;
      link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.deepEqual(sent, linked ? ['focused-play-close'] : [], `${name} ${linked ? 'closes' : 'does not close'} Focused Play on click`);
      assert.equal(defaultPrevented, false, `${name} keeps its default navigation`);
    }
  } finally {
    window.removeEventListener('click', probe);
    world.run('window.removeEventListener("click", closeFocusedPlayForBarLink, true)');
  }
}

// Registers one test per control and state, and one per control and transition. It checks every control's states
// before it registers anything, so a control without a check for each state fails its file when the file loads.
//
// harness.create() returns a fresh world for one test.
// harness.enter(world, state) rebuilds the page as that state's markup, the way the service or the stand-in would.
// harness.sync(world) runs the real sync function that the player runs for these controls.
// harness.dispose(world) releases the world once the test has checked it.
// controls: [{ name, states: { [stateId]: world => { assertions } } }]
function definePlayerMatrix({ harness, controls }) {
  for (const control of controls) {
    const checks = control.states || {};
    const missing = STATE_IDS.filter(state => typeof checks[state] !== 'function');
    const unknown = Object.keys(checks).filter(state => !(state in PLAYER_STATES));
    if (missing.length > 0 || unknown.length > 0) {
      throw new Error(`${control.name} must check every Enhanced Player state; missing [${missing.join(', ')}], unknown [${unknown.join(', ')}]`);
    }
  }

  for (const control of controls) {
    for (const state of STATE_IDS) {
      test(`${control.name}: ${PLAYER_STATES[state]}`, () => {
        const world = harness.create();
        try {
          harness.enter(world, state);
          harness.sync(world);
          control.states[state](world);
        } finally {
          harness.dispose(world);
        }
      });
    }
    for (const [from, to] of PLAYER_TRANSITIONS) {
      test(`${control.name}: ${from} -> ${to}`, () => {
        const world = harness.create();
        try {
          harness.enter(world, from);
          harness.sync(world);
          control.states[from](world);
          harness.enter(world, to);
          harness.sync(world);
          control.states[to](world);
        } finally {
          harness.dispose(world);
        }
      });
    }
  }
}

module.exports = { PLAYER_STATES, PLAYER_TRANSITIONS, assertBarMetadataLinks, assertMenuItem, assertToolControl, createPlayerHarness, definePlayerMatrix };
