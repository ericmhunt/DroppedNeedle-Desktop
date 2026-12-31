'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { definePlayerMatrix } = require('./playerStateMatrix');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function configFixture(initial = {}) {
  let contents = JSON.stringify(initial);
  let temporary;
  const fakeFs = {
    readFileSync: () => contents,
    writeFileSync: (_path, data) => { temporary = data; },
    chmodSync() {},
    renameSync: () => { contents = temporary; },
    existsSync: () => Boolean(contents),
    unlinkSync: () => { contents = ''; }
  };
  function load() {
    const module = { exports: {} };
    vm.runInNewContext(read('lib/serverConfig.js'), {
      module,
      require: name => name === 'electron' ? { app: { getPath: () => '/data' } }
        : name === 'fs' ? fakeFs : require(name)
    });
    return module.exports;
  }
  return { load, data: () => contents ? JSON.parse(contents) : {} };
}

function playerBarBlock(source) {
  const start = source.indexOf('// The static bar pins');
  const end = source.indexOf('function setupOverlayScrollbar()');
  assert.ok(start > 0 && end > start, 'player bar block should be extractable');
  return source.slice(start, end);
}

function styledNode() {
  return { style: { setProperty(name, value) { this[name] = value; } } };
}

// Descendants are found by the exact selector string the preload uses; only [attr] and [attr="value"] are matched by closest().
function attributeSelectorMatches(node, selector) {
  const match = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
  if (!match) throw new Error(`unsupported selector: ${selector}`);
  const [, name, value] = match;
  return value === undefined ? node.hasAttribute(name) : node.getAttribute(name) === value;
}

function fakeNode({ attributes = {}, text = '', children = {} } = {}) {
  return {
    attributes: { ...attributes },
    children,
    handlers: {},
    style: { setProperty(name, value) { this[name] = value; }, getPropertyValue(name) { return this[name] ?? ''; } },
    textContent: text,
    value: '',
    disabled: false,
    inert: false,
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; },
    get classList() { return { contains: name => String(this.className || '').split(/\s+/).includes(name) }; },
    hasAttribute(name) { return name in this.attributes; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    dispatchEvent(event) { if (this.handlers[event.type]) this.handlers[event.type](event); },
    click() { this.dispatchEvent({ type: 'click', target: this }); },
    closest(selector) { return attributeSelectorMatches(this, selector) ? this : null; },
    querySelector(selector) { return (this.children[selector] || [])[0] || null; },
    querySelectorAll(selector) { return this.children[selector] || []; }
  };
}

// The stand-in's artwork is appended to the cover, and removed again when the card has no artwork.
function coverNode() {
  const node = fakeNode();
  node.append = child => {
    node.children.img = [child];
    child.remove = () => { delete node.children.img; };
  };
  return node;
}

function standInChildren() {
  const children = {
    '[data-testid="cover-placeholder"]': [fakeNode()],
    'input[aria-label="Seek"]': [fakeNode()],
    'input[aria-label="Volume"]': [fakeNode()],
    '[data-part="player-bar-now"]': [fakeNode({ children: { p: [fakeNode()], '.dn-player__cover': [coverNode()], '.dn-player__link': [fakeNode(), fakeNode()] } })],
    '.dn-player__time': [fakeNode(), fakeNode()]
  };
  for (const key of ['previous', 'play', 'next', 'shuffle', 'repeat', 'queue', 'lyrics', 'sound']) {
    children[`[data-dn-mirror="${key}"]`] = [fakeNode({ attributes: { 'data-dn-mirror': key } })];
  }
  // Skip by rating sits in a wrapper of its own.
  const skipButton = fakeNode({ attributes: { title: 'Skip by rating' } });
  skipButton.parentElement = fakeNode({ attributes: { title: 'Skip by rating' } });
  children['[data-dn-control="skip"]'] = [skipButton];
  // The Queue button sits in a wrapper that holds its count badge.
  const queueWrap = fakeNode();
  queueWrap.append = child => {
    queueWrap.children['[data-dn-queue-count]'] = [child];
    child.remove = () => { delete queueWrap.children['[data-dn-queue-count]']; };
  };
  children['[data-dn-mirror="queue"]'][0].parentElement = queueWrap;
  // The Sound button sits in a wrapper that holds its EQ dot.
  const soundWrap = fakeNode();
  soundWrap.append = child => {
    soundWrap.children['[data-dn-eq-dot]'] = [child];
    child.remove = () => { delete soundWrap.children['[data-dn-eq-dot]']; };
  };
  children['[data-dn-mirror="sound"]'][0].parentElement = soundWrap;
  return children;
}

// A Listening Room card with the Enhanced Player deck markup. An empty deck has no track title element. The artist is
// a link only with an artist page, and the album is a span after a middle dot, linked only with an album page.
function listeningRoomCardNode({ title = 'Song', artist = 'Wage War', album = 'Landfall', artistHref = '/artist/w1', albumHref = '/album/l1', artwork = '/api/v3/covers/album/1?size=250', seek = '50', nextDisabled = false, queueCount = '8' } = {}) {
  const icon = Object.assign(fakeNode(), { outerHTML: '<svg data-icon="play"></svg>' });
  const button = (label, attributes = {}, disabled = false) =>
    Object.assign(fakeNode({ attributes: { 'aria-label': label, ...attributes }, children: { svg: [icon] } }), { disabled });
  // The card's Queue count is an .indicator-item badge beside the button, not the player bar's .dn-player__count.
  const indicator = fakeNode({ children: { '.indicator-item': queueCount ? [fakeNode({ text: queueCount })] : [] } });
  const queue = button('Open queue');
  queue.closest = selector => (selector === '.indicator' ? indicator : null);
  const seekInput = Object.assign(fakeNode({ attributes: { 'aria-label': 'Seek', min: '0', max: '200', step: '1' } }), { value: seek });
  const artistLink = fakeNode({ text: artist, attributes: artistHref ? { href: artistHref } : {} });
  const albumLink = fakeNode({ text: album, attributes: albumHref ? { href: albumHref } : {} });
  const albumWrap = album ? fakeNode({ text: `\u00a0· ${album}`, children: { 'a.dn-deck__link': albumHref ? [albumLink] : [] } }) : null;
  const artistLine = fakeNode({ text: `${artist}${albumWrap ? albumWrap.textContent : ''}`, children: {
    ':scope > a.dn-deck__link': artistHref ? [artistLink] : [],
    ':scope > span': albumWrap ? [albumWrap] : []
  } });
  return fakeNode({ children: {
    '.dn-deck__track .truncate': title ? [fakeNode({ text: title })] : [],
    '.dn-deck__artist': [artistLine],
    '.dn-deck__thumb img': artwork ? [fakeNode({ attributes: { src: artwork } })] : [],
    '.dn-deck__seek > span': [fakeNode({ text: '1:02' }), fakeNode({ text: '3:45' })],
    'input[aria-label="Seek"]': [seekInput],
    button: [
      button('Previous'),
      button('Pause'),
      button('Next', {}, nextDisabled),
      button('Toggle shuffle', { 'aria-pressed': 'false' }),
      button('Repeat: off'),
      queue,
      button('Toggle lyrics'),
      button('Previous album'),
      button('Next album', {}, true)
    ]
  } });
}

test('the Turntable Sound button is hidden in every mode, outside the preference-gated CSS', () => {
  const source = read('preload/primary-remote-preload.js');
  assert.match(source, /^webFrame\.insertCSS\('\.dn-deck__eq \{ display: none !important; \}'\);$/m, 'the deck Sound wrapper is hidden from load, whatever the preference');
  assert.equal(source.split('dn-deck__eq').length - 1, 1, 'the rule is inserted once');
});

test('enhanced player hides only the Listening Room card and Sound control', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /data-dn-listening-room-card\] \{\s*position: absolute !important;[\s\S]*?visibility: hidden !important;/, 'the card is visually removed but stays laid out, so the service keeps its player active');
  assert.match(block, /data-dn-listening-room-sound\] \{ display: none !important; \}/);
  assert.doesNotMatch(block, /data-dn-listening-room-inset/, 'the Turntable inset is not hidden');
  assert.match(block, /has\('volume'\) && has\('bass'\) && has\('treble'\)/);
});

test('the Enhanced Player stand-in follows the normal DOM player in every view, with no Listening Room suppression', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.doesNotMatch(block, /listeningRoomHasQueue/, 'Listening Room does not sniff for a queue');
  assert.doesNotMatch(block, /effectiveStandIn/, 'the stand-in is not suppressed by Listening Room');
  assert.match(block, /const card = syncListeningRoom\(\);[\s\S]*?const standIn = visible && \(Boolean\(card\) \|\| !document\.querySelector\('\[data-part="player-bar"\]'\)\);\s*syncEmptyPlayerBar\(standIn, card\);/);
  assert.match(block, /syncEmptyPlayerContent\(visible, standIn\);/);
});

function listeningRoomDom() {
  const writes = { count: 0 };
  function matches(node, selector) {
    return selector.split(',').some(part => {
      const match = /^\s*([a-z]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)\s*$/i.exec(part);
      if (!match) throw new Error(`unsupported selector: ${part}`);
      const [, tag, classes, attributes] = match;
      if (tag && node.tag !== tag.toLowerCase()) return false;
      const names = (node.attrs.class || '').split(/\s+/);
      if (!classes.split('.').slice(1).every(name => names.includes(name))) return false;
      return [...attributes.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) =>
        value === undefined ? name in node.attrs : node.attrs[name] === value);
    });
  }
  function detach(node) {
    if (!node.parentElement) return;
    const siblings = node.parentElement.children;
    siblings.splice(siblings.indexOf(node), 1);
    node.parentElement = null;
  }
  class FakeElement {
    constructor(tag) {
      this.tag = tag;
      this.attrs = {};
      this.children = [];
      this.parentElement = null;
      this.textContent = '';
      this.style = {
        values: {},
        setProperty(name, value) { writes.count += 1; this.values[name] = value; },
        getPropertyValue(name) { return this.values[name] || ''; },
        removeProperty(name) { if (name in this.values) writes.count += 1; delete this.values[name]; }
      };
    }
    get isConnected() {
      let node = this;
      while (node.parentElement) node = node.parentElement;
      return node === html;
    }
    get nextSibling() {
      const siblings = this.parentElement ? this.parentElement.children : [];
      return siblings[siblings.indexOf(this) + 1] || null;
    }
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
    setAttribute(name, value) { writes.count += 1; this.attrs[name] = String(value); }
    removeAttribute(name) { writes.count += 1; delete this.attrs[name]; }
    closest(selector) {
      for (let node = this; node; node = node.parentElement) if (matches(node, selector)) return node;
      return null;
    }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    append(child) { writes.count += 1; detach(child); child.parentElement = this; this.children.push(child); }
    insertBefore(child, before) {
      writes.count += 1;
      detach(child);
      child.parentElement = this;
      this.children.splice(this.children.indexOf(before), 0, child);
    }
    remove() { writes.count += 1; detach(this); }
    querySelectorAll(selector) {
      const found = [];
      const visit = node => node.children.forEach(child => {
        if (matches(child, selector)) found.push(child);
        visit(child);
      });
      visit(this);
      return found;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  const element = (tag, attrs = {}, text = '') => {
    const node = new FakeElement(tag);
    Object.assign(node.attrs, attrs);
    node.textContent = text;
    return node;
  };
  const turntable = () => {
    const root = element('section');
    const knobRow = element('div');
    const colour = element('button', { 'aria-label': 'Colour the record' });
    const sound = element('div', { 'data-tip': 'Sound' });
    sound.append(element('button', { 'aria-label': 'Open sound' }));
    knobRow.append(colour);
    for (const label of ['Volume', 'Bass', 'Treble']) {
      const knob = element('div', { class: 'dn-knob' });
      knob.append(element('div', { role: 'slider', 'aria-label': label }));
      root.append(knob);
    }
    root.append(sound);
    root.append(knobRow);
    return { root, knobRow, colour, sound };
  };
  const html = new FakeElement('html');
  const body = new FakeElement('body');
  const page = element('main');
  html.append(body);
  body.append(page);
  const document = {
    documentElement: html,
    body,
    addEventListener() {},
    createElement: tag => new FakeElement(tag),
    querySelector: selector => body.querySelector(selector),
    querySelectorAll: selector => body.querySelectorAll(selector)
  };
  return { document, html, body, page, writes, element, turntable };
}

function listeningRoomBar(dom, enabled = true) {
  const bar = playerBarContext({ enabled });
  Object.assign(bar.context.document, dom.document);
  return bar;
}

// The service's empty-queue Sound control is a button labelled "Toggle sound" beside its EQ dot, not the "Open sound" fixture.
test('Listening Room hides the service Toggle sound button and its EQ dot on the empty queue', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  turntable.sound.remove();
  const wrap = dom.element('span');
  const toggle = dom.element('button', { 'aria-label': 'Toggle sound', title: 'Toggle sound' });
  wrap.append(toggle);
  wrap.append(dom.element('span', { class: 'dn-player__dot' }));
  turntable.root.append(wrap);
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);

  bar.run('syncListeningRoom()');
  assert.equal(toggle.getAttribute('data-dn-listening-room-sound'), '', 'the Toggle sound button is hidden');
  assert.match(playerBarBlock(read('preload/primary-remote-preload.js')), /\[data-dn-listening-room-sound\] ~ span \{ display: none !important; \}/, 'the EQ dot span after it is hidden with it');
});

test('Listening Room hides the embedded card, keeps the knobs, and moves Colour the Record out of it', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);

  bar.run('syncListeningRoom()');
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), '');
  assert.equal(turntable.knobRow.getAttribute('data-dn-listening-room-card'), '', 'the embedded card is hidden');
  assert.equal(turntable.sound.getAttribute('data-dn-listening-room-sound'), '', 'the Sound control is hidden');
  assert.equal(turntable.sound.parentElement, turntable.root, 'the Sound wrapper stays in the Turntable');
  assert.equal(turntable.colour.parentElement, turntable.root, 'Colour the Record moves out of the card into the knob column');
  assert.equal(turntable.colour.getAttribute('data-dn-listening-room-colour'), '', 'Colour the Record is marked to be hidden');
  assert.equal(turntable.root.getAttribute('data-dn-listening-room-inset'), null, 'the Turntable inset is not hidden');
});

test('Listening Room is restored when the preference is off and stays off in ordinary views', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  bar.run('playerBarPreferenceEnabled = false');
  bar.run('syncListeningRoom()');
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), null);
  assert.equal(turntable.sound.getAttribute('data-dn-listening-room-sound'), null, 'Sound is shown again');
  assert.equal(turntable.knobRow.getAttribute('data-dn-listening-room-card'), null, 'the embedded card is shown again');
  assert.equal(turntable.colour.parentElement, turntable.knobRow, 'Colour the Record returns to the card');
  assert.equal(turntable.colour.getAttribute('data-dn-listening-room-colour'), null, 'Colour the Record is shown again');

  const ordinary = listeningRoomDom();
  ordinary.page.append(ordinary.element('button', { 'aria-label': 'Play' }));
  listeningRoomBar(ordinary).run('syncListeningRoom()');
  assert.equal(ordinary.html.getAttribute('data-dn-listening-room'), null, 'views without Colour the Record are unchanged');
});

