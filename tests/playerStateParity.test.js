'use strict';

const { assertBarMetadataLinks, assertMenuItem, assertToolControl, createPlayerHarness, definePlayerMatrix } = require('./playerStateMatrix');

// A tool-cluster control must exist once, sit in the bar on screen, and be enabled only while a track is playing.
// Every state is listed, so a new state or control fails the file until each state has its check.
function toolControl(name, selector) {
  const check = disabled => world => assertToolControl(world, selector, { name, disabled });
  return {
    name,
    states: {
      'service-track': check(false),
      'card-track': check(false),
      'card-empty': check(true),
      'stand-in-empty': check(true)
    }
  };
}

// A More menu entry must exist once in the popover, labelled as the bar names it, and be enabled only while a track is
// playing. Its queue count is listed per state where one is shown. Checks are for the drawer closed; the open tab is
// covered by the menu behaviour tests.
function menuEntry(key, label, counts = {}) {
  const check = (disabled, count) => world => assertMenuItem(world, key, { label, disabled, checked: false, count });
  return {
    name: `More > ${label}`,
    states: {
      'service-track': check(false, counts['service-track']),
      'card-track': check(false, counts['card-track']),
      'card-empty': check(true, counts['card-empty']),
      'stand-in-empty': check(true, counts['stand-in-empty'])
    }
  };
}

definePlayerMatrix({
  harness: createPlayerHarness(),
  controls: [
    toolControl('Ratings', '[data-dn-static-ratings]'),
    toolControl('More', '[data-dn-static-menu]'),
    menuEntry('queue', 'Playlist', { 'service-track': '11', 'card-track': '8', 'card-empty': '0' }),
    menuEntry('lyrics', 'Lyrics'),
    menuEntry('sound', 'Sound'),
    // The service and the stand-in give a link an address only when there is a page for it. With no track there is none.
    {
      name: 'Bar metadata links',
      states: {
        'service-track': world => assertBarMetadataLinks(world, { name: 'Service bar', linked: true }),
        'card-track': world => assertBarMetadataLinks(world, { name: 'Stand-in', linked: true }),
        'card-empty': world => assertBarMetadataLinks(world, { name: 'Stand-in', linked: false }),
        'stand-in-empty': world => assertBarMetadataLinks(world, { name: 'Stand-in', linked: false })
      }
    }
  ]
});
