'use strict';

const CDP_PROTOCOL_VERSION = '1.3';

// Runs in the service page's main world before its scripts. Width media queries answer as if the window were
// narrower by the docked side drawer's width, so JavaScript media-query hooks lay out like the shifted CSS.
// The shell preload publishes the shift as data-dn-page-shift on <html> and dispatches a dn-page-shift event.
// Queries without width conditions are returned as native lists, so other preferences keep their behavior.
function installDockedMatchMedia() {
  const nativeMatchMedia = window.matchMedia.bind(window);
  const shiftCondition = (condition, px) => condition.replace(/(\d*\.?\d+)(px|em|rem)\b/g, (length, value, unit) => {
    // Media-query em and rem resolve against the initial 16px font size, not the page's own root size.
    const delta = unit === 'px' ? px : px / 16;
    return `${Math.round((Number(value) + delta) * 1000) / 1000}${unit}`;
  });
  const shiftQuery = (query, px) => query.replace(/\(([^()]*)\)/g, (group, condition) =>
    /\b(?:min-|max-)?width\b/.test(condition) && !condition.includes('device-')
      ? `(${shiftCondition(condition, px)})`
      : group);
  const shiftedQuery = query => {
    const px = Number(document.documentElement?.dataset.dnPageShift) || 0;
    return px ? shiftQuery(query, px) : query;
  };
  const trackedLists = new Set();
  const createList = query => {
    const listeners = new Set();
    let native = null;
    const notify = () => {
      const event = new Event('change');
      Object.assign(event, { matches: list.matches, media: query });
      if (typeof list.onchange === 'function') list.onchange.call(list, event);
      for (const listener of [...listeners]) listener.call(list, event);
    };
    const onNativeChange = () => notify();
    // A native list only tracks the window, so a drawer change rebuilds it with the new shift and reports any flip.
    const entry = {
      reshift() {
        if (!native) return;
        const before = native.matches;
        native.removeEventListener('change', onNativeChange);
        native = nativeMatchMedia(shiftedQuery(query));
        native.addEventListener('change', onNativeChange);
        if (native.matches !== before) notify();
      }
    };
    const list = {
      media: query,
      onchange: null,
      get matches() {
        return (native ?? nativeMatchMedia(shiftedQuery(query))).matches;
      },
      addListener(listener) {
        list.addEventListener('change', listener);
      },
      removeListener(listener) {
        list.removeEventListener('change', listener);
      },
      addEventListener(type, listener) {
        if (type !== 'change' || typeof listener !== 'function' || listeners.has(listener)) return;
        if (listeners.size === 0) {
          native = nativeMatchMedia(shiftedQuery(query));
          native.addEventListener('change', onNativeChange);
          trackedLists.add(entry);
        }
        listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type !== 'change' || !listeners.delete(listener) || listeners.size > 0) return;
        native.removeEventListener('change', onNativeChange);
        native = null;
        trackedLists.delete(entry);
      }
    };
    return list;
  };
  window.matchMedia = query => {
    const text = String(query);
    return shiftQuery(text, 1) === text ? nativeMatchMedia(text) : createList(text);
  };
  window.addEventListener('dn-page-shift', () => {
    for (const entry of [...trackedLists]) entry.reshift();
  });
}

function attachPageWidthOverride(webContents) {
  const debuggerApi = webContents.debugger;
  if (debuggerApi.isAttached()) return true;
  try {
    debuggerApi.attach(CDP_PROTOCOL_VERSION);
  } catch (error) {
    console.warn('Unable to attach the page width override:', error);
    return false;
  }
  debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${String(installDockedMatchMedia)})();`
  }).catch(error => {
    console.warn('Unable to install the page width override:', error);
  });
  return true;
}

module.exports = {
  attachPageWidthOverride
};