test('repeated Listening Room syncs write nothing once the layout is current', () => {
  const dom = listeningRoomDom();
  dom.page.append(dom.turntable().root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  dom.writes.count = 0;
  bar.run('syncListeningRoom()');
  assert.equal(dom.writes.count, 0, 'the MutationObserver cannot loop on an unchanged page');
});

test('a re-rendered Turntable moves the Sound marker and unmarks the stale control', () => {
  const dom = listeningRoomDom();
  const first = dom.turntable();
  dom.page.append(first.root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  first.root.remove();
  const second = dom.turntable();
  dom.page.append(second.root);
  bar.run('syncListeningRoom()');

  assert.equal(second.sound.getAttribute('data-dn-listening-room-sound'), '', 'the new Sound control is hidden');
  assert.equal(first.sound.getAttribute('data-dn-listening-room-sound'), null, 'the stale Sound control is unmarked');
  assert.equal(second.colour.parentElement, second.root, 'the new Colour control moves out of its card');
  assert.equal(first.colour.parentElement, first.knobRow, 'the stale Colour control returns to its card');
  assert.equal(first.colour.getAttribute('data-dn-listening-room-colour'), null, 'the stale Colour control is unmarked');
  assert.equal(second.colour.getAttribute('data-dn-listening-room-colour'), '', 'the new Colour control is marked');
});

test('two Colour the Record buttons in one deck keep the tracked one across syncs', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  const other = dom.element('button', { 'aria-label': 'Colour the record' });
  turntable.root.append(other);
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);

  bar.run('syncListeningRoom()');
  bar.run('syncListeningRoom()');
  assert.equal(turntable.colour.parentElement, turntable.root, 'the first Colour control moves into the knob column');
  assert.equal(turntable.colour.getAttribute('data-dn-listening-room-colour'), '', 'the first Colour control stays the marked one');
  assert.equal(other.getAttribute('data-dn-listening-room-colour'), null, 'the second Colour control is not taken over on the next sync');
});

// The queue emptied and the service removed the deck, but the knob column stayed. Colour the Record was moved out of the
// removed deck and is still in the column, so the next deck the service mounts there must still be placed and hidden.
test('a deck mounted after its card is removed is placed and hidden, with the stale Colour control still in the knob column', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  turntable.knobRow.remove();
  bar.run('syncListeningRoom()');
  assert.equal(turntable.colour.parentElement, turntable.root, 'the stale Colour control stays in the knob column');

  const card = dom.element('div');
  const deck = dom.element('div', { class: 'dn-deck' });
  deck.append(dom.element('button', { 'aria-label': 'Colour the record' }));
  card.append(deck);
  turntable.root.append(card);
  bar.run('syncListeningRoom()');
  assert.equal(card.getAttribute('data-dn-listening-room-card'), '', 'the new deck is the hidden card');
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), '', 'Listening Room stays on');
});

// With an empty queue the service draws no Colour the Record, and its Drop the needle panel is the card. The knobs
// stay, so the Turntable is still found and the panel is hidden.
function emptyQueueDeck(dom) {
  const turntable = dom.turntable();
  turntable.knobRow.remove();
  const cue = dom.element('div', { class: 'dn-panel' });
  cue.append(dom.element('h2', { class: 'dn-deck__cue' }, 'Drop the needle'));
  cue.append(dom.element('button', { 'aria-label': 'Browse' }));
  turntable.root.append(cue);
  return { turntable, cue };
}

test('Listening Room hides the Drop the needle card on an empty queue', () => {
  const dom = listeningRoomDom();
  const { turntable, cue } = emptyQueueDeck(dom);
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);

  bar.run('syncListeningRoom()');
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), '', 'Listening Room is on');
  assert.equal(cue.getAttribute('data-dn-listening-room-card'), '', 'the Drop the needle card is hidden');
  assert.equal(turntable.sound.getAttribute('data-dn-listening-room-sound'), '', 'the Sound control is hidden');
  assert.equal(turntable.root.getAttribute('data-dn-listening-room-card'), null, 'the knob column is not hidden');
});

// The queue ran out and Home removed the deck. Coming back mounts it again with the queue still empty, and the card
// must stay hidden rather than reappear.
test('the empty-queue card stays hidden after navigating Home and back to the Listening Room', () => {
  const dom = listeningRoomDom();
  const first = emptyQueueDeck(dom);
  dom.page.append(first.turntable.root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  first.turntable.root.remove();
  bar.run('syncListeningRoom()');
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), null, 'Home is not the Listening Room');

  const second = emptyQueueDeck(dom);
  dom.page.append(second.turntable.root);
  bar.run('syncListeningRoom()');
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), '', 'Listening Room is on again');
  assert.equal(second.cue.getAttribute('data-dn-listening-room-card'), '', 'the card is hidden after navigating back');
});

test('a refilled queue brings Colour the Record back and the card follows it', () => {
  const dom = listeningRoomDom();
  const { turntable, cue } = emptyQueueDeck(dom);
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  cue.remove();
  const knobRow = dom.element('div');
  const colour = dom.element('button', { 'aria-label': 'Colour the record' });
  knobRow.append(colour);
  turntable.root.append(knobRow);
  bar.run('syncListeningRoom()');
  assert.equal(knobRow.getAttribute('data-dn-listening-room-card'), '', 'the card with Colour the Record is hidden');
  assert.equal(colour.parentElement, turntable.root, 'Colour the Record moves out of the card into the knob column');
  assert.equal(colour.getAttribute('data-dn-listening-room-colour'), '', 'Colour the Record is hidden');
});


test('a Sound control the service removes is not left marked', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  turntable.sound.remove();
  bar.run('syncListeningRoom()');
  assert.equal(turntable.sound.getAttribute('data-dn-listening-room-sound'), null);
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), '', 'the Turntable is still present');
});

test('the Desktop restores the embedded card and Sound control when the service removes Colour the Record while the Turntable stays', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  dom.page.append(turntable.root);
  const bar = listeningRoomBar(dom);
  bar.run('syncListeningRoom()');

  turntable.colour.remove();
  bar.run('syncListeningRoom()');
  assert.equal(dom.html.getAttribute('data-dn-listening-room'), null);
  assert.equal(turntable.colour.getAttribute('data-dn-listening-room-colour'), null, 'the removed Colour control is not left marked');
  assert.equal(turntable.sound.getAttribute('data-dn-listening-room-sound'), null, 'Sound is shown again');
});


test('a click on the black record presses Colour the Record in its deck, and other clicks do nothing', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  turntable.root.attrs.class = 'dn-deck';
  const record = dom.element('div', { class: 'dn-platter__record' });
  const label = dom.element('div', { class: 'dn-platter__label' });
  record.append(label);
  turntable.root.append(record);
  dom.page.append(turntable.root);
  let presses = 0;
  turntable.colour.click = () => { presses += 1; };
  const bar = listeningRoomBar(dom);
  Object.assign(bar.context, { label, sound: turntable.sound });
  bar.run('syncListeningRoom()');
  assert.equal(turntable.colour.getAttribute('data-dn-listening-room-colour'), '', 'Colour the Record is hidden, and the black record still presses it');

  bar.run('forwardRecordClick({ target: label })');
  assert.equal(presses, 1, 'a click on the record label presses Colour the Record');
  bar.run('forwardRecordClick({ target: sound })');
  assert.equal(presses, 1, 'a click outside the record does nothing');
});

test('Colour the Record is hidden in Listening Room by a scoped rule, not by removing it from the deck', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.ok(block.includes(':root[data-dn-listening-room] [data-dn-listening-room-colour] { display: none !important; }'));
});

test('Listening Room centres the knob row under the platter, which spans 90% of the stage from its left edge', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /@container deck \(min-width: 34rem\) and \(max-width: 53\.99rem\) \{\s*:root\[data-dn-listening-room\] \.dn-deck__controls \{ grid-template-columns: minmax\(0, 1fr\); \}\s*\}/, 'the knob column is one full-width column, so the knob row can be sized to the platter');
  assert.match(block, /@container deck \(max-width: 53\.99rem\) \{\s*:root\[data-dn-listening-room\] \.dn-deck__knobs \{\s*width: calc\(min\(100%, 34rem\) \* \.9\);\s*margin-left: calc\(\(100% - min\(100%, 34rem\)\) \/ 2\);\s*\}\s*\}/, 'the stage is centred at min(100%, 34rem) and the platter is 90% of it from its left edge, so the knob box uses the same span');
});

test('Listening Room stacks Volume, Bass and Treble in one column at one knob size from 54rem', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /@container deck \(min-width: 54rem\) \{\s*:root\[data-dn-listening-room\] \.dn-deck__knobs \{ flex: 1; flex-direction: column; justify-content: center; align-items: center; \}\s*:root\[data-dn-listening-room\] \.dn-deck__tone \{ display: contents; \}\s*:root\[data-dn-listening-room\] \.dn-deck__knobs \.dn-knob \{ --knob-size: 7rem !important; \}\s*\}/, 'the knobs are direct children of one column that fills the side column, centred vertically, all at the same 7rem size');
});

test('the record click does not press a disabled Colour the Record control', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  turntable.root.attrs.class = 'dn-deck';
  const record = dom.element('div', { class: 'dn-platter__record' });
  turntable.root.append(record);
  dom.page.append(turntable.root);
  let presses = 0;
  turntable.colour.click = () => { presses += 1; };
  turntable.colour.disabled = true;
  const bar = listeningRoomBar(dom);
  Object.assign(bar.context, { record });

  bar.run('forwardRecordClick({ target: record })');
  assert.equal(presses, 0);
});

test('Listening Room uses one 7rem knob size below 54rem, so Volume, Bass and Treble match', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /@container deck \(max-width: 53\.99rem\) \{\s*:root\[data-dn-listening-room\] \.dn-deck__knobs \.dn-knob \{ --knob-size: 7rem !important; \}\s*\}/, 'below 54rem the three knobs share one size instead of Bass and Treble copying Volume');
});

test('Listening Room widens the Crate and Search column from 75rem, ahead of the service\'s 96rem breakpoint', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /@media \(min-width: 75rem\) \{\s*:root\[data-dn-listening-room\] \.grid:has\(> \.min-w-0\.self-start \+ \.flex\.flex-col\.gap-4\) \{ grid-template-columns: minmax\(0, 1fr\) 24rem; \}\s*\}/, 'the 24rem side column is applied from 1200px, so the 1228px window gets the wider Crate and Search cards');
});

test('Bass and Treble take the Volume knob size, follow it on resize, and are cleared when Listening Room ends', () => {
  const dom = listeningRoomDom();
  const turntable = dom.turntable();
  dom.page.append(turntable.root);
  const knobOf = label => turntable.root.querySelector(`[role="slider"][aria-label="${label}"]`).closest('.dn-knob');
  const volume = knobOf('Volume');
  const bass = knobOf('Bass');
  const treble = knobOf('Treble');
  let volumeSize = '8.5rem';
  const observers = [];
  class StubResizeObserver {
    constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() { this.targets = []; }
  }
  const bar = listeningRoomBar(dom);
  Object.assign(bar.context, { ResizeObserver: StubResizeObserver });
  bar.context.getComputedStyle = element => ({ getPropertyValue: () => (element === volume ? volumeSize : '') });
  bar.run('syncListeningRoom()');
  assert.equal(bass.style.getPropertyValue('--knob-size'), '8.5rem', 'Bass takes the Volume size');
  assert.equal(treble.style.getPropertyValue('--knob-size'), '8.5rem', 'Treble takes the Volume size');
  assert.deepEqual(observers[0].targets, [volume], 'the Volume knob is watched for resizes');

  volumeSize = '6.25rem';
  observers[0].callback();
  assert.equal(bass.style.getPropertyValue('--knob-size'), '6.25rem', 'a breakpoint change reaches Bass on the next resize');

  dom.writes.count = 0;
  bar.run('syncListeningRoom()');
  assert.equal(dom.writes.count, 0, 'an unchanged size is not written again');

  bar.run('playerBarPreferenceEnabled = false');
  bar.run('syncListeningRoom()');
  assert.equal(bass.style.getPropertyValue('--knob-size'), '', 'Bass returns to its own size');
  assert.equal(treble.style.getPropertyValue('--knob-size'), '', 'Treble returns to its own size');
});

// The Listening Room card is stubbed in place of the Turntable DOM walk; these tests cover the stand-in's mirror only.
function listeningRoomHarness({ card = null, hasPlayer = false } = {}) {
  let playerPresent = hasPlayer;
  const bar = playerBarContext({ enabled: true, signedIn: () => true, hasPlayer: () => playerPresent });
  bar.setPlayer = present => { playerPresent = present; };
  // The service's own bar, once present: its title, and its cover while that has not finished loading.
  bar.live = { title: 'Song', cover: null };
  const liveBar = { querySelector: selector => {
    if (selector === '[data-part="player-bar-now"] p') return bar.live.title ? { textContent: bar.live.title } : null;
    if (selector === '.dn-player__cover img') return bar.live.cover;
    return null;
  } };
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  bar.context.Event = class { constructor(type, options = {}) { this.type = type; this.bubbles = options.bubbles; this.composed = options.composed; } };
  bar.context.hiddenCard = card;
  bar.run('syncListeningRoom = () => hiddenCard;');
  // The service's player drawer: which tab it shows, the clicks on its tabs, and its Close button.
  const drawer = { shown: null, closes: 0, tabClicks: [], tabs: ['queue', 'lyrics', 'eq'] };
  const baseQuery = bar.context.document.querySelector;
  bar.context.document.querySelector = selector => {
    if (selector === '.dn-side-drawer [id^="player-drawer-tab-"][aria-selected="true"]') {
      return drawer.shown ? { id: `player-drawer-tab-${drawer.shown}` } : null;
    }
    if (selector === '.dn-side-drawer button[aria-label^="Close"]') {
      return drawer.shown ? { click() { drawer.closes += 1; } } : null;
    }
    if (selector === '[data-part="player-bar"]' && playerPresent) return liveBar;
    return baseQuery(selector);
  };
  bar.context.document.getElementById = id => {
    const tab = id.replace('player-drawer-tab-', '');
    return drawer.shown && drawer.tabs.includes(tab) ? { click() { drawer.tabClicks.push(tab); drawer.shown = tab; } } : null;
  };
  bar.drawer = drawer;
  return bar;
}

