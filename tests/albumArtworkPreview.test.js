const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'preload', 'primary-remote-preload.js'), 'utf8');

function createPage() {
  const listeners = new Map();
  let observer;
  let focused;

  class Element {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.attributes = {};
      this.style = { setProperty() {} };
      this.listeners = {};
    }

    setAttribute(name, value) { this.attributes[name] = value; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    append(...children) {
      for (const child of children) {
        child.parentElement = this;
        this.children.push(child);
      }
    }
    remove() {
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentElement = null;
    }
    matches(selector) {
      return selector === '.dn-album-hero__sleeve img' && this.tagName === 'IMG' &&
        Boolean(this.parentElement?.closest('.dn-album-hero__sleeve'));
    }
    closest(selector) {
      if (selector === '.dn-album-hero__sleeve img') return this.matches(selector) ? this : null;
      if (selector === '.dn-album-hero__sleeve' && this.className === 'dn-album-hero__sleeve') return this;
      if (selector === 'a, button, [role="button"]' &&
          (['A', 'BUTTON'].includes(this.tagName) || this.attributes.role === 'button')) return this;
      return this.parentElement?.closest(selector) || null;
    }
    querySelectorAll(selector) {
      return this.children.flatMap(child => [
        ...(child.matches(selector) ? [child] : []),
        ...child.querySelectorAll(selector)
      ]);
    }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    focus() {
      focused = this;
      this.listeners.focus?.();
    }
    blur() {
      if (focused === this) focused = undefined;
      this.listeners.blur?.();
    }
    showModal() {
      this.open = true;
      this.children[0]?.children[1]?.focus();
    }
    close() {
      this.open = false;
      this.listeners.close?.();
    }
  }

  const root = new Element('html');
  const body = new Element('body');
  root.append(body);
  const document = {
    documentElement: root,
    body,
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    getElementById(id) {
      const visit = node => {
        if (node.id === id) return node;
        for (const child of node.children) {
          const match = visit(child);
          if (match) return match;
        }
        return null;
      };
      return visit(root);
    },
    createElement: tag => new Element(tag),
    createElementNS: (namespace, tag) => new Element(tag),
    querySelectorAll: selector => root.querySelectorAll(selector),
    querySelector: () => null,
    contains: node => {
      while (node) {
        if (node === root) return true;
        node = node.parentElement;
      }
      return false;
    }
  };
  const window = {
    innerHeight: 800,
    scrollY: 0,
    scrollTo() {},
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    }
  };
  const context = {
    // The primary preload runs only when the main process authorizes its sender; the static player bar stays off.
    require: () => ({
      ipcRenderer: {
        send() {},
        on() {},
        sendSync: channel => channel === 'primary-remote-preload-authorized'
      },
      webFrame: { insertCSS() {} }
    }),
    document,
    window,
    navigator: {},
    URL,
    Node: { ELEMENT_NODE: 1 },
    HTMLAnchorElement: class {},
    MutationObserver: class {
      constructor(callback) { if (!observer) observer = callback; }
      observe() {}
    },
    getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '16px' }),
    setInterval() {}
  };

  function addCover(parent = body) {
    const sleeve = new Element('div');
    sleeve.className = 'dn-album-hero__sleeve';
    const cover = new Element('img');
    cover.alt = 'Album cover';
    cover.src = 'https://music.example/api/v3/covers/release-group/id?size=500';
    cover.currentSrc = cover.src;
    cover.naturalWidth = 500;
    sleeve.append(cover);
    parent.append(sleeve);
    return { sleeve, cover };
  }

  function dispatch(type, target, key) {
    const event = {
      type, target, key, isTrusted: false,
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; }
    };
    for (const listener of listeners.get(type) || []) {
      listener(event);
      if (event.stopped) break;
    }
    return event;
  }

  return {
    Element, body, addCover, dispatch,
    start() {
      vm.runInNewContext(source, context);
      for (const handler of listeners.get('DOMContentLoaded')) handler();
    },
    mutate(addedNodes = []) { observer([{ addedNodes }]); },
    dialog: () => body.children.find(child => child.tagName === 'DIALOG'),
    focused: () => focused
  };
}

