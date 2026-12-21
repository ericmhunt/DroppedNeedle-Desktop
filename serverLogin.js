'use strict';

function getServerLoginUrl(rawUrl) {
  try {
    const server = new URL(rawUrl);
    if (!['http:', 'https:'].includes(server.protocol) || server.username || server.password) {
      return null;
    }

    const basePath = server.pathname.replace(/\/+$/, '');
    server.pathname = `${basePath}/login`;
    server.search = '';
    server.hash = '';
    return server.toString();
  } catch {
    return null;
  }
}

function inspectServerLoginNavigation(rawUrl, rawServerUrl) {
  let destination;
  let server;

  try {
    destination = new URL(rawUrl);
    server = new URL(rawServerUrl);
  } catch {
    return { type: 'blocked' };
  }

  if (!['http:', 'https:'].includes(destination.protocol)) {
    return { type: 'blocked' };
  }

  if (destination.origin !== server.origin) {
    return { type: 'continue' };
  }

  const basePath = server.pathname.replace(/\/+$/, '');
  const loginPath = `${basePath}/login`;
  const callbackPath = `${basePath}/auth/callback`;
  const destinationPath = destination.pathname.replace(/\/+$/, '') || '/';

  if (destinationPath === loginPath) {
    return { type: 'login' };
  }

  if (destinationPath === callbackPath) {
    return { type: 'callback' };
  }

  return { type: 'success' };
}

module.exports = {
  getServerLoginUrl,
  inspectServerLoginNavigation
};