test('the Listening Room card does not suppress the stand-in, even when the card is itself the service player bar', () => {
  const bar = listeningRoomHarness({ card: listeningRoomCardNode(), hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  assert.ok(stand, 'the stand-in replaces the hidden card on screen');
  assert.equal(stand.attributes['aria-label'], 'Player');
});

test('the Listening Room stand-in mirrors the hidden card metadata, times, Seek and control state', () => {
  const bar = listeningRoomHarness({ card: listeningRoomCardNode({ title: 'Song', seek: '50', nextDisabled: true }), hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  const now = stand.querySelector('[data-part="player-bar-now"]');
  assert.equal(now.querySelector('p').textContent, 'Song');
  assert.deepEqual(now.querySelectorAll('.dn-player__link').map(link => link.textContent), ['Landfall', 'Wage War'], 'album then artist, matching the live DOM order that the CSS reorders');
  assert.deepEqual(stand.querySelectorAll('.dn-player__time').map(time => time.textContent), ['1:02', '3:45']);

  const seek = stand.querySelector('input[aria-label="Seek"]');
  assert.equal(seek.value, '50');
  assert.equal(seek.attributes.max, '200', 'Seek range is copied from the card');
  assert.equal(seek.style['--fill'], '25%');
  assert.equal(seek.disabled, false);

  const control = key => stand.querySelector(`[data-dn-mirror="${key}"]`);
  assert.equal(control('play').attributes['aria-label'], 'Pause', 'Play follows the card label');
  assert.equal(control('play').attributes.title, 'Pause');
  assert.equal(control('play').innerHTML, '<svg data-icon="play"></svg>', 'the icon is copied from the card');
  assert.equal(control('next').disabled, true, 'a disabled card control is disabled on the stand-in');
  assert.equal(control('previous').disabled, false);
  assert.equal(control('shuffle').attributes['aria-pressed'], 'false');
  assert.equal(control('repeat').attributes['aria-label'], 'Repeat: off');
});

test('the Listening Room metadata reads song, artist, then album, and never repeats the artist as the album', () => {
  const metadata = cardOptions => {
    const card = listeningRoomCardNode(cardOptions);
    const bar = listeningRoomHarness({ card, hasPlayer: true });
    bar.run('syncPlayerBar()');
    return bar.emptyPlayer().querySelector('[data-part="player-bar-now"]');
  };
  const linksOf = now => now.querySelectorAll('.dn-player__link');

  const linked = metadata({ title: 'Fever', artist: 'DeathbyRomy', album: 'Fever Deluxe' });
  assert.equal(linked.querySelector('p').textContent, 'Fever');
  assert.deepEqual(linksOf(linked).map(link => link.textContent), ['Fever Deluxe', 'DeathbyRomy'], 'album then artist, with the album taken from its own link');

  const artistPlain = metadata({ artist: 'DeathbyRomy', album: 'Fever Deluxe', artistHref: '' });
  assert.deepEqual(linksOf(artistPlain).map(link => link.textContent), ['Fever Deluxe', 'DeathbyRomy'], 'an artist without a page is read from the text before the album');

  const albumPlain = metadata({ artist: 'DeathbyRomy', album: 'Fever Deluxe', albumHref: '' });
  assert.deepEqual(linksOf(albumPlain).map(link => link.textContent), ['Fever Deluxe', 'DeathbyRomy'], 'an album without a page is read from the text after the middle dot');

  const albumless = metadata({ artist: 'DeathbyRomy', album: '' });
  assert.deepEqual(linksOf(albumless).map(link => link.textContent), ['-', 'DeathbyRomy'], 'a track without an album shows the dash for it');
});

test('the Listening Room stand-in copies the card link targets and drops a target the card no longer has', () => {
  const card = listeningRoomCardNode({ artist: 'DeathbyRomy', album: 'Fever' });
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  bar.run('syncPlayerBar()');
  const links = () => bar.emptyPlayer().querySelector('[data-part="player-bar-now"]').querySelectorAll('.dn-player__link');
  assert.equal(links()[0].getAttribute('href'), '/album/l1', 'the album link keeps its album page');
  assert.equal(links()[1].getAttribute('href'), '/artist/w1', 'the artist link keeps its artist page');

  // A name without a page is plain text in the deck, so the stand-in is left without that target as well.
  const artistLine = card.querySelector('.dn-deck__artist');
  artistLine.children[':scope > a.dn-deck__link'] = [];
  artistLine.querySelector(':scope > span').children['a.dn-deck__link'] = [];
  bar.run('syncPlayerBar()');
  assert.equal(links()[0].getAttribute('href'), null);
  assert.equal(links()[1].getAttribute('href'), null);
  assert.deepEqual(links().map(link => link.textContent), ['Fever', 'DeathbyRomy']);
});

test('the Listening Room stand-in underlines a metadata link on hover only while it has a target', () => {
  assert.match(playerBarBlock(read('preload/primary-remote-preload.js')), /\$\{playerBarScope\} \.dn-player__link\[href\]:hover \{ text-decoration: underline; \}/, 'the stand-in has no service hover rule, so its linked names underline here');
});

test('the Listening Room stand-in forwards clicks and Seek to the hidden card, and skips disabled controls', () => {
  const card = listeningRoomCardNode({ nextDisabled: true });
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();

  const clicks = [];
  card.children.button.forEach((button, index) => button.addEventListener('click', () => clicks.push(index)));
  const control = key => stand.querySelector(`[data-dn-mirror="${key}"]`);
  stand.dispatchEvent({ type: 'click', target: control('play') });
  stand.dispatchEvent({ type: 'click', target: control('next') });
  assert.deepEqual(clicks, [1], 'Play reaches the card; disabled Next does not');

  const seek = stand.querySelector('input[aria-label="Seek"]');
  const cardSeek = card.querySelector('input[aria-label="Seek"]');
  const seen = [];
  cardSeek.addEventListener('input', () => seen.push(cardSeek.value));
  cardSeek.addEventListener('change', () => seen.push(`change:${cardSeek.value}`));
  seek.value = '120';
  seek.dispatchEvent({ type: 'input', target: seek });
  seek.dispatchEvent({ type: 'change', target: seek });
  assert.equal(cardSeek.value, '120', 'the card Seek follows the stand-in');
  assert.deepEqual(seen, ['120', 'change:120']);
});

test('the Listening Room stand-in shows the queue count from the card and which drawer tab is open', () => {
  const bar = listeningRoomHarness({ card: listeningRoomCardNode({ queueCount: '8' }), hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  const wrap = stand.querySelector('[data-dn-mirror="queue"]').parentElement;
  const badge = () => wrap.querySelector('[data-dn-queue-count]');
  assert.equal(badge().textContent, '8', 'the count is read from the .indicator-item badge on the card');
  assert.equal(badge().attributes['aria-label'], '8 upcoming');
  assert.equal(badge().attributes['data-dn-on'], undefined);
  assert.equal(stand.querySelector('[data-dn-mirror="queue"]').attributes['aria-pressed'], 'false');

  bar.drawer.shown = 'queue';
  bar.run('syncPlayerBar()');
  assert.equal(stand.querySelector('[data-dn-mirror="queue"]').attributes['aria-pressed'], 'true', 'the drawer on Queue marks Queue pressed');
  assert.equal(stand.querySelector('[data-dn-mirror="lyrics"]').attributes['aria-pressed'], 'false');
  assert.equal(badge().attributes['data-dn-on'], '', 'the badge takes the open look');

  bar.drawer.shown = 'eq';
  bar.run('syncPlayerBar()');
  assert.equal(stand.querySelector('[data-dn-mirror="sound"]').attributes['aria-pressed'], 'true', 'the drawer on Sound marks Sound pressed');
  assert.equal(badge().attributes['data-dn-on'], undefined);

  bar.context.hiddenCard.children.button[5].closest = () => null;
  bar.run('syncPlayerBar()');
  assert.equal(badge(), null, 'no count on the card means no badge');
});

test('the Listening Room stand-in drives the service drawer like the player bar, so Queue, Lyrics and Sound toggle it', () => {
  const card = listeningRoomCardNode();
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  const cardClicks = [];
  const [, , , , , queue, lyrics] = card.children.button;
  queue.addEventListener('click', () => { cardClicks.push('queue'); bar.drawer.shown = 'queue'; });
  lyrics.addEventListener('click', () => cardClicks.push('lyrics'));
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  const press = key => stand.dispatchEvent({ type: 'click', target: stand.querySelector(`[data-dn-mirror="${key}"]`) });

  press('queue');
  assert.deepEqual(cardClicks, ['queue'], 'a closed drawer is opened by the Queue button on the card');

  press('queue');
  assert.equal(bar.drawer.closes, 1, 'Queue again closes the open drawer');
  assert.deepEqual(cardClicks, ['queue']);

  press('lyrics');
  assert.deepEqual(bar.drawer.tabClicks, ['lyrics'], 'Lyrics switches the open drawer to its tab');
  assert.deepEqual(cardClicks, ['queue'], 'the Lyrics panel of the card itself is never opened');

  press('lyrics');
  assert.equal(bar.drawer.closes, 2, 'Lyrics again closes the drawer');

  bar.drawer.shown = null;
  bar.drawer.tabClicks.length = 0;
  press('lyrics');
  assert.deepEqual(cardClicks, ['queue', 'queue'], 'from closed, Lyrics opens the drawer through Queue');
  assert.deepEqual(bar.drawer.tabClicks, ['lyrics'], 'then selects the Lyrics tab');

  bar.drawer.shown = 'eq';
  press('queue');
  assert.deepEqual(bar.drawer.tabClicks, ['lyrics', 'queue'], 'another tab is switched to without closing');
  assert.equal(bar.drawer.closes, 2);
});

test('the Listening Room stand-in shows Shuffle and Repeat toggled, at the size of the player bar icons', () => {
  const card = listeningRoomCardNode();
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  const [, , , shuffle, repeat] = card.children.button;
  // The card draws these two one size smaller (size-4) than the bar (size-5).
  card.children.button.forEach(button => { button.children.svg[0] = Object.assign(fakeNode(), { outerHTML: '<svg class="lucide size-4"></svg>' }); });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  const control = key => stand.querySelector(`[data-dn-mirror="${key}"]`);
  assert.equal(control('shuffle').innerHTML, '<svg class="lucide size-5"></svg>', 'Shuffle is drawn at the bar size');
  assert.equal(control('repeat').innerHTML, '<svg class="lucide size-5"></svg>');
  assert.equal(control('play').innerHTML, '<svg class="lucide size-6"></svg>', 'Play keeps its larger size');
  assert.doesNotMatch(control('shuffle').className, /btn-active/);

  shuffle.attributes['aria-pressed'] = 'true';
  repeat.attributes['aria-pressed'] = 'true';
  repeat.attributes['aria-label'] = 'Repeat: this track';
  bar.run('syncPlayerBar()');
  assert.equal(control('shuffle').attributes['aria-pressed'], 'true');
  assert.match(control('shuffle').className, /\bbtn-active\b/, 'a pressed Shuffle shows as the bar shows it');
  assert.match(control('repeat').className, /\bbtn-active\b/, 'a pressed Repeat shows as the bar shows it');
  assert.equal(control('repeat').attributes.title, 'Repeat: this track');

  shuffle.attributes['aria-pressed'] = 'false';
  bar.run('syncPlayerBar()');
  assert.doesNotMatch(control('shuffle').className, /btn-active/, 'the pressed look is removed again');
});

test('Repeat set to queue is never mistaken for the Queue button, so the count stays and Queue still opens the drawer', () => {
  const card = listeningRoomCardNode({ queueCount: '5' });
  const [, , , , repeat, queue] = card.children.button;
  repeat.attributes['aria-label'] = 'Repeat: queue';
  repeat.attributes['aria-pressed'] = 'true';
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  const clicks = [];
  repeat.addEventListener('click', () => clicks.push('repeat'));
  queue.addEventListener('click', () => { clicks.push('queue'); bar.drawer.shown = 'queue'; });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  const wrap = stand.querySelector('[data-dn-mirror="queue"]').parentElement;
  assert.equal(wrap.querySelector('[data-dn-queue-count]')?.textContent, '5', 'the badge is still shown with Repeat on');
  stand.dispatchEvent({ type: 'click', target: stand.querySelector('[data-dn-mirror="queue"]') });
  assert.deepEqual(clicks, ['queue'], 'Queue reaches the Queue button, not Repeat');
  stand.dispatchEvent({ type: 'click', target: stand.querySelector('[data-dn-mirror="repeat"]') });
  assert.deepEqual(clicks, ['queue', 'repeat'], 'Repeat still reaches Repeat');
});

test('the Listening Room Seek follows the card after a drag, and only a drag in progress is left alone', () => {
  const card = listeningRoomCardNode({ seek: '200' });
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  const seek = stand.querySelector('input[aria-label="Seek"]');
  const cardSeek = card.querySelector('input[aria-label="Seek"]');
  assert.equal(seek.value, '200');

  // The slider was dragged to the end earlier and keeps focus; Repeat then restarts the track on the card.
  bar.context.document.activeElement = seek;
  cardSeek.value = '3';
  bar.run('syncPlayerBar()');
  assert.equal(seek.value, '3', 'focus alone does not freeze the slider');
  assert.equal(seek.style['--fill'], `${(3 / 200) * 100}%`);

  seek.dispatchEvent({ type: 'pointerdown', target: seek });
  cardSeek.value = '10';
  bar.run('syncPlayerBar()');
  assert.equal(seek.value, '3', 'the thumb being dragged is not pulled back to the card');

  seek.value = '120';
  seek.dispatchEvent({ type: 'change', target: seek });
  assert.equal(cardSeek.value, '120', 'the release is forwarded to the card');
  cardSeek.value = '121';
  bar.run('syncPlayerBar()');
  assert.equal(seek.value, '121', 'the slider follows the card again once the drag ends');

  seek.dispatchEvent({ type: 'pointerdown', target: seek });
  seek.dispatchEvent({ type: 'blur', target: seek });
  cardSeek.value = '122';
  bar.run('syncPlayerBar()');
  assert.equal(seek.value, '122', 'a drag that loses focus or is cancelled ends too');
});

test('the Listening Room cover has no outline once real artwork shows, and keeps the placeholder outline without it', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /\[data-dn-empty-player\] \.dn-player__cover:not\(\[data-dn-cover-art\]\) \{ border: 1px solid var\(--dn-edge\);/, 'the outline is only for the placeholder');
  assert.match(block, /\.dn-player__cover\[data-dn-cover-art\] \[data-testid="cover-placeholder"\] \{ display: none; \}/, 'the placeholder does not blink under artwork that is still loading');

  const bar = listeningRoomHarness({ card: listeningRoomCardNode({ artwork: '/cover.jpg' }), hasPlayer: true });
  bar.run('syncPlayerBar()');
  const cover = bar.emptyPlayer().querySelector('[data-part="player-bar-now"]').querySelector('.dn-player__cover');
  assert.equal(cover.getAttribute('data-dn-cover-art'), '', 'artwork marks the cover');

  bar.context.hiddenCard = listeningRoomCardNode({ artwork: '' });
  bar.run('syncPlayerBar()');
  const bare = bar.emptyPlayer().querySelector('[data-part="player-bar-now"]').querySelector('.dn-player__cover');
  assert.equal(bare.hasAttribute('data-dn-cover-art'), false, 'no artwork keeps the placeholder look');
});

test('leaving the Listening Room keeps the last bar until the service mounts its own, so the bar does not flash empty', () => {
  const harness = () => {
    const bar = listeningRoomHarness({ card: listeningRoomCardNode({ title: 'Song' }), hasPlayer: false });
    const clock = { now: 1000 };
    const timers = [];
    bar.context.Date = { now: () => clock.now };
    bar.context.setTimeout = (callback, ms) => { timers.push({ callback, ms }); return timers.length; };
    bar.run('syncPlayerBar()');
    return { bar, clock, timers, first: bar.emptyPlayer() };
  };
  const title = stand => stand.querySelector('[data-part="player-bar-now"]').querySelector('p').textContent;

  // The card goes first; the service's own bar follows a few frames later.
  let { bar, clock, timers, first } = harness();
  assert.equal(title(first), 'Song');
  bar.context.hiddenCard = null;
  clock.now += 100;
  bar.run('syncPlayerBar()');
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), first, 'the same bar stays up, with the track still on it, rather than being rebuilt empty');
  assert.equal(title(bar.emptyPlayer()), 'Song');
  assert.equal(timers.length, 1, 'one timer re-checks the hold');
  assert.equal(first.attributes['aria-label'], 'Player');
  // Clicks are not forwarded to the card that has gone.
  first.dispatchEvent({ type: 'click', target: first.querySelector('[data-dn-mirror="play"]') });
  // The service's bar is in the page, but its cover is still loading: the held bar stays until it is ready.
  const cover = (src, extra = {}) => ({ complete: true, naturalWidth: 250, getAttribute: name => (name === 'src' ? src : null), ...extra });
  bar.live.cover = cover('/c.jpg', { complete: false, naturalWidth: 0 });
  bar.setPlayer(true);
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), first, 'a service bar that is not ready is not shown yet');
  assert.ok(timers.length >= 1, 'a timer re-checks, since a loading cover changes no node');
  bar.live.cover = cover('data:image/gif;base64,R0lGOD', { naturalWidth: 1 });
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), first, 'the 1x1 placeholder the service starts its covers with is not a drawn cover');
  bar.context.getComputedStyle = () => ({ opacity: '0.4' });
  bar.live.cover = cover('/c.jpg');
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), first, 'a cover still fading in is not ready');
  bar.context.getComputedStyle = () => ({ opacity: '1' });
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'the service bar replaces the held bar once its cover is fully drawn');

  // Nothing ever mounts: the hold ends and the empty bar takes over.
  ({ bar, clock, timers, first } = harness());
  bar.context.hiddenCard = null;
  clock.now += 100;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), first);
  clock.now += 1500;
  bar.run('syncPlayerBar()');
  assert.notEqual(bar.emptyPlayer(), first, 'after the hold the bar is rebuilt empty');
  assert.equal(bar.emptyPlayer().attributes['aria-label'], 'Player, nothing playing');

  // A bar that never showed a track has nothing to hold.
  const idle = listeningRoomHarness({ card: listeningRoomCardNode({ title: '' }), hasPlayer: false });
  idle.run('syncPlayerBar()');
  const idleFirst = idle.emptyPlayer();
  idle.context.hiddenCard = null;
  idle.run('syncPlayerBar()');
  assert.notEqual(idle.emptyPlayer(), idleFirst, 'an empty bar is simply rebuilt');
});

