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

// A small DOM fake for the Ratings popup. It models only the selectors, events and layout reads the Ratings code uses.
function ratingsDom({ pressed = 0, enabled = true, groupAttrs = { role: 'group', 'aria-label': 'Track rating' } } = {}) {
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
    after(node) {
      node.remove();
      const siblings = this.parentElement.children;
      node.parentElement = this.parentElement;
      siblings.splice(siblings.indexOf(this) + 1, 0, node);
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
      const [, name, operator, value, flag] = /^\[([\w-]+)(?:(\*?=)"([^"]*)"(?: (i))?)?\]$/.exec(part);
      const actual = element.getAttribute(name);
      if (actual === null) return false;
      if (!operator) return true;
      if (operator === '=') return actual === value;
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

  const document = new El('#document');
  document.createElement = tag => new El(tag);
  const body = new El('body');
  document.append(body);
  document.body = body;

  const player = new El('div', { 'data-part': 'player-bar' });
  const tools = new El('div');
  tools.className = 'dn-player__tools';
  const cluster = new El('div');
  const favourite = new El('button', { 'aria-label': 'Favourite', 'data-dn-static-favourite': '' });
  const lyrics = new El('button', { 'aria-label': 'Toggle lyrics', 'aria-pressed': 'false' });
  cluster.append(favourite);
  cluster.append(lyrics);
  tools.append(cluster);
  player.append(tools);

  // The service's own rating stars sit in the track metadata; the static bar hides them and reads their state.
  const group = new El('div', groupAttrs);
  const natives = {};
  for (let stars = 1; stars <= 5; stars += 1) {
    const label = stars === 1 ? '1 star' : `${stars} stars`;
    const native = new El('button', { 'aria-label': label, 'aria-pressed': stars <= pressed ? 'true' : 'false' });
    native.disabled = !enabled;
    group.append(native);
    natives[stars] = native;
  }
  player.append(group);
  body.append(player);

  return { counter, document, body, cluster, favourite, natives };
}

function ratingsContext(dom) {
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

test('the Ratings button follows Favourite, shows an empty star when unrated and a filled star with the count when rated', () => {
  const unrated = ratingsDom({ pressed: 0 });
  vm.runInContext('syncStaticRatingsButton()', ratingsContext(unrated));
  const button = unrated.document.querySelector('[data-dn-static-ratings]');
  const wrap = button.parentElement;
  assert.equal(unrated.favourite.nextElementSibling, wrap, 'Ratings sits directly after Favourite');
  assert.equal(wrap.parentElement, unrated.cluster, 'Ratings joins the service control cluster');
  assert.equal(button.getAttribute('aria-label'), 'Ratings');
  assert.match(button.innerHTML, /fill="none"/, 'an unrated track shows an empty star');
  assert.equal(wrap.querySelector('[data-dn-static-ratings-count]'), null, 'an unrated track has no count');

  const rated = ratingsDom({ pressed: 3 });
  vm.runInContext('syncStaticRatingsButton()', ratingsContext(rated));
  const ratedButton = rated.document.querySelector('[data-dn-static-ratings]');
  const badge = ratedButton.parentElement.querySelector('[data-dn-static-ratings-count]');
  assert.equal(ratedButton.getAttribute('aria-label'), 'Ratings: 3 of 5 stars');
  assert.match(ratedButton.innerHTML, /fill="currentColor"/, 'a rated track shows a filled star');
  assert.ok(badge, 'a rated track shows a count badge');
  assert.equal(badge.textContent, '3', 'the count is the rating');
  assert.equal(badge.getAttribute('aria-hidden'), 'true');
  assert.equal(badge.classList.contains('dn-player__count'), false, 'the badge does not reuse the service-scoped count class');
});

test('the five-star popup opens above the button and each star clicks the matching native rating button', () => {
  const dom = ratingsDom({ pressed: 1 });
  const context = ratingsContext(dom);
  vm.runInContext('syncStaticRatingsButton()', context);
  const { document, body, natives } = dom;
  const button = document.querySelector('[data-dn-static-ratings]');
  const panel = document.querySelector('[data-dn-static-ratings-popover]');
  const item = stars => panel.querySelector(`[data-dn-static-rating-item="${stars}"]`);

  assert.equal(panel.parentElement, body, 'the popup sits on body, outside the toolbar that could clip it');
  assert.equal(panel.hidden, true);

  button.rect = { left: 600, right: 640, top: 60, width: 40, height: 40 };
  button.click();
  assert.equal(panel.hidden, false, 'the button opens the popup');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(panel.style.left, '530px', 'the popup is centred on the button');
  assert.equal(panel.style.bottom, '748px', 'the popup opens above the button');
  assert.equal(item(1).getAttribute('aria-pressed'), 'true', 'the current rating is shown as pressed');
  assert.equal(item(2).getAttribute('aria-pressed'), 'false');

  item(4).click();
  assert.equal(natives[4].clicks, 1, 'the fourth star clicks the service 4 stars control');
  assert.deepEqual(Object.entries(natives).filter(([stars]) => stars !== '4').map(([, native]) => native.clicks), [0, 0, 0, 0], 'no other rating control is clicked');
  assert.equal(panel.hidden, true, 'choosing a star closes the popup');
  assert.equal(button.getAttribute('aria-expanded'), 'false');

  button.click();
  body.click();
  assert.equal(panel.hidden, true, 'clicking outside closes the popup');
});

test('repeat syncs write nothing, rating changes follow the service, and removal clears the button and popup', () => {
  const dom = ratingsDom({ pressed: 2 });
  const context = ratingsContext(dom);
  const { document, cluster, natives } = dom;
  vm.runInContext('syncStaticRatingsButton()', context);

  dom.counter.writes = 0;
  vm.runInContext('syncStaticRatingsButton(); syncStaticRatingsButton();', context);
  assert.equal(dom.counter.writes, 0, 'repeat passes over an unchanged page write nothing, so the observer settles');
  assert.equal(cluster.children.length, 3, 'repeat passes do not duplicate the Ratings button');

  natives[3].setAttribute('aria-pressed', 'true');
  natives[4].setAttribute('aria-pressed', 'true');
  vm.runInContext('syncStaticRatingsButton()', context);
  const button = document.querySelector('[data-dn-static-ratings]');
  assert.equal(button.getAttribute('aria-label'), 'Ratings: 4 of 5 stars', 'the highest pressed native star is the rating');
  assert.equal(button.parentElement.querySelector('[data-dn-static-ratings-count]').textContent, '4', 'the count follows the service');

  const source = read('preload/primary-remote-preload.js');
  assert.match(playerBarBlock(source), /removeStaticFavouriteButton\(\);\s*removeStaticDetails\(\);\s*removeStaticMenu\(\);\s*removeStaticRatings\(\);/, 'the player sync removes Ratings when the static bar is off');

  vm.runInContext('removeStaticRatings()', context);
  assert.equal(document.querySelector('[data-dn-static-ratings]'), null, 'the Ratings button is removed');
  assert.equal(document.querySelector('[data-dn-static-ratings-popover]'), null, 'the popup is removed from body');
  assert.equal(cluster.children.length, 2, 'the service controls are left in place');

  vm.runInContext('syncStaticRatingsButton()', context);
  assert.equal(cluster.children.length, 3, 're-enabling adds one Ratings button');
  assert.equal(dom.document.body.children.filter(child => child.getAttribute('data-dn-static-ratings-popover') !== null).length, 1, 're-enabling adds one popup');
});

test('the native stars are found by their labels, so Ratings stays enabled whatever the group around them is called', () => {
  const dom = ratingsDom({ pressed: 2, groupAttrs: { 'aria-label': 'Rate track' } });
  vm.runInContext('syncStaticRatingsButton()', ratingsContext(dom));
  const button = dom.document.querySelector('[data-dn-static-ratings]');
  const panel = dom.document.querySelector('[data-dn-static-ratings-popover]');
  assert.equal(button.disabled, false, 'enabled native stars keep Ratings enabled');
  assert.equal(button.getAttribute('aria-label'), 'Ratings: 2 of 5 stars');

  button.rect = { left: 600, right: 640, top: 60, width: 40, height: 40 };
  button.click();
  assert.equal(panel.hidden, false, 'the button opens the popup');
  panel.querySelector('[data-dn-static-rating-item="5"]').click();
  assert.equal(dom.natives[5].clicks, 1, 'the fifth star clicks the service 5 stars control');
});

test('static mode hides the native star row by the star buttons it holds, not only by a Track rating group label', () => {
  const block = playerBarBlock(read('preload/primary-remote-preload.js'));
  assert.ok(block.includes('.dn-player__now :is([role="group"][aria-label^="Track rating"], :has(> button:is([aria-label="1 star"], [aria-label="2 stars"], [aria-label="3 stars"], [aria-label="4 stars"], [aria-label="5 stars"]))) {\n      display: none !important;'), 'the native star row is hidden in static mode');
  assert.doesNotMatch(block, /\$\{playerBarScope\} :is\(\[role="group"\]\[aria-label\^="Track rating"\]/, 'the filter popup is not hidden with the metadata stars');
});
