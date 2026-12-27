'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function playerBarBlock(source) {
  const start = source.indexOf('// The static bar pins');
  const end = source.indexOf('function setupOverlayScrollbar()');
  assert.ok(start > 0 && end > start, 'player bar block should be extractable');
  return source.slice(start, end);
}

// A small DOM fake for the three-dot menu. It models only the selectors, events and layout reads the menu uses.
// The page shows either the service player bar or the Enhanced Player stand-in, which ships its own More button, and
// can hold a hidden Listening Room card that the stand-in mirrors.
function menuDom({ queuePressed = 'false', queueCount = '11', soundDisabled = true, standIn = false, card = null } = {}) {
  const counter = { writes: 0 };

  class El {
    constructor(tag, attrs = {}) {
      this.tag = tag;
      this.attrs = attrs;
      this.children = [];
      this.parentElement = null;
      this.listeners = {};
      this.style = {};
      this.rect = { left: 0, right: 0, top: 0, width: 0, height: 0 };
      this.outerHTML = '';
      this.textContent = '';
      this.clicks = 0;
      this._class = '';
      this._html = '';
      this._disabled = false;
      this._hidden = false;
    }
    get className() { return this._class; }
    set className(value) { counter.writes += 1; this._class = value; }
    get innerHTML() { return this._html; }
    set innerHTML(value) { counter.writes += 1; this._html = value; }
    get disabled() { return this._disabled; }
    set disabled(value) { counter.writes += 1; this._disabled = value; }
    get hidden() { return this._hidden; }
    set hidden(value) { counter.writes += 1; this._hidden = value; }
    get classList() { return { contains: name => this._class.split(/\s+/).includes(name) }; }
    get firstElementChild() { return this.children[0] || null; }
    get nextElementSibling() {
      const siblings = this.parentElement ? this.parentElement.children : [];
      return siblings[siblings.indexOf(this) + 1] || null;
    }
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
    setAttribute(name, value) { counter.writes += 1; this.attrs[name] = String(value); }
    append(child) {
      child.remove();
      child.parentElement = this;
      this.children.push(child);
      counter.writes += 1;
    }
    remove() {
      counter.writes += 1;
      if (!this.parentElement) return;
      this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
    }
    addEventListener(type, handler) { this.listeners[type] = [...(this.listeners[type] || []), handler]; }
    contains(node) {
      for (let current = node; current; current = current.parentElement) if (current === this) return true;
      return false;
    }
    getBoundingClientRect() { return this.rect; }
    click() {
      if (this.disabled) return;
      this.clicks += 1;
      dispatch(this, 'click', {});
    }
    querySelector(selector) { return findWithin(this, selector); }
    querySelectorAll(selector) { return findAllWithin(this, selector, []); }
    closest(selector) {
      for (let node = this; node; node = node.parentElement) if (matches(node, selector)) return node;
      return null;
    }
  }

  // Events bubble from the target to the document, stopping when a handler calls stopPropagation.
  function dispatch(target, type, init) {
    const event = { type, target, key: init.key, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {} };
    for (let node = target; node && !event.stopped; node = node.parentElement) {
      for (const handler of node.listeners[type] || []) handler(event);
    }
  }

  function matchesCompound(element, compound) {
    const tag = /^[a-z]+/i.exec(compound);
    if (tag && element.tag !== tag[0].toLowerCase()) return false;
    return (compound.match(/\.[\w-]+|\[[^\]]*\]/g) || []).every(part => {
      if (part[0] === '.') return element.classList.contains(part.slice(1));
      const [, name, operator, value, flag] = /^\[([\w-]+)(?:([*^]?=)"([^"]*)"(?: (i))?)?\]$/.exec(part);
      const actual = element.getAttribute(name);
      if (actual === null) return false;
      if (!operator) return true;
      if (operator === '=') return actual === value;
      if (operator === '^=') return actual.startsWith(value);
      return flag ? actual.toLowerCase().includes(value.toLowerCase()) : actual.includes(value);
    });
  }

  function matches(element, selector) {
    const compounds = selector.match(/(?:\[[^\]]*\]|[^\s[])+/g);
    if (!matchesCompound(element, compounds[compounds.length - 1])) return false;
    let ancestor = element.parentElement;
    for (let index = compounds.length - 2; index >= 0; index -= 1) {
      while (ancestor && !matchesCompound(ancestor, compounds[index])) ancestor = ancestor.parentElement;
      if (!ancestor) return false;
      ancestor = ancestor.parentElement;
    }
    return true;
  }

  function findWithin(root, selector) {
    for (const child of root.children) {
      if (matches(child, selector)) return child;
      const nested = findWithin(child, selector);
      if (nested) return nested;
    }
    return null;
  }

  function findAllWithin(root, selector, found) {
    for (const child of root.children) {
      if (matches(child, selector)) found.push(child);
      findAllWithin(child, selector, found);
    }
    return found;
  }

  const document = new El('#document');
  document.createElement = tag => new El(tag);
  const body = new El('body');
  document.append(body);
  document.body = body;

  function buildPlayer(asStandIn) {
    const player = asStandIn
      ? new El('section', { 'data-dn-empty-player': '', 'aria-label': 'Player, nothing playing' })
      : new El('div', { 'data-part': 'player-bar' });
    const tools = new El('div');
    tools.className = 'dn-player__tools';
    const cluster = new El('div');
    const queue = new El('button', { 'aria-label': 'Toggle queue', 'aria-pressed': queuePressed });
    const queueIcon = new El('svg');
    queueIcon.outerHTML = '<svg class="lucide-list-music"></svg>';
    queue.append(queueIcon);
    const queueWrap = new El('span');
    queueWrap.append(queue);
    const count = new El('span');
    count.className = 'dn-player__count';
    count.textContent = queueCount;
    queueWrap.append(count);
    const lyrics = new El('button', { 'aria-label': 'Toggle lyrics', 'aria-pressed': 'false' });
    const sound = new El('button', { 'aria-label': 'Toggle sound', 'aria-pressed': 'false' });
    sound.disabled = soundDisabled;
    cluster.append(queueWrap);
    cluster.append(lyrics);
    cluster.append(sound);
    if (asStandIn) {
      // The stand-in's own More button is disabled until a card track plays, as on the service bar.
      const more = new El('button', { 'aria-label': 'More player options', 'aria-expanded': 'false', 'aria-haspopup': 'menu', 'data-dn-static-menu': '', 'data-part': 'button' });
      more.disabled = true;
      cluster.append(more);
    }
    tools.append(cluster);
    player.append(tools);
    return { player, cluster, queue, count };
  }

  // The Listening Room card as the stand-in reads it: a track title, the Queue and Lyrics buttons, and a Queue count.
  function buildCard({ track, queueCount: cardQueueCount }) {
    const root = new El('div', { 'data-dn-listening-room-card': '' });
    const deck = new El('div');
    deck.className = 'dn-deck__track';
    const title = new El('span');
    title.className = 'truncate';
    title.textContent = track;
    deck.append(title);
    root.append(deck);
    const indicator = new El('span');
    indicator.className = 'indicator';
    const queue = new El('button', { 'aria-label': 'Open queue', 'aria-pressed': 'false' });
    const indicatorItem = new El('span');
    indicatorItem.className = 'indicator-item';
    indicatorItem.textContent = cardQueueCount;
    indicator.append(queue);
    indicator.append(indicatorItem);
    root.append(indicator);
    const lyrics = new El('button', { 'aria-label': 'Open lyrics' });
    root.append(lyrics);
    return { root, queue, lyrics };
  }

  let current = buildPlayer(standIn);
  let cardView = null;
  body.append(current.player);
  const setCard = options => {
    if (cardView) cardView.root.remove();
    cardView = options ? buildCard(options) : null;
    if (cardView) body.append(cardView.root);
  };
  const setPlayer = asStandIn => {
    current.player.remove();
    current = buildPlayer(asStandIn);
    body.append(current.player);
  };
  setCard(card);

  return {
    counter,
    document,
    body,
    get player() { return current.player; },
    get cluster() { return current.cluster; },
    get queue() { return current.queue; },
    get count() { return current.count; },
    get cardQueue() { return cardView && cardView.queue; },
    setCard,
    setPlayer,
    click: node => { if (!node.disabled) dispatch(node, 'click', {}); },
    key: (target, key) => dispatch(target, 'keydown', { key })
  };
}