test('the Listening Room bar never copies the service 1x1 placeholder as artwork, and stays invisible over a showing bar until its artwork is drawn', () => {
  const card = listeningRoomCardNode({ artwork: 'data:image/gif;base64,R0lGOD' });
  card.children['.dn-deck__thumb img'][0].attributes['data-src'] = '/api/v3/covers/album/1?size=250';
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  const image = stand.querySelector('[data-part="player-bar-now"]').querySelector('.dn-player__cover').querySelector('img');
  assert.equal(image.attributes.src, '/api/v3/covers/album/1?size=250', 'the real address is used, not the placeholder');
  assert.equal(stand.getAttribute('data-dn-art-pending'), '', 'over the service bar, the new bar waits for its artwork');
  image.dispatchEvent({ type: 'load', target: image });
  assert.equal(stand.hasAttribute('data-dn-art-pending'), false, 'it shows once the artwork is drawn');

  const failing = listeningRoomHarness({ card: listeningRoomCardNode(), hasPlayer: true });
  failing.run('syncPlayerBar()');
  const failStand = failing.emptyPlayer();
  assert.equal(failStand.hasAttribute('data-dn-art-pending'), true);
  const failImage = failStand.querySelector('[data-part="player-bar-now"]').querySelector('.dn-player__cover').querySelector('img');
  failImage.dispatchEvent({ type: 'error', target: failImage });
  assert.equal(failStand.hasAttribute('data-dn-art-pending'), false, 'a cover that fails to load does not keep the bar hidden');

  const noArt = listeningRoomHarness({ card: listeningRoomCardNode({ artwork: '' }), hasPlayer: true });
  noArt.run('syncPlayerBar()');
  assert.equal(noArt.emptyPlayer().hasAttribute('data-dn-art-pending'), false, 'no artwork means nothing to wait for');

  const cold = listeningRoomHarness({ card: listeningRoomCardNode(), hasPlayer: false });
  cold.run('syncPlayerBar()');
  assert.equal(cold.emptyPlayer().hasAttribute('data-dn-art-pending'), false, 'with no bar showing there is nothing to flash over');

  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /\[data-dn-empty-player\]\[data-dn-art-pending\] \{ opacity: 0 !important; pointer-events: none !important; \}/, 'opacity rather than visibility, since the bar sets its own visibility on its parts');
});

test('Skip by rating explains why it is disabled while the Listening Room card is mirrored', () => {
  const bar = listeningRoomHarness({ card: listeningRoomCardNode(), hasPlayer: true });
  bar.run('syncPlayerBar()');
  const skip = bar.emptyPlayer().querySelector('[data-dn-control="skip"]');
  assert.equal(skip.attributes.title, 'Disabled in this View');
  assert.equal(skip.parentElement.attributes.title, 'Disabled in this View', 'the wrapper carries it too, since a disabled button may not take hover');

  const plain = listeningRoomHarness({ card: null, hasPlayer: false });
  plain.run('syncPlayerBar()');
  assert.equal(plain.emptyPlayer().querySelector('[data-dn-control="skip"]').attributes.title, 'Skip by rating', 'other views keep the ordinary title');
});

test('the Listening Room stand-in shows the EQ dot on Sound only while EQ is on and the EQ drawer is closed', () => {
  const card = listeningRoomCardNode();
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  // The Turntable's Sound button is what the card mirror reads, so it is set as the Sound source.
  const sound = fakeNode({ attributes: { 'aria-label': 'Open sound' } });
  sound.className = 'btn dn-btn-neutral dn-btn-md btn-square';
  bar.run('listeningRoomSound = sound', { sound });
  const mirror = () => bar.run('mirrorListeningRoomCard(stand, card)', { stand, card });
  const dot = () => stand.querySelector('[data-dn-mirror="sound"]').parentElement.querySelector('[data-dn-eq-dot]');

  mirror();
  assert.equal(dot(), null, 'EQ off: no dot');
  bar.drawer.shown = 'eq';
  mirror();
  assert.equal(dot(), null, 'the EQ drawer tab alone does not show the dot');

  bar.drawer.shown = null;
  sound.className = 'btn dn-btn-action btn-active';
  mirror();
  assert.equal(dot().attributes['aria-hidden'], 'true', 'EQ on shows the dot');
  bar.drawer.shown = 'eq';
  mirror();
  assert.equal(dot(), null, 'the service hides the dot while the EQ drawer is open');

  bar.drawer.shown = null;
  mirror();
  assert.ok(dot(), 'closing the drawer shows it again');
  bar.run('listeningRoomSound = null');
  mirror();
  assert.equal(dot(), null, 'a Sound control the service removes takes the dot with it');
});

test('the Listening Room stand-in follows attribute and text changes on the card, not only added nodes', () => {
  const card = listeningRoomCardNode({ queueCount: '2' });
  const bar = listeningRoomHarness({ card, hasPlayer: true });
  card.parentElement = fakeNode();
  const observers = [];
  const frames = [];
  bar.context.MutationObserver = class {
    constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
    observe(target, options) { this.target = target; this.options = options; }
    disconnect() { this.disconnected = true; }
  };
  bar.context.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  assert.equal(observers.length, 1, 'the card is watched');
  assert.equal(observers[0].target, card.parentElement, 'the watch covers the deck, so the Sound control beside the card is seen too');
  assert.equal(observers[0].options.characterData, true, 'a changed count or time is a text change, not a new node');
  assert.equal(observers[0].options.subtree, true);
  assert.ok(observers[0].options.attributeFilter.includes('aria-pressed'), 'a pressed toggle is an attribute change');

  const wrap = stand.querySelector('[data-dn-mirror="queue"]').parentElement;
  assert.equal(wrap.querySelector('[data-dn-queue-count]').textContent, '2');
  card.children.button[5].closest('.indicator').children['.indicator-item'][0].textContent = '5';
  card.children.button[3].attributes['aria-pressed'] = 'true';
  observers[0].callback();
  observers[0].callback();
  assert.equal(frames.length, 1, 'a burst of changes is mirrored once per frame');
  frames.shift()();
  assert.equal(wrap.querySelector('[data-dn-queue-count]').textContent, '5', 'the queue count follows the card');
  assert.equal(stand.querySelector('[data-dn-mirror="shuffle"]').attributes['aria-pressed'], 'true');
  const sound = fakeNode({ attributes: { 'aria-label': 'Open sound' } });
  bar.run('listeningRoomSound = sound', { sound });
  sound.className = 'btn dn-btn-action btn-active';
  observers[0].callback();
  frames.shift()();
  assert.ok(stand.querySelector('[data-dn-mirror="sound"]').parentElement.querySelector('[data-dn-eq-dot]'), 'turning EQ on shows the dot without any change to the card');

  bar.context.hiddenCard = null;
  bar.run('syncPlayerBar()');
  assert.equal(observers[0].disconnected, true, 'the watch ends with the stand-in');
});

test('the Track details popup reads the card format badge row and shows Local for a local track', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /player\.querySelector\('\.dn-deck__tray \.ml-auto'\)/, 'the badge and scrobble status are read from the row they sit in on the card');
  assert.match(block, /function deckLocalSource\(player\) \{\s*return Boolean\(player\.querySelector\('\.dn-deck__track'\) && player\.querySelector\('\.dn-deck__hint'\)\);/);
  assert.match(block, /const sourceText = source \? [^\n]*: \(deckLocal \? 'Local' : '-'\);/, 'a card with no source label shows Local when the deck is playing a local track');
  assert.match(block, /else if \(copiedIcon && deckLocal\) \{\s*setStyleIfChanged\(copiedIcon, 'color', 'rgb\(var\(--brand-localfiles\)\)'\);/, 'the local icon takes the service local-files colour, which is defined as a raw brand variable');
});

test('the Listening Room stand-in is rebuilt for a re-rendered card and is removed with the card', () => {
  const bar = listeningRoomHarness({ card: listeningRoomCardNode({ title: 'First' }), hasPlayer: true });
  bar.run('syncPlayerBar()');
  const firstStand = bar.emptyPlayer();

  bar.context.hiddenCard = listeningRoomCardNode({ title: 'Second' });
  bar.run('syncPlayerBar()');
  const secondStand = bar.emptyPlayer();
  assert.notEqual(secondStand, firstStand, 'a new card gets a new stand-in, so no mirrored listener outlives its card');
  assert.equal(secondStand.querySelector('[data-part="player-bar-now"]').querySelector('p').textContent, 'Second');

  bar.context.hiddenCard = null;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'the stand-in is removed with the card while the real player is present');
});

test('a Listening Room card with no track title keeps the stand-in empty and its controls disabled', () => {
  const bar = listeningRoomHarness({ card: listeningRoomCardNode({ title: '' }), hasPlayer: true });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  assert.equal(stand.attributes['aria-label'], 'Player, nothing playing');
  assert.equal(stand.querySelector('[data-part="player-bar-now"]').querySelector('p').textContent, '-');
  assert.equal(stand.querySelector('input[aria-label="Seek"]').disabled, true);
  assert.equal(stand.querySelector('[data-dn-mirror="play"]').disabled, true, 'no track means no playback control');
  assert.equal(stand.querySelector('[data-dn-mirror="next"]').disabled, true);
});

test('without a Listening Room card the stand-in keeps its ordinary labels', () => {
  const bar = listeningRoomHarness({ card: null, hasPlayer: false });
  bar.run('syncPlayerBar()');
  const stand = bar.emptyPlayer();
  assert.equal(stand.attributes['aria-label'], 'Player, nothing playing');
  assert.equal(stand.querySelector('[data-dn-mirror="play"]').attributes['aria-label'], undefined, 'nothing is mirrored');
});

function contentNode(initialClasses = []) {
  const classes = new Set(initialClasses);
  const node = {
    adds: 0,
    classList: {
      contains: name => classes.has(name),
      add: name => {
        if (!classes.has(name)) node.adds += 1;
        classes.add(name);
      },
      remove: name => { classes.delete(name); }
    }
  };
  return node;
}

// The service's localStorage: values are kept as strings, and a missing key reads as null.
function fakeStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: key => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); }
  };
}

function playerBarContext({ enabled, signedIn = () => false, hasPlayer = () => true, onRefresh = () => {}, storage = fakeStorage() }) {
  const listeners = {};
  const documentListeners = {};
  const insertions = new Map();
  const removals = [];
  let emptyPlayer = null;
  let mainContent = null;
  let sidebarFooter = null;
  const context = {
    ipcRenderer: {
      sendSync: () => enabled,
      on: (channel, handler) => { listeners[channel] = handler; }
    },
    webFrame: {
      insertCSS: css => {
        // The always-on deck Sound rule is not part of the preference-gated static CSS these tests track.
        if (css.startsWith('.dn-deck__eq')) return 'deck-sound';
        const key = `css-${insertions.size + removals.length + 1}`;
        insertions.set(key, css);
        return key;
      },
      removeInsertedCSS: key => {
        removals.push(key);
        insertions.delete(key);
      }
    },
    document: {
      // The preload runs before the service renders, so the document root may not exist yet.
      documentElement: null,
      body: {
        append: element => { emptyPlayer = element; }
      },
      addEventListener(type, handler) { (documentListeners[type] ||= []).push(handler); },
      createElement: () => {
        const node = fakeNode();
        node.remove = () => { if (emptyPlayer === node) emptyPlayer = null; };
        Object.defineProperty(node, 'innerHTML', {
          // The browser parses the stand-in markup; the fake models the nodes that are styled through CSSOM or mirrored.
          set(_html) { this.children = standInChildren(); }
        });
        return node;
      },
      querySelector: selector => {
        if (selector === '[data-dn-empty-player]') return emptyPlayer;
        if (selector === '[data-part="sidebar"]') return signedIn() ? {} : null;
        if (selector === '[data-part="player-bar"]') return hasPlayer() ? {
          querySelector: () => null
        } : null;
        if (selector === '.droppedneedle-main-content') return mainContent;
        if (selector === '.dn-rail__footer') return sidebarFooter;
        return null;
      }
    },
    onRefresh,
    localStorage: storage
  };
  vm.createContext(context);
  vm.runInContext(playerBarBlock(read('preload/primary-remote-preload.js')), context);
  return {
    run: (code, globals = {}) => { Object.assign(context, globals); return vm.runInContext(code, context); },
    context,
    insertions,
    removals,
    emptyPlayer: () => emptyPlayer,
    setMainContent: node => { mainContent = node; },
    setSidebarFooter: node => { sidebarFooter = node; },
    send: (channel, value) => listeners[channel](null, value),
    documentListeners
  };
}

test('static player bar preference defaults on and persists only explicit changes', () => {
  const fixture = configFixture({ url: 'https://one.test/' });
  let config = fixture.load();
  assert.equal(config.getStaticPlayerBarEnabled(), true);

  config.setStaticPlayerBarEnabled(false);
  config = fixture.load();
  assert.equal(config.getStaticPlayerBarEnabled(), false);
  assert.equal(fixture.data().url, 'https://one.test/');

  config.setStaticPlayerBarEnabled(true);
  assert.equal(fixture.load().getStaticPlayerBarEnabled(), true);
});

test('focused play view defaults to album art and persists only supported choices', () => {
  const fixture = configFixture({ url: 'https://one.test/', focusedPlayView: 'nonsense' });
  let config = fixture.load();
  assert.equal(config.getFocusedPlayView(), 'album-art', 'an invalid saved value falls back to album art');

  config.setFocusedPlayView('visualizer');
  config = fixture.load();
  assert.equal(config.getFocusedPlayView(), 'visualizer');
  assert.equal(fixture.data().url, 'https://one.test/');

  config.setFocusedPlayView('rainbow');
  assert.equal(fixture.load().getFocusedPlayView(), 'visualizer', 'an unsupported write leaves the saved choice alone');

  config.setFocusedPlayView('album-art');
  assert.equal(fixture.load().getFocusedPlayView(), 'album-art');
});

test('static player bar CSS is inserted during preload, before any document root exists', () => {
  const bar = playerBarContext({ enabled: true });
  assert.equal(bar.insertions.size, 1, 'the preference applies at preload');
  const [css] = bar.insertions.values();
  assert.match(css, /:root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\) \{/);
  assert.equal(bar.context.document.documentElement, null, 'no DOM was needed for the first paint');
});

test('static player bar removes its standalone controls when the preference is off', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /function removeStaticFavouriteButton\(\)/, 'turning static mode off removes the standalone Favourite overlay');
  assert.match(block, /removeStaticFavouriteButton\(\)/, 'the player sync removes the standalone Favourite in floating mode');
  assert.match(block, /button && button\.parentElement\) button\.remove\(\)/, 'only the injected standalone Favourite is removed');
});

test('static player bar CSS is not inserted when the preference is off at startup', () => {
  const bar = playerBarContext({ enabled: false });
  assert.equal(bar.insertions.size, 0);
  assert.equal(bar.removals.length, 0);
});

