'use strict';

// Hands external links from the renderer to the operating system. Remote content
// never receives direct access to Electron's shell API.

// Only these schemes may be handed to the operating system.
const externalProtocols = new Set([
  'http:',
  'https:',
  'mailto:',
  'tel:',
  'discord:'
]);

function createExternalLinks({ shell }) {
  function openExternalUrl(rawUrl) {
    try {
      const parsedUrl = new URL(rawUrl);

      if (!externalProtocols.has(parsedUrl.protocol)) {
        console.warn('Blocked unsupported external link:', rawUrl);
        return;
      }

      shell.openExternal(parsedUrl.toString()).catch(error => {
        console.error('Unable to open external link:', error);
      });
    } catch {
      console.warn('Blocked malformed external link:', rawUrl);
    }
  }

  return { openExternalUrl };
}

module.exports = { createExternalLinks };