function staticMenuContext(dom) {
  const context = {
    ipcRenderer: { sendSync: () => true, on() {} },
    webFrame: { insertCSS: () => 'key', removeInsertedCSS() {} },
    document: dom.document,
    window: { innerWidth: 1200, innerHeight: 800, addEventListener() {} }
  };
  vm.createContext(context);
  vm.runInContext(playerBarBlock(read('preload/primary-remote-preload.js')), context);
  return context;
}

test('the three-dot menu mirrors Playlist, Lyrics and Sound and proxies their clicks to the service', () => {
  const dom = menuDom({ queuePressed: 'true', queueCount: '11', soundDisabled: true });
  vm.runInContext('syncStaticMenu()', staticMenuContext(dom));

  const button = dom.document.querySelector('[data-dn-static-menu]');
  assert.equal(button.parentElement, dom.cluster, 'the dots button joins the service control cluster');
  assert.equal(button.getAttribute('aria-label'), 'More player options');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  const panel = dom.document.querySelector('[data-dn-static-menu-popover]');
  assert.equal(panel.parentElement, dom.body, 'the popover sits on body, outside the toolbar that could clip it');
  assert.equal(panel.hidden, true);
  const entry = key => panel.querySelector(`[data-dn-static-menu-item="${key}"]`);
  assert.match(entry('queue').innerHTML, /<span>Playlist<\/span><span data-dn-menu-count>11<\/span>/, 'Playlist shows the service queue count');
  assert.equal(entry('queue').getAttribute('aria-checked'), 'true', 'Playlist mirrors the pressed state');
  assert.equal(entry('lyrics').getAttribute('aria-checked'), 'false', 'Lyrics mirrors the unpressed state');
  assert.equal(entry('lyrics').disabled, false);
  assert.equal(entry('sound').disabled, true, 'a disabled service control stays disabled in the menu');
});