test('static player bar CSS follows the preference and re-measures the scrollbar on visibility changes', () => {
  let signedIn = false;
  let hasPlayer = true;
  let refreshes = 0;
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => signedIn,
    hasPlayer: () => hasPlayer,
    onRefresh: () => { refreshes += 1; }
  });
  bar.run('refreshOverlayScrollbar = onRefresh;');
  bar.context.document.documentElement = {
    dataset: { theme: 'dark' },
    classList: { toggle() {} }
  };
  const shown = () => bar.insertions.size === 1;
  const barVisible = () => bar.run('playerBarVisible');

  bar.run('syncPlayerBar()');
  assert.equal(shown(), true);
  assert.equal(barVisible(), false, 'the login page is not the service shell');
  assert.equal(bar.emptyPlayer(), null, 'the login page gets no stand-in');
  assert.equal(refreshes, 0);

  signedIn = true;
  bar.run('syncPlayerBar()');
  assert.equal(barVisible(), true);
  assert.equal(refreshes, 1, 'scrollbar is re-measured when the bar becomes visible');
  assert.equal(bar.emptyPlayer(), null, 'a real player is never doubled by a stand-in');

  bar.run('syncPlayerBar()');
  assert.equal(refreshes, 1, 'unchanged visibility does not re-measure the scrollbar');

  hasPlayer = false;
  bar.run('syncPlayerBar()');
  assert.notEqual(bar.emptyPlayer(), null, 'an empty service shell gets the stand-in');
  assert.equal(barVisible(), true, 'the stand-in keeps the scrollbar reservation');
  assert.equal(refreshes, 1, 'visibility is unchanged when the stand-in replaces the player');

  hasPlayer = true;
  bar.context.document.documentElement.dataset.theme = 'unknown';
  bar.run('syncPlayerBar()');
  assert.equal(barVisible(), false, 'unsupported themes are not treated as the service shell');
  assert.equal(bar.emptyPlayer(), null, 'the stand-in is removed outside the service shell');
  assert.equal(refreshes, 2);

  bar.context.document.documentElement.dataset.theme = 'midnight';
  bar.run('syncPlayerBar()');
  assert.equal(barVisible(), true);
  assert.equal(refreshes, 3);

  bar.send('primary-player-bar-preference', false);
  assert.equal(shown(), false, 'turning the preference off removes the static CSS');
  assert.equal(bar.removals.length, 1);
  assert.equal(barVisible(), false);
  assert.equal(bar.emptyPlayer(), null);

  bar.send('primary-player-bar-preference', true);
  assert.equal(shown(), true, 'turning the preference back on inserts the CSS again');
  bar.send('primary-player-bar-preference', true);
  assert.equal(bar.insertions.size, 1, 'repeating the same preference does not stack CSS');
});

test('the enhanced player root class follows the preference so the docked drawer applies only with the bar', () => {
  const bar = playerBarContext({ enabled: true });
  const classes = new Set();
  bar.context.document.documentElement = {
    dataset: { theme: 'dark' },
    classList: {
      toggle: (name, force) => {
        if (force) classes.add(name);
        else classes.delete(name);
      }
    }
  };
  bar.run('syncEnhancedPlayerRootClass()');
  assert.equal(classes.has('dn-enhanced-player'), true, 'an enabled preference marks the root');

  bar.send('primary-player-bar-preference', false);
  assert.equal(classes.has('dn-enhanced-player'), false, 'turning the preference off clears the root class live');

  bar.send('primary-player-bar-preference', true);
  assert.equal(classes.has('dn-enhanced-player'), true, 'turning the preference back on restores the root class');

  assert.match(read('preload/primary-remote-preload.js'), /refreshOverlayScrollbar = setupOverlayScrollbar\(\);\s*syncEnhancedPlayerRootClass\(\);/,
    'the root class is also applied once the document exists');
});

test('empty player stand-in mirrors the real player bar with dashes, placeholder art and disabled controls', () => {
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => true,
    hasPlayer: () => false
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  bar.run('syncPlayerBar()');

  const stand = bar.emptyPlayer();
  assert.ok(stand, 'the stand-in is added to the service shell');
  assert.equal(stand.attributes['data-dn-empty-player'], '');
  assert.equal(stand.attributes['aria-label'], 'Player, nothing playing');
  assert.equal(stand.querySelector('[data-testid="cover-placeholder"]').style.backgroundImage, 'linear-gradient(315deg, var(--color-cover-3), var(--color-cover-2))', 'placeholder art is set through CSSOM');
  assert.equal(stand.querySelector('input[aria-label="Seek"]').style['--fill'], '0%', 'Seek fill is set through CSSOM');
  assert.equal(stand.querySelector('input[aria-label="Volume"]').style['--fill'], '75%', 'Volume fill follows the service default when nothing is saved');

  const html = bar.run('emptyPlayerBarHtml');
  const tags = [...html.matchAll(/<(?:button|input|span)\b(?:[^>"]|"[^"]*")*>/g)].map(match => match[0]);
  const tagFor = label => tags.find(tag => tag.includes(`aria-label="${label}"`));
  const isInert = label => /\sinert(\s|>)/.test(tagFor(label) || '');

  assert.match(html, /data-testid="cover-placeholder"[\s\S]*<circle cx="50" cy="50" r="46"/, 'missing artwork uses the service record icon');
  assert.doesNotMatch(html, /\sstyle=/, 'inline style attributes in HTML are blocked by the service CSP; the stand-in sets them through CSSOM');
  assert.match(html, /<p class="truncate text-\[0\.9375rem\][^"]*"[^>]*>-<\/p>/, 'title shows a dash');
  assert.match(html, /<a class="dn-player__link"[^>]*>-<\/a><span class="px-1" aria-hidden="true">\u00b7<\/span><a class="dn-player__link"[^>]*>-<\/a>/, 'album and artist show dashes as placeholder links, in the live element order');
  assert.doesNotMatch(html, />Track - of -</, 'track position is removed');
  assert.match(html, /dn-player__grid[\s\S]*dn-player__transport[\s\S]*dn-player__tools/, 'uses the real player layout');
  assert.equal((html.match(/class="[^"]*dn-player__rule/g) || []).length, 2, 'both rules are kept');
  assert.equal((html.match(/>0:00</g) || []).length, 2, 'both times read 0:00');
  assert.doesNotMatch(html, /dn-empty-player__|dn-player__tabs|Close player/, 'no stand-in-only classes and no tabs above the bar');

  for (const label of ['Previous', 'Play', 'Next', 'Favourite', 'Ratings', '1 star', '5 stars', 'Toggle queue', 'Toggle lyrics', 'Toggle sound', 'Toggle shuffle', 'Repeat: off', 'Skip by rating', 'More player options']) {
    assert.ok(tagFor(label), `${label} is rendered`);
    assert.match(tagFor(label), /\sdisabled[\s>]/, `${label} is disabled, so the service dims it`);
  }
  assert.ok(tagFor('Seek'), 'Seek is rendered');
  assert.ok(isInert('Seek'), 'Seek is inert');
  assert.ok(tagFor('Volume'), 'Volume is rendered');
  assert.ok(!isInert('Volume') && !/\sdisabled[\s>]/.test(tagFor('Volume')), 'Volume keeps its normal appearance');
  assert.doesNotMatch(html, /data-dn-toggle/, 'settings buttons keep no local state');
  assert.equal((html.match(/data-dn-static-favourite/g) || []).length, 1, 'one standalone Favourite button is rendered');
  assert.match(html, /data-dn-static-favourite[\s\S]*?Toggle queue/, 'the standalone Favourite button is placed before the Playlist button');
  const trackMetadata = html.slice(html.indexOf('data-part="player-bar-now"'), html.indexOf('data-part="player-bar-controls"'));
  assert.doesNotMatch(trackMetadata, /aria-label="Favourite"/, 'the Favourite button is removed from under the track metadata');
  assert.equal((html.match(/aria-disabled="true"/g) || []).length, 0, 'source details live only in the popup');
  assert.doesNotMatch(html, /Track details|data-dn-static-details/, 'the stand-in has no duplicate Track details control');
  assert.equal((html.match(/\sdisabled[\s>]/g) || []).length, 17, 'playback, favourite, stars, Ratings, Queue, Lyrics, Sound, Shuffle, Repeat, Skip by rating and the three-dot menu are native disabled; the service dims them');
});

// The Ratings sync runs in every Enhanced Player state, so the fake gives each root the tool cluster the player markup ships with.
function ratingsStateDom() {
  class RatingsNode {
    constructor(attributes = {}) {
      this.attributes = { ...attributes };
      this.children = [];
      this.found = {};
      this.parentElement = null;
      this.className = '';
      this.innerHTML = '';
      this.textContent = '';
      this.disabled = false;
      this.hidden = false;
    }
    get firstElementChild() { return this.children[0] || null; }
    get nextElementSibling() {
      const siblings = this.parentElement ? this.parentElement.children : [];
      return siblings[siblings.indexOf(this) + 1] || null;
    }
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
    hasAttribute(name) { return name in this.attributes; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    addEventListener() {}
    append(...nodes) {
      for (const node of nodes) {
        node.remove();
        node.parentElement = this;
        this.children.push(node);
      }
    }
    after(node) {
      node.remove();
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this) + 1, 0, node);
      node.parentElement = this.parentElement;
    }
    remove() {
      if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
    }
    descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
    querySelector(selector) {
      if (selector in this.found) return this.found[selector];
      if (!(selector.startsWith('[') && selector.endsWith(']'))) return null;
      return this.descendants().find(node => attributeSelectorMatches(node, selector)) || null;
    }
  }
  const body = new RatingsNode();
  const document = {
    body,
    addEventListener() {},
    createElement: () => new RatingsNode(),
    querySelector: selector => body.querySelector(selector)
  };
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document,
    window: { innerWidth: 1200, innerHeight: 800, addEventListener() {} }
  };
  vm.createContext(context);
  vm.runInContext(playerBarBlock(read('preload/primary-remote-preload.js')), context);
  const node = attributes => new RatingsNode(attributes);
  // A root holds the tool cluster with the Favourite markup. The stand-in ships its Ratings control, but the service bar
  // does not, so the sync must create it there unless `withRatings` is false.
  const playerRoot = (attributes, { withRatings = true } = {}) => {
    const root = node(attributes);
    const tools = node();
    const cluster = node();
    const favourite = node({ 'data-dn-static-favourite': '', 'aria-label': 'Favourite' });
    cluster.append(favourite);
    if (withRatings) {
      const wrap = node();
      const ratings = node({ 'data-dn-static-ratings': '', 'aria-label': 'Ratings', 'aria-expanded': 'false' });
      ratings.disabled = true;
      wrap.append(ratings);
      cluster.append(wrap);
    }
    tools.append(cluster);
    root.append(tools);
    root.found['.dn-player__tools'] = tools;
    return root;
  };
  // The service's own rating stars, which Ratings reads and clicks. The fake looks them up by their exact selector.
  const nativeStars = (container, { disabled = false } = {}) => {
    for (let stars = 1; stars <= 5; stars += 1) {
      const label = stars === 1 ? '1 star' : `${stars} stars`;
      const star = node({ 'aria-label': label, 'aria-pressed': 'false' });
      star.disabled = disabled;
      container.found[`button[aria-label="${label}"]`] = star;
    }
  };
  // The Listening Room card's deck title, the only signal that a card track is playing.
  const trackTitle = (container, text) => {
    container.found['.dn-deck__track .truncate'] = Object.assign(node(), { textContent: text });
  };
  return { body, node, playerRoot, nativeStars, trackTitle, run: code => vm.runInContext(code, context) };
}


test('leaving the Listening Room keeps the same Ratings control on the stand-in, disabled and with its popup closed', () => {
  const dom = ratingsStateDom();
  const stand = dom.playerRoot({ 'data-dn-empty-player': '' });
  const card = dom.node({ 'data-dn-listening-room-card': '' });
  dom.body.append(stand, card);
  dom.run('syncStaticRatingsButton()');
  const ratings = stand.querySelector('[data-dn-static-ratings]');
  const panel = dom.body.querySelector('[data-dn-static-ratings-popover]');
  ratings.disabled = false;
  ratings.setAttribute('aria-expanded', 'true');
  panel.hidden = false;

  card.remove();
  dom.run('syncStaticRatingsButton()');

  assert.equal(stand.querySelector('[data-dn-static-ratings]'), ratings, 'the stand-in keeps the same Ratings control');
  assert.equal(ratings.disabled, true, 'Ratings is disabled once no service player is mounted');
  assert.equal(ratings.getAttribute('aria-expanded'), 'false', 'Ratings reports its popup as closed');
  assert.equal(panel.hidden, true, 'the open popup is closed');
});


test('the empty-player stand-in pads the service content only while it owns the padding class', () => {
  let signedIn = true;
  let hasPlayer = false;
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => signedIn,
    hasPlayer: () => hasPlayer
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  const padded = node => node.classList.contains('droppedneedle-player-visible');

  const content = contentNode();
  bar.setMainContent(content);
  bar.run('syncPlayerBar()');
  assert.equal(padded(content), true, 'the stand-in claims the padding class so rows clear the bar');
  assert.equal(content.adds, 1);

  bar.run('syncPlayerBar()');
  assert.equal(content.adds, 1, 're-syncing while the stand-in is shown does not write the class again');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(content), false, 'turning the bar off releases the class the stand-in added');

  bar.send('primary-player-bar-preference', true);
  assert.equal(padded(content), true, 'turning the bar back on claims the class again');

  const replaced = contentNode();
  bar.setMainContent(replaced);
  bar.run('syncPlayerBar()');
  assert.equal(padded(replaced), true, 'a re-rendered content element is claimed by the stand-in');

  hasPlayer = true;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'the live player replaces the stand-in');
  assert.equal(padded(replaced), true, 'the live player keeps the class, which the service owns');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(replaced), true, 'a claim released to the live player is not removed by the stand-in path');

  const serviceOwned = contentNode(['droppedneedle-player-visible']);
  bar.setMainContent(serviceOwned);
  bar.send('primary-player-bar-preference', true);
  hasPlayer = false;
  bar.run('syncPlayerBar()');
  assert.equal(serviceOwned.adds, 0, 'a class the service already set is not claimed again');
  assert.notEqual(bar.emptyPlayer(), null, 'the stand-in still appears');
  signedIn = false;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'leaving the service shell removes the stand-in');
  assert.equal(padded(serviceOwned), true, 'the class the service set is not removed when the stand-in did not add it');
});

test('the empty-player stand-in clears the sidebar footer with the same ownership as the content', () => {
  let signedIn = true;
  let hasPlayer = false;
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => signedIn,
    hasPlayer: () => hasPlayer
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  const padded = node => node.classList.contains('dn-rail__footer--player');

  const footer = contentNode();
  bar.setSidebarFooter(footer);
  bar.run('syncPlayerBar()');
  assert.equal(padded(footer), true, 'the stand-in claims the footer padding so sidebar links clear the bar');
  assert.equal(footer.adds, 1);

  bar.run('syncPlayerBar()');
  assert.equal(footer.adds, 1, 're-syncing while the stand-in is shown does not write the class again');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(footer), false, 'turning the bar off releases the footer class the stand-in added');

  bar.send('primary-player-bar-preference', true);
  assert.equal(padded(footer), true, 'turning the bar back on claims the footer class again');

  hasPlayer = true;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'the live player replaces the stand-in');
  assert.equal(padded(footer), true, 'the live player keeps the footer class, which the service owns');

  bar.send('primary-player-bar-preference', false);
  assert.equal(padded(footer), true, 'a claim released to the live player is not removed by the stand-in path');

  const serviceOwned = contentNode(['dn-rail__footer--player']);
  bar.setSidebarFooter(serviceOwned);
  bar.send('primary-player-bar-preference', true);
  hasPlayer = false;
  bar.run('syncPlayerBar()');
  assert.equal(serviceOwned.adds, 0, 'a footer class the service already set is not claimed again');
  assert.notEqual(bar.emptyPlayer(), null, 'the stand-in still appears');
  signedIn = false;
  bar.run('syncPlayerBar()');
  assert.equal(bar.emptyPlayer(), null, 'leaving the service shell removes the stand-in');
  assert.equal(padded(serviceOwned), true, 'the footer class the service set is not removed by the stand-in path');
});

test('volume reads label and value over its slider, with the same markup in the live bar and the stand-in', () => {
  const bar = playerBarContext({ enabled: true });
  const volumeBlock = markup => markup.match(/<div class="flex flex-col gap-1">[\s\S]*?<\/div>/)[0];
  const shape = markup => volumeBlock(markup).replace(/\svalue="[^"]*"/g, '').replace(/>[^<]+</g, '>_<');

  assert.equal(shape(bar.run('emptyPlayerBarHtml')), shape(read('tests/fixtures/service-player-bar.html')), 'the stand-in volume block uses the same elements and classes as the live bar');
  assert.ok(playerBarBlock(read('preload/primary-remote-preload.js')).includes('.dn-player__tools .items-baseline.justify-between { gap: .5rem; }'), 'the Volume label and value are spaced in both bars by the shared CSS');
});

