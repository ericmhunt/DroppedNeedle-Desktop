const oidcFailureMessages = Object.freeze({
  cancelled: 'SSO sign-in was cancelled.',
  failed: 'SSO sign-in failed. Try again.',
  unavailable: 'SSO is unavailable. Try again later.',
  setup_required: 'Finish first-admin setup with the code from the server log.'
});

function getOidcAuthorizeUrl(value) {
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    !/^https?:\/\//i.test(value)
  ) {
    return null;
  }

  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password
    ) {
      return null;
    }

    return url.toString();
  } catch {
    return null;
  }
}

function inspectOidcNavigation(rawUrl, rawServerUrl, callbackStarted) {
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
  const callbackPath = `${basePath}/auth/callback`;
  const loginPath = `${basePath}/login`;
  const destinationPath = destination.pathname.replace(/\/+$/, '') || '/';

  if (destinationPath === callbackPath) {
    return { type: 'callback' };
  }

  if (destinationPath === loginPath) {
    const reason = destination.searchParams.get('reason');
    if (
      !callbackStarted &&
      !(destination.searchParams.has('local') && destination.searchParams.has('reason'))
    ) {
      return { type: 'failure', message: 'SSO sign-in did not complete.' };
    }

    return {
      type: 'failure',
      message: oidcFailureMessages[reason] || 'SSO sign-in did not complete.'
    };
  }

  if (callbackStarted) {
    return { type: 'success' };
  }

  return { type: 'continue' };
}

module.exports = {
  getOidcAuthorizeUrl,
  inspectOidcNavigation
};