test('the three-dot menu opens from its button and closes on item click, outside click or Escape', () => {
  const dom = menuDom();
  const { document } = dom;
  vm.runInContext('syncStaticMenu()', staticMenuContext(dom));
  const button = document.querySelector('[data-dn-static-menu]');
  const panel = document.querySelector('[data-dn-static-menu-popover]');
  const entry = key => panel.querySelector(`[data-dn-static-menu-item="${key}"]`);

  button.rect = { left: 600, right: 640, top: 60, width: 40, height: 40 };
  dom.click(button);
  assert.equal(panel.hidden, false, 'the dots button opens the menu');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(panel.style.right, '560px', 'the menu aligns to the button');
  assert.equal(panel.style.bottom, '748px', 'the menu opens above the button');

  dom.click(entry('queue'));
  assert.equal(dom.queue.clicks, 1, 'Playlist clicks the service Playlist control');
  assert.equal(panel.hidden, true, 'choosing an item closes the menu');
  assert.equal(button.getAttribute('aria-expanded'), 'false');

  dom.click(button);
  dom.click(button);
  assert.equal(panel.hidden, true, 'a second click on the dots button closes the menu');

  dom.click(button);
  dom.click(dom.body);
  assert.equal(panel.hidden, true, 'clicking outside closes the menu');

  dom.click(button);
  dom.key(document, 'Escape');
  assert.equal(panel.hidden, true, 'Escape closes the menu');

  button.rect = { left: 0, right: 0, top: 0, width: 0, height: 0 };
  dom.click(button);
  assert.equal(panel.hidden, true, 'a button without a layout box does not open a detached menu');
});

test('turning the static bar off removes the dots button and popover; turning it back on adds one of each', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.match(block, /\} else \{\s*removeStaticFavouriteButton\(\);\s*removeStaticDetails\(\);\s*removeStaticMenu\(\);/, 'the player sync removes the menu when the static bar is off');

  const dom = menuDom();
  const context = staticMenuContext(dom);
  const { document, body, cluster } = dom;
  vm.runInContext('syncStaticMenu()', context);
  assert.equal(cluster.children.length, 4, 'the dots button joins the three service controls');

  vm.runInContext('removeStaticMenu()', context);
  assert.equal(document.querySelector('[data-dn-static-menu]'), null, 'the dots button is removed');
  assert.equal(document.querySelector('[data-dn-static-menu-popover]'), null, 'the popover is removed from body');
  assert.equal(cluster.children.length, 3, 'the service controls are left in place');

  vm.runInContext('syncStaticMenu()', context);
  assert.equal(cluster.children.filter(child => child.getAttribute('data-dn-static-menu') !== null).length, 1, 're-enabling adds one dots button');
  assert.equal(body.children.filter(child => child.getAttribute('data-dn-static-menu-popover') !== null).length, 1, 're-enabling adds one popover');
});