test('volume slider width and divider follow the live bar breakpoints in both states', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const bar = playerBarContext({ enabled: true });
  const standIn = bar.run('emptyPlayerBarHtml');
  const service = read('tests/fixtures/service-player-bar.html');
  assert.match(standIn, /<input type="range" class="dn-range w-20 lg:w-28" min="0" max="100" value="100" aria-label="Volume">/, 'the stand-in slider uses the live width classes');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__tools input\[aria-label="Volume"\] \{ width: 5rem; \}/, 'the Volume slider is 5rem below lg in both bars');
  assert.match(block, /@media \(min-width: 1024px\) \{[\s\S]*?\$\{playerBarScope\} \.dn-player__tools input\[aria-label="Volume"\] \{ width: 7rem; \}/, 'the Volume slider is 7rem from lg up in both bars');
  assert.match(standIn, /<span class="dn-player__volume-head items-baseline justify-between" aria-hidden="true">/, 'the stand-in Volume label carries the live class, so the shared CSS shows it at 80rem like the live bar');
  assert.match(service, /<span class="dn-player__volume-head items-baseline justify-between" aria-hidden="true">/, 'the active fixture Volume label uses the live class');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__volume-head \{ display: none; \}/, 'the Volume label is hidden below 80rem in both states, as in the live bar');
  assert.match(block, /@media \(min-width: 1280px\) \{[\s\S]*?\$\{playerBarScope\} \.dn-player__tools \{ gap: 1\.25rem; \}\n\s*\$\{playerBarScope\} \.dn-player__volume-head \{ display: flex; \}/, 'the Volume label shows at 80rem and up in both states');
  assert.match(block, /@media \(min-width: 768px\) and \(max-width: 1279\.98px\) \{\n\s*\$\{playerBarScope\} \.dn-player__rule \{ display: none; \}\n\s*\$\{playerBarScope\} \.dn-player__tool-buttons \{ gap: \.25rem; \}/, 'between 48rem and 80rem the live bar hides every rule and tightens the tool buttons, and the stand-in does the same');
  assert.match(standIn, /<div class="dn-player__tool-buttons flex items-center gap-2">/, 'the stand-in tool buttons carry the live class the shared CSS targets');
  assert.match(service, /<div class="dn-player__tool-buttons flex items-center gap-2">/, 'the active fixture tool buttons carry the live class');
});

test('pending empty player volume is applied when the live player mounts', () => {
  const bar = playerBarContext({ enabled: true });
  const liveVolume = styledNode();
  liveVolume.dispatchEvent = () => {};
  const standIn = styledNode();
  let live = null;
  bar.context.Event = class { constructor(type, options = {}) { this.type = type; this.bubbles = options.bubbles; this.composed = options.composed; } };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-part="player-bar"]') return live;
    if (selector === '[data-dn-empty-player]') return standIn.parentElement ? standIn : null;
    return null;
  };

  bar.run(`
    playerVolume = 63;
    emptyPlayerVolumeDirty = true;
  `);
  live = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? liveVolume : null };
  bar.run('syncPlayerVolume()');

  assert.equal(liveVolume.value, '63');
  assert.equal(liveVolume.style['--fill'], '63%');
  assert.equal(bar.run('emptyPlayerVolumeDirty'), false);
});

test('empty player volume mirrors the last live player volume', () => {
  const bar = playerBarContext({ enabled: true });
  const liveVolume = styledNode();
  liveVolume.value = '42';
  const emptyVolume = styledNode();
  const live = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? liveVolume : null };
  const standIn = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? emptyVolume : null };
  let empty = false;
  bar.context.document.querySelector = selector => {
    if (selector === '[data-part="player-bar"]') return empty ? null : live;
    if (selector === '[data-dn-empty-player]') return empty ? standIn : null;
    return null;
  };

  bar.run('syncPlayerVolume()');
  empty = true;
  bar.run('syncPlayerVolume()');

  assert.equal(emptyVolume.value, '42');
  assert.equal(emptyVolume.style['--fill'], '42%');
});

// Element fakes for the volume input handler: the stand-in and live sliders match their own selectors, and a Turntable
// knob turns as the service's Knob does, reporting each new value on its aria-valuenow with the observers told.
function volumeInput(selector, attributes = {}) {
  const input = Object.assign(styledNode(), { attributes: { ...attributes }, value: '', matches: wanted => wanted === selector });
  input.getAttribute = name => (name in input.attributes ? input.attributes[name] : null);
  input.setAttribute = (name, value) => { input.attributes[name] = String(value); };
  input.dispatched = [];
  input.dispatchEvent = event => { input.dispatched.push(event); };
  return input;
}

function volumeObservers(bar) {
  const observers = [];
  bar.context.MutationObserver = class {
    constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() {}
  };
  bar.context.PointerEvent = class { constructor(type, options = {}) { this.type = type; Object.assign(this, options); } };
  bar.context.Event = class { constructor(type, options = {}) { this.type = type; this.bubbles = options.bubbles; this.composed = options.composed; } };
  return { observers, notify: knob => observers.filter(observer => observer.targets.includes(knob)).forEach(observer => observer.callback([])) };
}

// A Turntable Volume knob as Knob.svelte turns it (0-100, step 1, keyStep 5, default size). A drag sets the value from
// its vertical travel, 180 px across the range and rounded to 1, and only pointer 1 (the mouse) can be captured. Each
// change is kept in `history`, so a test sees every level the knob passed through.
function volumeKnob(observers, value) {
  const knob = volumeInput('', { role: 'slider', 'aria-label': 'Volume', 'aria-valuenow': String(value) });
  const history = [];
  let drag = null;
  let captured = null;
  knob.history = history;
  knob.getBoundingClientRect = () => ({ left: 0, top: 0, width: 136, height: 136 });
  knob.setPointerCapture = id => { if (id !== 1) throw new Error('NotFoundError: no active pointer'); captured = id; };
  knob.hasPointerCapture = id => captured === id;
  knob.releasePointerCapture = id => { if (captured === id) captured = null; };
  const setValue = next => {
    const bounded = Math.min(100, Math.max(0, Math.round(next)));
    if (bounded === Number(knob.getAttribute('aria-valuenow'))) return;
    knob.setAttribute('aria-valuenow', String(bounded));
    history.push(bounded);
    observers.filter(observer => observer.targets.includes(knob)).forEach(observer => observer.callback([]));
  };
  knob.dispatchEvent = event => {
    knob.dispatched.push(event);
    if (event.type === 'pointerdown' && event.button === 0) {
      knob.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, startY: event.clientY, startValue: Number(knob.getAttribute('aria-valuenow')) };
    } else if (event.type === 'pointermove' && drag && event.pointerId === drag.id) {
      setValue(drag.startValue + ((drag.startY - event.clientY) / 180) * 100);
    } else if (event.type === 'pointerup' && drag && event.pointerId === drag.id) {
      drag = null;
    }
  };
  return knob;
}

test('a stand-in drag with no service control stays pending until a live bar mounts', () => {
  const bar = playerBarContext({ enabled: true });
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? emptyVolume : null };
  bar.context.document.querySelector = selector => (selector === '[data-dn-empty-player]' ? standIn : null);
  volumeObservers(bar);

  emptyVolume.value = '37';
  bar.run('handlePlayerVolumeInput(emptyVolume)', { emptyVolume });

  assert.equal(bar.run('playerVolume'), 37);
  assert.equal(bar.run('emptyPlayerVolumeDirty'), true, 'the value waits for a service control');
  assert.deepEqual(emptyVolume.dispatched, [], 'the stand-in dispatches nothing of its own');
});

test('a live bar drag sets the stand-in and clears the pending value', () => {
  const bar = playerBarContext({ enabled: true });
  const liveVolume = volumeInput('[data-part="player-bar"] input[aria-label="Volume"]');
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => selector === 'input[aria-label="Volume"]' ? emptyVolume : null };
  bar.context.document.querySelector = selector => (selector === '[data-dn-empty-player]' ? standIn : null);
  bar.run('emptyPlayerVolumeDirty = true;');

  liveVolume.value = '58';
  bar.run('handlePlayerVolumeInput(liveVolume)', { liveVolume });

  assert.equal(bar.run('playerVolume'), 58);
  assert.equal(bar.run('emptyPlayerVolumeDirty'), false);
  assert.equal(emptyVolume.value, '58');
  assert.equal(emptyVolume.style['--fill'], '58%');
});

test('a stand-in drag on the Listening Room card sets the Turntable knob to the exact percent and saves it', () => {
  const storage = fakeStorage();
  const bar = playerBarContext({ enabled: true, storage });
  const { observers } = volumeObservers(bar);
  const knob = volumeKnob(observers, 100);
  const card = { parentElement: { querySelector: selector => (selector === '[role="slider"][aria-label="Volume"]' ? knob : null) } };
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-dn-listening-room-card]') return card;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };

  emptyVolume.value = '37';
  bar.run('handlePlayerVolumeInput(emptyVolume)', { emptyVolume });

  assert.deepEqual(knob.dispatched.map(event => event.type), ['pointerdown', 'pointermove', 'pointerup'], 'the knob is dragged once, with no wheel');
  assert.deepEqual(knob.history, [37], 'the knob lands on the exact percent in one move');
  assert.equal(knob.getAttribute('aria-valuenow'), '37', 'the knob reads the exact percent');
  assert.equal(knob.hasPointerCapture(1), false, 'the drag releases the knob');
  assert.equal(bar.run('playerVolume'), 37, 'the bar keeps the exact percent');
  assert.equal(bar.run('emptyPlayerVolumeDirty'), false);
  assert.equal(emptyVolume.value, '37', 'the stand-in shows the exact percent');
  assert.equal(storage.getItem('droppedneedle_player_volume'), '37', 'the saved volume is the exact percent');
});

test('a stand-in slider drag through several levels lands the Turntable knob, the bar and the saved volume on the same level', () => {
  const storage = fakeStorage({ droppedneedle_player_volume: '75' });
  const bar = playerBarContext({ enabled: true, storage });
  const { observers } = volumeObservers(bar);
  const knob = volumeKnob(observers, 75);
  const card = { parentElement: { querySelector: selector => (selector === '[role="slider"][aria-label="Volume"]' ? knob : null) } };
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-dn-listening-room-card]') return card;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };
  bar.run('syncPlayerVolume()');

  for (const level of [60, 42, 37]) {
    emptyVolume.value = String(level);
    bar.run('handlePlayerVolumeInput(emptyVolume)', { emptyVolume });
    assert.equal(knob.getAttribute('aria-valuenow'), String(level), `the knob reads ${level}`);
    assert.equal(bar.run('playerVolume'), level, `the bar keeps ${level}`);
    assert.equal(emptyVolume.value, String(level), `the slider shows ${level}`);
    assert.equal(storage.getItem('droppedneedle_player_volume'), String(level), `${level} is saved`);
  }

  assert.deepEqual(knob.history, [60, 42, 37], 'the knob moves through each level once, never to 0 or 100');
  assert.equal(knob.dispatched.some(event => event.type === 'wheel'), false, 'no wheel steps are sent');
});

test('a native drag on the stand-in slider leaves the knob until release, then lands it on the released level', () => {
  const storage = fakeStorage({ droppedneedle_player_volume: '75' });
  const bar = playerBarContext({ enabled: true, storage });
  const { observers } = volumeObservers(bar);
  const knob = volumeKnob(observers, 75);
  const card = { parentElement: { querySelector: selector => (selector === '[role="slider"][aria-label="Volume"]' ? knob : null) } };
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-dn-listening-room-card]') return card;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };
  bar.run('syncPlayerVolume()');
  bar.run('listenForPlayerVolume(document)');
  const fire = (type, target) => bar.documentListeners[type].forEach(handler => handler({ type, target }));

  fire('pointerdown', emptyVolume);
  for (const level of [60, 42, 37]) {
    emptyVolume.value = String(level);
    fire('input', emptyVolume);
    assert.deepEqual(knob.dispatched, [], `the knob is not touched while the slider is dragged to ${level}`);
    assert.equal(bar.run('playerVolume'), level, `the bar keeps ${level} during the drag`);
    assert.equal(storage.getItem('droppedneedle_player_volume'), String(level), `${level} is saved during the drag`);
  }
  fire('pointerup', emptyVolume);
  fire('change', emptyVolume);

  assert.deepEqual(knob.dispatched.map(event => event.type), ['pointerdown', 'pointermove', 'pointerup'], 'the knob is dragged once, on release');
  assert.deepEqual(knob.history, [37], 'the knob lands on the released level');
  assert.equal(knob.getAttribute('aria-valuenow'), '37', 'the knob reads the released level');
  assert.equal(bar.run('playerVolume'), 37, 'the bar keeps the released level');
});

test('the saved exact percent is kept on the first sync when the knob already holds it', () => {
  const storage = fakeStorage({ droppedneedle_player_volume: '37' });
  const bar = playerBarContext({ enabled: true, storage });
  volumeObservers(bar);
  const knob = volumeInput('', { role: 'slider', 'aria-label': 'Volume', 'aria-valuenow': '37' });
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-dn-listening-room-card]') return { parentElement: { querySelector: s => (s === '[role="slider"][aria-label="Volume"]' ? knob : null) } };
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };

  bar.run('syncPlayerVolume()');

  assert.equal(bar.run('playerVolume'), 37);
  assert.equal(emptyVolume.value, '37');
  assert.deepEqual(knob.dispatched, [], 'the knob is not moved on the first sync');
});

test('a Turntable knob turn after a stand-in drag is taken as the new bar level', () => {
  const bar = playerBarContext({ enabled: true });
  const { observers, notify } = volumeObservers(bar);
  const knob = volumeKnob(observers, 100);
  const card = { parentElement: { querySelector: selector => (selector === '[role="slider"][aria-label="Volume"]' ? knob : null) } };
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-dn-listening-room-card]') return card;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };

  emptyVolume.value = '37';
  bar.run('handlePlayerVolumeInput(emptyVolume)', { emptyVolume });
  assert.equal(bar.run('playerVolume'), 37);

  knob.setAttribute('aria-valuenow', '40');
  notify(knob);

  assert.equal(bar.run('playerVolume'), 40);
  assert.equal(emptyVolume.value, '40');
});

test('a stand-in drag writes the exact percent to the live bar while the Turntable knob is also on screen', () => {
  const bar = playerBarContext({ enabled: true });
  volumeObservers(bar);
  const knob = volumeInput('', { role: 'slider', 'aria-label': 'Volume', 'aria-valuenow': '65' });
  const liveVolume = volumeInput('[data-part="player-bar"] input[aria-label="Volume"]');
  const live = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? liveVolume : null) };
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[role="slider"][aria-label="Volume"]') return knob;
    if (selector === '[data-part="player-bar"]') return live;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };

  emptyVolume.value = '37';
  bar.run('handlePlayerVolumeInput(emptyVolume)', { emptyVolume });

  assert.equal(liveVolume.value, '37', 'the live bar takes the whole percent');
  assert.deepEqual(knob.dispatched, [], 'the knob is not turned while the live bar is on screen');
  assert.equal(bar.run('playerVolume'), 37);
  assert.equal(bar.run('emptyPlayerVolumeDirty'), false);
});

test('a Turntable knob change reaches the stand-in through its own observer, once per knob', () => {
  const bar = playerBarContext({ enabled: true });
  const { observers, notify } = volumeObservers(bar);
  const knob = volumeInput('', { role: 'slider', 'aria-label': 'Volume', 'aria-valuenow': '100' });
  const card = { parentElement: { querySelector: selector => (selector === '[role="slider"][aria-label="Volume"]' ? knob : null) } };
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[data-dn-listening-room-card]') return card;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };

  bar.run('syncPlayerVolume()');
  bar.run('syncPlayerVolume()');
  assert.equal(observers.length, 1, 'the knob is watched once, however often the bar syncs');

  knob.setAttribute('aria-valuenow', '60');
  notify(knob);
  assert.equal(bar.run('playerVolume'), 60);
  assert.equal(emptyVolume.value, '60');
  assert.deepEqual(knob.dispatched, [], 'a value read from the knob is not written back to it');
});