test('opens only loaded album hero artwork and closes from the backdrop', () => {
  const page = createPage();
  const { cover } = page.addCover();
  const unrelated = new page.Element('img');
  unrelated.src = cover.src;
  unrelated.naturalWidth = 500;
  page.body.append(unrelated);
  page.start();

  assert.equal(cover.attributes.tabindex, '0');
  assert.equal(cover.attributes.role, 'button');
  assert.equal(cover.attributes['aria-label'], 'Enlarge album artwork');
  assert.equal(page.dispatch('click', unrelated).defaultPrevented, undefined);
  cover.naturalWidth = 0;
  assert.equal(page.dispatch('click', cover).defaultPrevented, undefined);
  cover.naturalWidth = 500;

  assert.equal(page.dispatch('click', cover).defaultPrevented, true);
  const dialog = page.dialog();
  const [image, button] = dialog.children[0].children;
  assert.equal(image.src, 'https://music.example/api/v3/covers/release-group/id?size=1200');
  assert.equal(image.alt, cover.alt);
  assert.equal(button.className, 'btn dn-btn-neutral dn-btn-md btn-circle');
  assert.equal(button.attributes['data-part'], 'button');
  assert.equal(button.attributes['aria-label'], 'Close enlarged artwork');
  assert.equal(page.focused(), undefined);
  assert.equal(button.style.opacity, '0');
  assert.equal(button.style.pointerEvents, 'none');
  image.listeners.mouseenter();
  assert.equal(button.style.opacity, '0');
  assert.equal(button.style.pointerEvents, 'none');
  image.listeners.mousemove();
  assert.equal(button.style.opacity, '1');
  assert.equal(button.style.pointerEvents, 'auto');
  image.listeners.mouseleave();
  assert.equal(button.style.opacity, '0');
  assert.equal(button.style.pointerEvents, 'none');
  image.listeners.mouseenter();
  assert.equal(button.style.opacity, '1');
  assert.equal(button.style.pointerEvents, 'auto');
  image.listeners.mouseleave();
  assert.equal(button.style.opacity, '0');
  assert.equal(button.style.pointerEvents, 'none');
  dialog.listeners.click({ target: dialog.children[0] });
  assert.equal(page.dialog(), dialog);
  dialog.listeners.click({ target: dialog });
  assert.equal(page.dialog(), undefined);
  assert.equal(page.focused(), cover);
});

test('preserves other URL parameters and falls back when larger artwork fails', () => {
  const page = createPage();
  const { cover } = page.addCover();
  cover.currentSrc = 'https://music.example/cover?token=abc&size=500&v=2#front';
  page.start();
  page.dispatch('click', cover);
  const image = page.dialog().children[0].children[0];
  assert.equal(image.src, 'https://music.example/cover?token=abc&size=1200&v=2#front');
  image.listeners.error();
  assert.equal(image.src, cover.currentSrc);
});

test('keeps artwork URLs without a size parameter unchanged', () => {
  const page = createPage();
  const { cover } = page.addCover();
  cover.currentSrc = 'https://music.example/cover?version=1';
  page.start();
  page.dispatch('click', cover);
  const image = page.dialog().children[0].children[0];
  assert.equal(image.src, cover.currentSrc);
  assert.equal(image.listeners.error, undefined);
});

test('handles SPA navigation, keyboard activation, and the close button', () => {
  const page = createPage();
  page.start();
  const { sleeve, cover } = page.addCover();
  page.mutate([sleeve]);
  assert.equal(cover.attributes.role, 'button');
  assert.equal(page.dispatch('keydown', cover, 'a').defaultPrevented, undefined);
  assert.equal(page.dispatch('keydown', cover, 'Enter').defaultPrevented, true);
  const dialog = page.dialog();
  const button = dialog.children[0].children[1];
  assert.equal(page.focused(), button);
  assert.equal(button.style.opacity, '1');
  dialog.children[0].children[1].listeners.click();
  assert.equal(page.dialog(), undefined);
  assert.equal(page.focused(), cover);

  assert.equal(page.dispatch('keydown', cover, ' ').defaultPrevented, true);
  sleeve.remove();
  page.mutate();
  assert.equal(page.dialog(), undefined);
});

test('does not replace existing interactive album artwork', () => {
  const page = createPage();
  const link = new page.Element('a');
  page.body.append(link);
  const { cover } = page.addCover(link);
  page.start();
  assert.equal(cover.hasAttribute('role'), false);
  assert.equal(page.dispatch('click', cover).defaultPrevented, undefined);
  assert.equal(page.dialog(), undefined);
});