test('the three-dot menu settles after one pass and follows live Playlist state', () => {
  const dom = menuDom({ queueCount: '11' });
  const context = staticMenuContext(dom);
  vm.runInContext('syncStaticMenu()', context);

  dom.counter.writes = 0;
  vm.runInContext('syncStaticMenu(); syncStaticMenu();', context);
  assert.equal(dom.counter.writes, 0, 'repeat passes over an unchanged page write nothing, so the observer settles');
  assert.equal(dom.cluster.children.length, 4, 'repeat passes do not duplicate the dots button');

  dom.count.textContent = '12';
  dom.queue.setAttribute('aria-pressed', 'true');
  vm.runInContext('syncStaticMenu()', context);
  const entry = dom.document.querySelector('[data-dn-static-menu-item="queue"]');
  assert.match(entry.innerHTML, /<span data-dn-menu-count>12<\/span>/, 'the Playlist count follows the service');
  assert.equal(entry.getAttribute('aria-checked'), 'true', 'the Playlist checked state follows the service');
});

test('the stand-in keeps its own More button with no service player, and it stays disabled while nothing plays', () => {
  const dom = menuDom({ standIn: true });
  const context = staticMenuContext(dom);
  const more = dom.cluster.querySelector('[data-dn-static-menu]');
  assert.ok(more, 'the stand-in ships a More button in its cluster');

  vm.runInContext('syncStaticMenu()', context);
  assert.equal(dom.document.querySelector('[data-dn-static-menu]'), more, 'the stand-in button is refreshed in place, not removed');
  assert.equal(dom.document.querySelectorAll('[data-dn-static-menu]').length, 1, 'there is still exactly one More button');
  assert.equal(more.disabled, true, 'nothing plays, so More is disabled as it is on the service bar');
  assert.equal(more.getAttribute('aria-label'), 'More player options');

  const panel = dom.document.querySelector('[data-dn-static-menu-popover]');
  assert.ok(panel, 'the popover is still built for the stand-in');
  assert.equal(panel.querySelector('[data-dn-static-menu-item="queue"]').disabled, true, 'Playlist is disabled with nothing to mirror');

  more.rect = { left: 600, right: 640, top: 60, width: 40, height: 40 };
  dom.click(more);
  assert.equal(panel.hidden, true, 'a disabled More button does not open the menu');
});

test('the stand-in More button mirrors a playing Listening Room card: enabled, counted, and wired to the card', () => {
  const dom = menuDom({ standIn: true, card: { track: 'Song', queueCount: '5' } });
  const context = staticMenuContext(dom);
  vm.runInContext('syncStaticMenu()', context);

  const more = dom.cluster.querySelector('[data-dn-static-menu]');
  const panel = dom.document.querySelector('[data-dn-static-menu-popover]');
  const entry = key => panel.querySelector(`[data-dn-static-menu-item="${key}"]`);
  assert.equal(more.disabled, false, 'a playing card enables More');
  assert.match(entry('queue').innerHTML, /<span data-dn-menu-count>5<\/span>/, 'Playlist shows the card queue count');
  assert.equal(entry('queue').disabled, false);
  assert.equal(entry('lyrics').disabled, false, 'Lyrics is available from the card');

  more.rect = { left: 600, right: 640, top: 60, width: 40, height: 40 };
  dom.click(more);
  assert.equal(panel.hidden, false, 'the More button opens the menu');
  dom.click(entry('queue'));
  assert.equal(dom.cardQueue.clicks, 1, 'Playlist clicks the card Queue control, which the stand-in is mirroring');
  assert.equal(panel.hidden, true, 'choosing an item closes the menu');
});