test('the Turntable knob sets the stand-in on an empty queue, before Colour the Record is drawn', () => {
  const bar = playerBarContext({ enabled: true });
  const { observers, notify } = volumeObservers(bar);
  const knob = volumeInput('', { role: 'slider', 'aria-label': 'Volume', 'aria-valuenow': '67' });
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  bar.context.document.querySelector = selector => {
    if (selector === '[role="slider"][aria-label="Volume"]') return knob;
    if (selector === '[data-dn-empty-player]') return standIn;
    return null;
  };

  bar.run('syncPlayerVolume()');
  assert.equal(bar.run('playerVolume'), 67, 'the knob value is read without any playback');
  assert.equal(emptyVolume.value, '67');
  assert.equal(emptyVolume.style['--fill'], '67%');

  knob.setAttribute('aria-valuenow', '68');
  notify(knob);
  assert.equal(emptyVolume.value, '68');
  assert.equal(observers.length, 1, 'the knob is watched from the first sync');
});

test('the stand-in opens at the volume saved on the last run, on an empty queue', () => {
  const bar = playerBarContext({
    enabled: true,
    signedIn: () => true,
    hasPlayer: () => false,
    storage: fakeStorage({ droppedneedle_player_volume: '63' })
  });
  bar.context.document.documentElement = { dataset: { theme: 'dark' }, classList: { toggle() {} } };
  bar.run('syncPlayerBar()');

  const volume = bar.emptyPlayer().querySelector('input[aria-label="Volume"]');
  assert.equal(volume.value, '63');
  assert.equal(volume.style['--fill'], '63%');
});

test('the saved volume is read as a 0-100 level and falls back to the service default of 75', () => {
  const storedVolumeAt = stored => playerBarContext({
    enabled: true,
    storage: fakeStorage(stored === undefined ? {} : { droppedneedle_player_volume: stored })
  }).run('readStoredPlayerVolume()');
  assert.equal(storedVolumeAt(undefined), 75, 'nothing is saved yet');
  assert.equal(storedVolumeAt('abc'), 75, 'a value that is not a number');
  assert.equal(storedVolumeAt(''), 75, 'a blank value is not read as 0');
  assert.equal(storedVolumeAt('  '), 75, 'a whitespace-only value is not read as 0');
  assert.equal(storedVolumeAt('150'), 100, 'a value above the range is clamped');
  assert.equal(storedVolumeAt('-5'), 0, 'a value below the range is clamped');
  assert.equal(storedVolumeAt('63'), 63);

  const unavailable = { getItem() { throw new Error('storage is disabled'); }, setItem() { throw new Error('storage is disabled'); } };
  assert.equal(playerBarContext({ enabled: true, storage: unavailable }).run('readStoredPlayerVolume()'), 75, 'unavailable storage uses the default');
});

test('a stand-in adjustment with no service control is saved and opens at the same level on the next launch', () => {
  const storage = fakeStorage();
  const first = playerBarContext({ enabled: true, storage });
  volumeObservers(first);
  const emptyVolume = volumeInput('[data-dn-empty-player] input[aria-label="Volume"]');
  const standIn = { querySelector: selector => (selector === 'input[aria-label="Volume"]' ? emptyVolume : null) };
  first.context.document.querySelector = selector => (selector === '[data-dn-empty-player]' ? standIn : null);

  emptyVolume.value = '63';
  first.run('handlePlayerVolumeInput(emptyVolume)', { emptyVolume });

  assert.equal(storage.getItem('droppedneedle_player_volume'), '63');
  assert.equal(playerBarContext({ enabled: true, storage }).run('playerVolume'), 63, 'the next launch starts at the saved level');
});

test('the divider after Volume is the only rule marked, found by document order', () => {
  const bar = playerBarContext({ enabled: true });
  const rule = position => ({
    position,
    attrs: {},
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; }
  });
  const left = rule(2);
  const right = rule(4);
  const volume = { compareDocumentPosition: node => node.position };
  const tools = {
    querySelector: selector => (selector === 'input[aria-label="Volume"]' ? volume : null),
    querySelectorAll: selector => (selector === '.dn-player__rule' ? [left, right] : [])
  };
  const player = { querySelector: selector => (selector === '.dn-player__tools' ? tools : null) };
  bar.context.Node = { DOCUMENT_POSITION_FOLLOWING: 4 };
  bar.context.document.querySelector = selector => (selector === '[data-part="player-bar"]' ? player : null);

  bar.run('syncStaticVolumeDivider()');
  assert.equal(right.attrs['data-dn-volume-divider-hidden'], '');
  assert.equal(left.attrs['data-dn-volume-divider-hidden'], undefined, 'the divider left of Volume stays visible');
});

test('the Skip by rating wrapper is tagged once, so its popover centring rule matches without :has()', () => {
  const bar = playerBarContext({ enabled: true });
  let sets = 0;
  const wrapper = {
    attrs: {},
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { sets += 1; this.attrs[name] = value; }
  };
  const skip = { parentElement: wrapper };
  const player = { querySelector: selector => (selector === 'button[aria-label="Skip by rating"]' ? skip : null) };
  bar.context.document.querySelector = selector => (selector === '[data-part="player-bar"]' ? player : null);

  bar.run('syncStaticSkipRating()');
  bar.run('syncStaticSkipRating()');
  assert.equal(wrapper.attrs['data-dn-skip-rating'], '');
  assert.equal(sets, 1, 'repeat passes leave the tag alone, so the document observer settles');
});

test('empty player stand-in styles reuse the real player breakpoints under its own scope', () => {
  const bar = playerBarContext({ enabled: true });
  const [css] = bar.insertions.values();
  assert.match(css, /:root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\) \.dn-player__tools \{[^}]*display: none; \}/, 'tools are hidden below 768px');
  assert.match(css, /@media \(min-width: 768px\) \{[\s\S]*?\[data-dn-empty-player\]\) \.dn-player__tools \{ display: flex;/);
  assert.match(css, /dn-empty-player\]\) \.dn-player__grid \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\)/, 'the base grid keeps three columns at every width so the transport stays centered');
  assert.doesNotMatch(css.slice(css.indexOf('@media (min-width: 1280px)')), /grid-template-columns/, 'no breakpoint overrides the grid columns');
  assert.match(css, /\[data-dn-empty-player\]\) \.dn-range::-webkit-slider-thumb \{/, 'the seek and volume thumbs match the real player');
  assert.doesNotMatch(css, /dn-empty-player__/);
  assert.doesNotMatch(read('preload/primary-remote-preload.js'), /dn-empty-player__/, 'the old stand-in class names are gone');
});

test('the track metadata reads song, artist, then album, with the separator hidden', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(read('tests/fixtures/service-player-bar.html'), /<p class="truncate[^"]*"><a class="dn-player__link" href="\/album\/id">Album<\/a><span class="px-1" aria-hidden="true">·<\/span><a class="dn-player__link" href="\/artist\/id">Artist<\/a><\/p>/, 'the service metadata line is album link, separator, then artist link');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now > \.min-w-0 > p:nth-of-type\(2\) \{ display: flex !important; flex-direction: column; \}/, 'the metadata line stacks its children');
  assert.match(block, /> p:nth-of-type\(2\) > a:first-of-type \{ order: 1; \}/, 'the album link is ordered after the artist link, so the artist sits on the second line');
  assert.match(block, /> p:nth-of-type\(2\) > span\[aria-hidden="true"\] \{ display: none; \}/, 'the middle dot separator is hidden');
});

test('empty player stand-in metadata mirrors the live metadata structure without a link target', () => {
  const bar = playerBarContext({ enabled: true });
  const metadataLine = markup => markup.match(/<p class="truncate text-xs[^"]*">[\s\S]*?<\/p>/)[0];
  const shape = markup => metadataLine(markup).replace(/\shref="[^"]*"/g, '').replace(/>[^<]+</g, '>_<');
  const live = read('tests/fixtures/service-player-bar.html');
  const standIn = bar.run('emptyPlayerBarHtml');

  assert.equal(shape(standIn), shape(live), 'the stand-in uses the same elements and order as the live bar, so the shared CSS stacks them alike');
  assert.doesNotMatch(metadataLine(standIn), /href/, 'the album and artist placeholders are not navigable links');
});

