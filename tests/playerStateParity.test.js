'use strict';

const assert = require('node:assert/strict');
const { assertBarMetadataLinks, assertMenuItem, assertNoBar, assertToolControl, createPlayerHarness, definePlayerMatrix } = require('./playerStateMatrix');

// Asserts that nothing matching the selector is on the page, and that no Enhanced Player bar is on screen.
function assertAbsent(world, selector, name) {
  assert.equal(world.document.querySelectorAll(selector).length, 0, `${name} is not on the page`);
  assertNoBar(world);
}

// A tool-cluster control must exist once, sit in the bar on screen, and be enabled only while a track is playing.
// Every state is listed, so a new state or control fails the file until each state has its check.
function toolControl(name, selector) {
  const enabled = world => assertToolControl(world, selector, { name, disabled: false });
  const disabled = world => assertToolControl(world, selector, { name, disabled: true });
  return {
    name,
    states: {
      'service-track': enabled,
      'listening-room-service-track': enabled,
      'stand-in-empty': disabled,
      'listening-room-empty': world => assertAbsent(world, selector, name)
    }
  };
}

// A More menu entry must exist once in the popover, labelled as the bar names it, and be enabled only while a track is
// playing. Its queue count is listed per state where one is shown. Checks are for the drawer closed; the open tab is
// covered by the menu behaviour tests.
function menuEntry(key, label, counts = {}) {
  const selector = `[data-dn-static-menu-item="${key}"]`;
  const check = (disabled, count) => world => assertMenuItem(world, key, { label, disabled, checked: false, count });
  return {
    name: `More > ${label}`,
    states: {
      'service-track': check(false, counts['service-track'] ?? null),
      'listening-room-service-track': check(false, counts['listening-room-service-track'] ?? null),
      'stand-in-empty': check(true, counts['stand-in-empty'] ?? null),
      'listening-room-empty': world => assertAbsent(world, selector, `More > ${label}`)
    }
  };
}

definePlayerMatrix({
  harness: createPlayerHarness(),
  controls: [
    toolControl('Ratings', '[data-dn-static-ratings]'),
    toolControl('More', '[data-dn-static-menu]'),
    menuEntry('queue', 'Playlist', { 'service-track': '11', 'listening-room-service-track': '11' }),
    menuEntry('lyrics', 'Lyrics'),
    menuEntry('sound', 'Sound'),
    // The service and the stand-in give a link an address only when there is a page for it. With no track there is none.
    {
      name: 'Bar metadata links',
      states: {
        'service-track': world => assertBarMetadataLinks(world, { name: 'Service bar', linked: true }),
        'listening-room-service-track': world => assertBarMetadataLinks(world, { name: 'Service bar', linked: true }),
        'stand-in-empty': world => assertBarMetadataLinks(world, { name: 'Stand-in', linked: false }),
        'listening-room-empty': world => assertAbsent(world, '.dn-player__link', 'Bar metadata links')
      }
    }
  ]
});