test('static player bar removes the file-format badge and keeps the playing bar tools in place', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now \.flex-wrap \{\n\s*display: none !important;/, 'the real and stand-in file-format badge is hidden in static mode');
  assert.match(block, /:root \[data-part="player-bar-now"\] \.dn-player__mono \{\n\s*display: none !important;/, 'the live track-position line is hidden under the track metadata');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now > \.min-w-0 \{ display: block !important; visibility: visible !important; opacity: 1 !important; \}/, 'live track metadata remains visible after playback starts');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__now > \.min-w-0 > p \{ display: block !important;/, 'artist, album and track title paragraphs stay visible');
  assert.match(block, /:root \[data-dn-empty-player\] \[data-testid="cover-placeholder"\] \{ color: var\(--color-base-content\) !important; opacity: \.72; \}/, 'empty artwork remains visible in dark and midnight themes');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__transport > div:first-child \{\n\s*width: 100%; justify-content: center;/, 'the media controls are centered over the scrubber');
  assert.match(block, /@media \(min-width: 768px\) \{[\s\S]*?\.dn-player__transport > div:first-child \{\n\s*box-sizing: border-box; padding-right: 2\.5rem;/, 'desktop controls reserve the details-icon width so the combined cluster stays centered over the scrubber');
  assert.match(block, /button\[aria-label\*="avourite" i\][^}]*display: none !important;/, 'the real metadata and mobile Favourite buttons are hidden');
  assert.match(block, /function syncStaticFavouriteButton\(\)/, 'a live standalone Favourite control is synchronized');
  assert.match(block, /cluster\.prepend\(button\)/, 'the live standalone Favourite control is placed at the start of the tools cluster');
  assert.match(block, /current\.click\(\)/, 'the live standalone Favourite control activates the service Favourite button');
  assert.doesNotMatch(block, /dn-player__tools > div > span:first-child/, 'the queue slot has no reserved width, so the count pill cannot push the Lyrics and Sound buttons; the service positions the pill absolutely, so the gaps stay 0.5rem in both states');
  assert.match(block, /\$\{playerBarScope\} \.dn-player__source \{\n\s*display: none !important;/, 'Local and FLAC move out of the bar and into the details popup');
  assert.match(block, /\$\{playerBarScope\} \[data-dn-volume-divider-hidden\] \{\n\s*display: none !important;/, 'the divider to the right of volume is hidden through a marker, not a sibling selector that depends on the service nesting');
  assert.match(block, /function syncStaticDetailsButton\(\)/, 'a live Track details control and popup are synchronized');
  assert.match(block, /if \(!player\) \{\n\s*removeStaticDetails\(\);\n\s*return;/, 'a missing player bar and stand-in removes the fixed details overlays');
  assert.match(block, /data-dn-static-details-live/, 'the live details control is identified as the static music control');
  assert.match(block, /panel\.offsetWidth \|\| 160/, 'the popup is measured to center it over the music icon');
  assert.match(block, /rect\.left \+ \(rect\.width \/ 2\)/, 'popup horizontal position is derived from the music icon center');
  assert.match(block, /repeatRect\.right \+ 8/, 'the live details control is positioned next to Repeat without mutating the service player DOM');
  assert.match(block, /window\.addEventListener\('resize', positionStaticDetailsOverlays\)/, 'the details icon follows window resizing');
  assert.match(block, /button\._dnStaticDetailsResizeObserver\.observe\(repeat\)/, 'the details icon follows the Repeat control layout');
  assert.match(block, /button\._dnStaticDetailsResizeObserver\.observe\(controls\)/, 'the details icon follows the media controls layout');
  assert.doesNotMatch(block, /insertAdjacentElement\('afterend', button\)/, 'details never mutate the service player control row');
  assert.match(block, /\[data-dn-details-source\]/, 'the popup consolidates the Local and FLAC source');
  assert.match(block, /<span>Format<\/span><strong data-dn-details-format>-<\/strong>/, 'Format is shown on a separate row below Source');
  assert.match(block, /sourceFormat = \(sourceParts\[1\] \|\| '-'\)\.toUpperCase\(\)/, 'Format values are uppercase');
  assert.match(block, /<span>Details<\/span><strong data-dn-details-file>-<\/strong>/, 'file details are shown on a row below Format');
  assert.match(block, /Lossless\|Mbps\|kHz\|Stereo/, 'Details use the remaining format badge tooltip values');
  assert.match(block, /formatText = \[sourceFormat !== '-' \? sourceFormat : badgeFormat, losslessLabel\]/, 'Format combines the uppercase file format, falling back to the badge, with Lossless');
  assert.match(block, /width: max-content; min-width: 12rem; max-width: calc\(100vw - 1rem\)/, 'popup grows horizontally without wrapping');
  assert.match(block, /grid-template-columns: auto minmax\(0, 1fr\)/, 'popup rows use a compact label/value grid');
  assert.match(block, /<span>Scrobble<\/span><strong data-dn-details-tracking>-<\/strong>/, 'Scrobble is shown below Details');
  assert.match(block, /data-dn-source-icon/, 'the popup renders the service source-specific icon next to the source name');
  assert.match(block, /const sourceSvg = source\?\.querySelector\?\.\('svg'\);\n\s*const sourceIcon = sourceSvg\?\.outerHTML/, 'the popup copies the original source SVG instead of replacing it');
  assert.match(block, /getComputedStyle\(sourceSvg\)/, 'the popup colours the icon from its own computed colour, not the label');
  assert.match(block, /setStyleIfChanged\(copiedIcon, 'color', sourceStyle\.color\);\n\s*setStyleIfChanged\(copiedIcon, 'stroke', sourceStyle\.stroke\);/, 'the copied SVG gets the resolved pill colour through CSSOM, since the service CSP blocks style attributes in HTML');
  assert.doesNotMatch(block, /sourceIconMarkup/, 'the colour is no longer applied through a wrapper span');
  assert.doesNotMatch(block, /setStyleIfChanged\(sourceLabel, 'color', sourceColor\)/, 'the source name keeps the popup text color');
  assert.match(block, /data-dn-scrobble-confirmed/, 'TRACKING uses a checkmark icon');
  assert.match(block, /data-dn-scrobble-tracked/, 'fully scrobbled state uses a separate green checkmark state');
  assert.match(block, /color: var\(--color-success, #4ade80\)/, 'fully scrobbled state is green');
  assert.match(block, /trackingText = 'TRACKED'/, 'tracked state is TRACKED');
  assert.match(block, /trackingText = 'TRACKING'/, 'pending state is TRACKING');
  assert.match(block, /d="M20 6 9 17l-5-5"/, 'the scrobble confirmation uses a visible checkmark path');
  assert.match(block, /trackingNow\.querySelectorAll\('span\[data-tip\], span, p, div, button'\)/, 'tracking lookup includes the tooltip badge and is bounded to track metadata');
  assert.match(block, /TRACKED\|SCROBBLED\|SENT\|CONFIRMED/, 'completed Scrobble states are recognized');
  assert.match(block, /data-tip/, 'the service Scrobble tooltip wrapper is recognized');
  assert.match(block, /getAttribute\?\.\('data-tip'\)/, 'the service data-tip state is read directly');
  assert.match(block, /TRACKING\|PENDING\|WAITING/, 'pending Scrobble states are recognized');
  assert.match(block, /\^SCROBBLING TO/, 'the completed ListenBrainz badge is recognized');
  assert.match(block, /let trackingText = 'TRACKING'/, 'unknown state defaults to TRACKING rather than a dash');
  assert.match(block, /setAttrIfChanged\(badge, 'data-dn-scrobble-hidden', ''\)/, 'the bottom Tracking badge is marked for hiding only after moving into the popup');
  assert.match(block, /\$\{playerBarScope\} \[data-dn-scrobble-hidden\] \{\s*display: none !important;/, 'the badge hide is a scoped CSS rule that lifts when the static bar is turned off');
  assert.doesNotMatch(block, /setStyleIfChanged\((?:match|parent|badge)/, 'the sync never writes inline display styles onto the service player DOM');
  assert.doesNotMatch(block, /player\.querySelectorAll\('\*'\)/, 'the details sync does not scan the entire player DOM');

  const bar = playerBarContext({ enabled: true });
  const html = bar.run('emptyPlayerBarHtml');
  assert.doesNotMatch(html, /title="No file"|No file|border-base-300/, 'the stand-in has no file-format badge');
});

// The remote preload runs these syncs from a document-wide MutationObserver. Any write they make
// re-triggers the observer, so a second pass over an unchanged page must write nothing.
function countingDom(favouriteSelector, scrobbleTip = 'Tracking', emptyQueue = false) {
  const counter = { writes: 0 };
  class El {
    constructor(tag) {
      this.tag = tag;
      this.attrs = {};
      this.children = [];
      this.parentElement = null;
      this._class = '';
      this._html = '';
      this._text = '';
      this._disabled = false;
      this._hidden = false;
      this.found = {};
      this.style = new Proxy({}, { set(target, key, value) { counter.writes += 1; target[key] = value; return true; } });
    }
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
    hasAttribute(name) { return name in this.attrs; }
    setAttribute(name, value) { counter.writes += 1; this.attrs[name] = String(value); }
    removeAttribute(name) { counter.writes += 1; delete this.attrs[name]; }
    get className() { return this._class; }
    set className(value) { counter.writes += 1; this._class = value; }
    get innerHTML() { return this._html; }
    set innerHTML(value) { counter.writes += 1; this._html = value; }
    get textContent() { return this._text; }
    set textContent(value) { counter.writes += 1; this._text = value; }
    get disabled() { return this._disabled; }
    set disabled(value) { counter.writes += 1; this._disabled = value; }
    get hidden() { return this._hidden; }
    set hidden(value) { counter.writes += 1; this._hidden = value; }
    get firstElementChild() { return this.children[0] || null; }
    append(child) { counter.writes += 1; child.parentElement = this; this.children.push(child); }
    prepend(child) { counter.writes += 1; child.parentElement = this; this.children.unshift(child); }
    insertAdjacentElement(position, child) { counter.writes += 1; child.parentElement = this.parentElement; const index = this.parentElement ? this.parentElement.children.indexOf(this) : -1; if (index >= 0) this.parentElement.children.splice(index + 1, 0, child); return child; }
    remove() { counter.writes += 1; }
    addEventListener() {}
    click() {}
    getBoundingClientRect() { return { left: 0, right: 100, top: 10, width: 40, height: 40 }; }
    querySelectorAll(selector) { return this.found[selector] || this.found['*'] || []; }
    querySelector(selector) {
      if (selector in this.found) return this.found[selector];
      const attribute = /^\[([\w-]+)\]$/.exec(selector);
      if (attribute) {
        const search = element => {
          for (const child of element.children) {
            if (attribute[1] in child.attrs) return child;
            const nested = search(child);
            if (nested) return nested;
          }
          return null;
        };
        return search(this);
      }
      if (selector.includes('data-dn-details-source') || selector.includes('data-dn-details-format') || selector.includes('data-dn-details-file') || selector.includes('data-dn-details-tracking')) {
        this.found[selector] = this.found[selector] || new El('strong');
        return this.found[selector];
      }
      return null;
    }
  }

  const cluster = new El('div');
  const tools = new El('div');
  tools.children.push(cluster);
  const repeat = new El('button');
  repeat.attrs['aria-label'] = 'Repeat: off';
  const controls = new El('div');
  repeat.parentElement = controls;
  controls.children.push(repeat);
  controls.found['button[aria-label*="Repeat" i]'] = repeat;
  const original = new El('button');
  original.attrs['aria-label'] = 'Remove from favourites';
  original._class = 'btn text-error';
  const source = new El('span');
  source._text = 'Local \u00b7 FLAC';
  // The service's Scrobble tooltip sits in the metadata row, beside the rating stars.
  const pill = new El('span');
  pill.attrs['data-tip'] = scrobbleTip;
  pill._text = scrobbleTip;
  const pillRow = new El('div');
  pillRow._text = `flac ${scrobbleTip}`;
  pillRow.children.push(pill);
  pill.parentElement = pillRow;
  pillRow.found['span[data-tip], span, p, div, button'] = pill;
  const formatBadge = new El('span');
  formatBadge.attrs.title = 'Lossless · 3.1 Mbps · 96 kHz · Stereo';
  const now = new El('div');
  now.found['*'] = [pillRow, pill, formatBadge];
  now.found['[title]'] = [formatBadge];
  const player = new El('div');
  player.children.push(tools);
  player.found = {
    '.dn-player__tools': tools,
    '[data-part="player-bar-controls"]': controls,
    '[data-part="player-bar-now"]': now,
    '.dn-player__source': source,
    [favouriteSelector]: original
  };
  const body = new El('body');
  let liveButton = null;
  let detailsPanel = null;
  const document = {
    body,
    addEventListener() {},
    createElement: tag => new El(tag),
    querySelector: selector => {
      if (selector === '[data-part="player-bar"]') return emptyQueue ? null : player;
      if (selector === '[data-dn-static-details-live]') {
        if (!liveButton) {
          liveButton = new El('button');
          liveButton.attrs['data-dn-static-details-live'] = '';
        }
        return liveButton;
      }
      if (selector === '[data-dn-static-details-popover]') {
        if (!detailsPanel) {
          detailsPanel = new El('section');
          detailsPanel.attrs['data-dn-static-details-popover'] = '';
          detailsPanel.found['[data-dn-details-source]'] = new El('strong');
          detailsPanel.found['[data-dn-details-format]'] = new El('strong');
          detailsPanel.found['[data-dn-details-file]'] = new El('strong');
          detailsPanel.found['[data-dn-details-tracking]'] = new El('strong');
        }
        return detailsPanel;
      }
      return body.querySelector(selector);
    }
  };
  if (emptyQueue) {
    const standIn = new El('section');
    standIn.attrs['data-dn-empty-player'] = '';
    standIn.found['[data-part="player-bar-controls"]'] = controls;
    body.children.push(standIn);
  }
  return { counter, document, cluster, body, pill, pillRow };
}

test('the service Scrobble badge is hidden by a scoped CSS hook, never by inline styles on its ancestors', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'));
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);

  assert.equal(dom.pill.attrs['data-dn-scrobble-hidden'], '', 'the Scrobble badge itself is marked for hiding');
  assert.equal(dom.pillRow.attrs['data-dn-scrobble-hidden'], undefined, 'the metadata row holding the badge is not marked');
  assert.equal(dom.pillRow.style.display, undefined, 'no inline display:none is written onto the metadata row, so title and artist survive turning the static bar off');
  assert.equal(dom.pill.style.display, undefined, 'the badge is hidden by the CSS hook rather than an inline style');
});

test('a completed ListenBrainz Scrobble badge reads as TRACKED and is removed from the metadata row', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'), 'Scrobbling to ListenBrainz');
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);

  assert.equal(dom.pill.attrs['data-dn-scrobble-hidden'], '', 'the completed badge is hidden from the metadata row');
  const tracking = dom.document.querySelector('[data-dn-static-details-popover]').found['[data-dn-details-tracking]'];
  assert.match(tracking.innerHTML, /data-dn-scrobble-tracked/, 'the popup shows the green TRACKED state');
  assert.doesNotMatch(tracking.innerHTML, /data-dn-scrobble-confirmed/, 'the popup does not show the pending TRACKING state');
});

test('static player bar centers the Skip by rating popup over its button', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /\[data-dn-skip-rating\] > :not\(button\) \{\s*left: 50% !important; right: auto !important; translate: -50% 0 !important;/);
  assert.doesNotMatch(block, /div:has\(> button\[aria-label="Skip by rating"\]\)/, 'the popover is centred by a tagged wrapper, not a :has() selector');
});

test('static player bar syncs are idempotent so the document MutationObserver cannot loop', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'));
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);

  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);
  assert.ok(dom.counter.writes > 0, 'the first pass builds the controls');
  assert.equal(dom.cluster.children.length, 1, 'one standalone Favourite button is created');
  assert.equal(dom.body.children.length, 2, 'one details button and one popup are created as fixed overlays');

  dom.counter.writes = 0;
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);
  vm.runInContext('syncStaticFavouriteButton(); syncStaticDetailsButton();', context);
  assert.equal(dom.counter.writes, 0, 'repeat passes over an unchanged page write nothing, so the observer settles');
  assert.equal(dom.cluster.children.length, 1, 'repeat passes do not duplicate the Favourite button');
  assert.equal(dom.body.children.length, 2, 'repeat passes do not duplicate the fixed details overlays');
});

test('an active Favourite keeps the neutral button background and shows only a red filled heart', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'));
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);
  vm.runInContext('syncStaticFavouriteButton();', context);

  const favourite = dom.cluster.children[0];
  assert.equal(favourite.className, 'btn dn-btn-neutral dn-btn-md btn-square', 'the active button keeps the neutral class used by the other player buttons');
  assert.equal(favourite.attrs['aria-pressed'], undefined, 'aria-pressed is omitted so daisyUI does not tint the active button background');
  assert.match(favourite.innerHTML, /fill="currentColor"[^>]*text-error|text-error[^>]*fill="currentColor"/, 'the heart is filled and red when active');
});

test('the Track details icon stays on an empty queue as a disabled control that stays closed', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  const favouriteSelector = (/const staticFavouriteSelector = '([^\n]*)';/.exec(block) || [])[1];
  assert.ok(favouriteSelector, 'the Favourite selector is a shared constant');
  const dom = countingDom(favouriteSelector.replace(/\\"/g, '"'), 'Tracking', true);
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(context);
  vm.runInContext(block, context);

  vm.runInContext('syncStaticDetailsButton();', context);
  const button = dom.body.children.find(child => 'data-dn-static-details-live' in child.attrs);
  const panel = dom.body.children.find(child => 'data-dn-static-details-popover' in child.attrs);
  assert.ok(button, 'the details icon is kept on the empty-queue stand-in');
  assert.equal(button.disabled, true, 'the details icon is disabled while nothing plays');
  assert.equal(panel.hidden, true, 'the details popup stays closed while nothing plays');
});

function classNames(markup) {
  return new Set([...markup.matchAll(/\sclass="([^"]*)"/g)].flatMap(([, value]) => value.split(/\s+/).filter(Boolean)));
}

test('empty player stand-in and its CSS only use classes the service player markup has', () => {
  const service = classNames(read('tests/fixtures/service-player-bar.html'));
  const bar = playerBarContext({ enabled: true });
  const [css] = bar.insertions.values();
  const standIn = classNames(bar.run('emptyPlayerBarHtml'));
  const styled = new Set([...css.matchAll(/\.(dn-[\w-]+)/g)].map(([, name]) => name));
  // The Turntable deck classes the Listening Room knob layout targets are the service's, outside the player bar fixture.
  const turntable = new Set(['dn-deck__controls', 'dn-deck__knobs', 'dn-deck__tone', 'dn-knob']);
  const missing = [...new Set([...standIn, ...styled])].filter(name => !service.has(name) && !turntable.has(name));
  assert.deepEqual(missing, [], 'classes the service player markup no longer has; refresh tests/fixtures/service-player-bar.html or update the stand-in');
});

test('static player bar CSS is injected through webFrame, not a style element the remote CSP can block', () => {
  const primary = read('preload/primary-remote-preload.js');
  assert.doesNotMatch(primary, /createElement\('style'\)/);
  assert.match(primary, /webFrame\.insertCSS\(staticPlayerBarCss\)/);
  assert.match(primary, /webFrame\.removeInsertedCSS\(staticPlayerBarCssKey\)/);
});

test('static player bar CSS pins the service player and hands page clearance to the service', () => {
  const primary = read('preload/primary-remote-preload.js');
  const block = playerBarBlock(primary);
  assert.match(block, /:root \{\s*--dn-static-bar-height: calc\(var\(--ms-player-height\) - 1\.5rem\);\s*--ms-player-clearance: calc\(var\(--dn-static-bar-height\) \+ var\(--ms-player-tabs-height\)\) !important;\s*\}/);
  assert.match(block, /const playerBarScope = ':root :is\(\[data-part="player-bar"\], \[data-dn-empty-player\]\)';/, 'the service player and the stand-in share one selector scope');
  assert.match(block, /\$\{playerBarScope\} \{[\s\S]*?position: fixed !important;[\s\S]*?bottom: var\(--ms-bottom-nav-offset\) !important;[\s\S]*?transform: none !important;[\s\S]*?height: var\(--dn-static-bar-height\) !important;[\s\S]*?\}/);
  assert.match(block, /border-left: 0 !important; border-right: 0 !important; border-bottom: 0 !important;/);
  assert.doesNotMatch(block, /drawer-side|app-shell|padding-bottom|PLAYER_BAR_HEIGHT/);
  assert.match(primary, /const bottomInset = \(\) => \{\s*if \(!playerBarVisible\) return 14;\s*const bar = document\.querySelector\('\[data-part="player-bar"\], \[data-dn-empty-player\]'\);\s*return 14 \+ \(bar \? Math\.max\(0, window\.innerHeight - bar\.getBoundingClientRect\(\)\.top\) : 0\);\s*\};/);
});

test('static player bar follows the service breakpoints above and below the bottom nav', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /@media \(max-width: 767\.98px\) \{\s*:root \{ --dn-static-bar-height: calc\(var\(--ms-player-height\) - \.75rem\); \}\s*\}/);
  assert.doesNotMatch(block, /[\s;{]bottom: 0 !important/);
});

test('static player bar hides the native Close player button only in static mode', () => {
  const primary = read('preload/primary-remote-preload.js');
  assert.match(primary, /:root \[data-part="player-bar"\] button\[aria-label="Close player"\] \{\s*display: none !important;\s*\}/);
});

test('static player bar no longer builds a duplicate player or hides the service player inline', () => {
  const primary = read('preload/primary-remote-preload.js');
  for (const removed of ['createPlayerBar', 'renderPlayerBarTrack', 'setServiceFloatingPlayerHidden', 'hiddenServicePlayers']) {
    assert.doesNotMatch(primary, new RegExp(removed));
  }
  assert.doesNotMatch(primary, /setProperty\('display', 'none', 'important'\)/);
});

test('primary preload wires the preference channel and keeps the scrollbar thumb styles intact', () => {
  const primary = read('preload/primary-remote-preload.js');
  assert.match(primary, /ipcRenderer\.on\('primary-player-bar-preference'/);
  assert.match(primary, /refreshOverlayScrollbar = setupOverlayScrollbar\(\)/);
  assert.match(primary, /opacity:0;' \+\n\s*'pointer-events:none;cursor:default;touch-action:none;' \+/);
  assert.match(read('main.js'), /send\('primary-player-bar-preference'/);
});

test('Settings exposes the Player toggle through the local preload and persists with rollback', () => {
  const html = read('assets/settings.html');
  const settings = read('assets/settings.js');
  const localPreload = read('preload/local-preload.js');

  assert.match(html, /id="player-tab"[^>]*aria-controls="player-panel"/);
  assert.match(html, /id="player-panel"[^>]*aria-labelledby="player-tab"/);
  assert.match(html, /id="static-player-toggle"/);
  assert.match(html, /id="static-player-status-message"/);
  assert.match(localPreload, /getStaticPlayerBarEnabled: \(\) => ipcRenderer\.invoke\('get-static-player-bar'\)/);
  assert.match(localPreload, /setStaticPlayerBarEnabled: enabled => ipcRenderer\.invoke\('set-static-player-bar', enabled\)/);
  assert.match(settings, /window\.serverAPI\.setStaticPlayerBarEnabled\(enabled\)/);
  assert.match(settings, /staticPlayerToggle\.checked = !enabled;/);
  assert.match(settings, /staticPlayerToggle\.checked = await window\.serverAPI\.getStaticPlayerBarEnabled\(\)/);
});
