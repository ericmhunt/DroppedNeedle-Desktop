'use strict';

// Server sign-in, password recovery, and URL verification. HTTP requests use the
// injected axios client and Electron session, so the rules can be tested without
// Electron or the network. onSignedIn runs after a successful sign-in; main.js uses
// it to save the server and refresh the shell.
const {
  inspectServerResponse,
  describeRequestError,
  getSameOriginRedirectUrl
} = require('./serverVerification');

// Stored URLs are treated as untrusted input even though the setup UI verifies
// them before saving.
function isSupportedServerUrl(rawUrl) {
  try {
    const parsedUrl = new URL(rawUrl);
    return ['http:', 'https:'].includes(parsedUrl.protocol);
  } catch {
    return false;
  }
}

function getServerApiUrl(rawUrl, endpointPath) {
  try {
    const parsedUrl = new URL(rawUrl);
    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      return null;
    }

    const basePath = parsedUrl.pathname.replace(/\/+$/, '');
    parsedUrl.pathname = `${basePath}/${endpointPath}`;
    parsedUrl.search = '';
    parsedUrl.hash = '';
    return parsedUrl;
  } catch {
    return null;
  }
}

function createServerAuth({ axios, session, onSignedIn }) {
  async function getServerAuthProviders(rawUrl) {
    const providersUrl = getServerApiUrl(rawUrl, 'api/v3/auth/providers');
    if (!providersUrl) {
      return {
        available: false,
        local: false,
        otherMethods: false,
        passwordRecovery: false,
        minPasswordLength: null
      };
    }

    try {
      const response = await axios.get(providersUrl.toString(), {
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: 64 * 1024,
        maxBodyLength: 64 * 1024,
        responseType: 'json',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'DroppedNeedle Desktop'
        }
      });
      const data = response.data;
      if (!data || typeof data.local !== 'boolean') {
        return {
          available: false,
          local: false,
          otherMethods: false,
          passwordRecovery: false,
          minPasswordLength: null
        };
      }

      const minPasswordLength = Number.isSafeInteger(data.min_password_length) &&
        data.min_password_length >= 1 &&
        data.min_password_length <= 4096
        ? data.min_password_length
        : null;

      return {
        available: true,
        local: data.local,
        otherMethods: Boolean(data.plex || data.jellyfin),
        passwordRecovery: data.password_recovery !== false,
        minPasswordLength
      };
    } catch {
      return {
        available: false,
        local: false,
        otherMethods: false,
        passwordRecovery: false,
        minPasswordLength: null
      };
    }
  }

  async function readLimitedResponseText(response, maximumBytes) {
    if (!response.body) return '';

    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
      await response.body.cancel();
      throw new Error('Authentication response is too large.');
    }

    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        totalBytes += value.byteLength;
        if (totalBytes > maximumBytes) {
          await reader.cancel();
          throw new Error('Authentication response is too large.');
        }

        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, totalBytes).toString('utf8');
  }

  async function authenticateServer(rawUrl, username, password, allowInsecureHttp) {
    const loginUrl = getServerApiUrl(rawUrl, 'api/v3/auth/login');
    if (!loginUrl) return { success: false, message: 'Verify the server URL before signing in.' };

    if (
      typeof username !== 'string' ||
      !username.trim() ||
      username.length > 1024 ||
      typeof password !== 'string' ||
      !password ||
      password.length > 4096
    ) {
      return { success: false, message: 'Enter a valid username and password.' };
    }

    if (loginUrl.protocol === 'http:' && allowInsecureHttp !== true) {
      return {
        success: false,
        message: 'Confirm that you understand this HTTP connection is not encrypted.'
      };
    }

    const providers = await getServerAuthProviders(rawUrl);
    if (!providers.available) {
      return {
        success: false,
        message: 'Unable to reach the server or confirm sign-in options. Check that it is online and try again.'
      };
    }
    if (!providers.local) {
      return {
        success: false,
        message: 'Password sign-in is disabled for this server. Contact your server administrator.'
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await session.defaultSession.fetch(loginUrl.toString(), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ username: username.trim(), password }),
        credentials: 'include',
        redirect: 'error',
        signal: controller.signal
      });

      if (response.status === 401) {
        await response.body?.cancel();
        return { success: false, message: 'Invalid username or password.' };
      }
      if (response.status === 403) {
        await response.body?.cancel();
        return {
          success: false,
          message: 'Password sign-in is disabled for this server. Contact your server administrator.'
        };
      }
      if (response.status === 429) {
        await response.body?.cancel();
        return { success: false, message: 'Too many sign-in attempts. Wait and try again.' };
      }
      if ([502, 503, 504].includes(response.status)) {
        await response.body?.cancel();
        return { success: false, message: 'The server is unavailable. Check that it is online and try again.' };
      }
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
        await response.body?.cancel();
        return { success: false, message: 'The server could not complete sign-in.' };
      }

      const payload = JSON.parse(await readLimitedResponseText(response, 64 * 1024));
      if (!payload?.user || typeof payload.user !== 'object') {
        return { success: false, message: 'The server returned an invalid sign-in response.' };
      }

      onSignedIn(rawUrl);
      return { success: true };
    } catch {
      return {
        success: false,
        message: controller.signal.aborted
          ? 'The server took too long to respond.'
          : 'Unable to reach the server or complete sign-in. Check that it is online and try again.'
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function resetServerPassword(rawUrl, username, recoveryCode, newPassword, allowInsecureHttp) {
    const resetUrl = getServerApiUrl(rawUrl, 'api/v3/auth/password-recovery/reset');
    if (!resetUrl) return { success: false, message: 'Verify the server URL before resetting a password.' };

    if (
      typeof username !== 'string' ||
      !username.trim() ||
      username.length > 1024 ||
      typeof recoveryCode !== 'string' ||
      !recoveryCode.trim() ||
      recoveryCode.length > 4096 ||
      typeof newPassword !== 'string' ||
      !newPassword ||
      newPassword.length > 4096
    ) {
      return { success: false, message: 'Enter a valid username, recovery code, and new password.' };
    }

    if (resetUrl.protocol === 'http:' && allowInsecureHttp !== true) {
      return {
        success: false,
        message: 'Confirm that you understand this HTTP connection is not encrypted.'
      };
    }

    const providers = await getServerAuthProviders(rawUrl);
    if (!providers.available) {
      return {
        success: false,
        message: 'Unable to reach the server or confirm recovery options. Check that it is online and try again.'
      };
    }
    if (!providers.local) {
      return {
        success: false,
        message: 'Local password recovery is unavailable. Contact your server administrator.'
      };
    }
    if (providers.passwordRecovery === false) {
      return {
        success: false,
        unsupported: true,
        message: 'This server does not support password recovery. Contact your server administrator.'
      };
    }
    if (providers.minPasswordLength && newPassword.length < providers.minPasswordLength) {
      return {
        success: false,
        message: `Choose a password with at least ${providers.minPasswordLength} characters.`
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await session.defaultSession.fetch(resetUrl.toString(), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          username: username.trim(),
          recovery_code: recoveryCode.trim(),
          new_password: newPassword
        }),
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal
      });

      if (response.status === 204) {
        if (response.body) await response.body.cancel().catch(() => {});
        return { success: true };
      }

      if (response.body) await response.body.cancel().catch(() => {});

      if (response.status === 404 || response.status === 405 || response.status === 501) {
        return {
          success: false,
          unsupported: true,
          message: 'This server does not support password recovery. Contact your server administrator.'
        };
      }
      if (response.status === 400 || response.status === 401 || response.status === 422) {
        return {
          success: false,
          message: 'The recovery code may be invalid or expired, or the new password does not meet the server requirements.'
        };
      }
      if (response.status === 403) {
        return {
          success: false,
          unsupported: true,
          message: 'Password recovery is disabled for this server. Contact your server administrator.'
        };
      }
      if (response.status === 429) {
        return { success: false, message: 'Too many recovery attempts. Wait and try again.' };
      }

      return { success: false, message: 'The server could not reset the password.' };
    } catch {
      return {
        success: false,
        message: controller.signal.aborted
          ? 'The server took too long to respond.'
          : 'Unable to reset the password on that server.'
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  // Verification checks that the address serves the DroppedNeedle application,
  // not merely that the host responds successfully.
  async function verifyDroppedNeedleUrl(rawUrl) {
    let parsedUrl;

    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return {
        valid: false,
        message: 'Please enter a valid URL.'
      };
    }

    if (parsedUrl.username || parsedUrl.password) {
      return {
        valid: false,
        message: 'Do not include credentials in the server URL.'
      };
    }

    if (!isSupportedServerUrl(parsedUrl.toString())) {
      return {
        valid: false,
        message: 'The URL must use HTTP or HTTPS.'
      };
    }

    const requestedUrl = parsedUrl.toString();
    const expectedOrigin = parsedUrl.origin;

    try {
      for (let redirects = 0; redirects <= 5; redirects++) {
        const response = await axios.get(parsedUrl.toString(), {
          timeout: 10000,
          maxRedirects: 0,
          maxContentLength: 2 * 1024 * 1024,
          maxBodyLength: 2 * 1024 * 1024,
          responseType: 'text',
          validateStatus: status => status >= 200 && status < 400,
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            'User-Agent': 'DroppedNeedle Desktop'
          }
        });

        if (response.status < 300) {
          return inspectServerResponse(requestedUrl, response);
        }

        const location = response.headers.location;
        const redirectedUrl = getSameOriginRedirectUrl(
          parsedUrl.toString(),
          location,
          expectedOrigin
        );
        if (!redirectedUrl) {
          return {
            valid: false,
            message: 'The server redirected to an unsupported address.',
            statusCode: response.status
          };
        }
        if (redirects === 5) {
          return {
            valid: false,
            message: 'The server redirected too many times.',
            statusCode: response.status
          };
        }

        parsedUrl = new URL(redirectedUrl);
      }

      return { valid: false, message: 'The server redirected too many times.' };
    } catch (error) {
      return describeRequestError(error);
    }
  }

  return {
    getServerAuthProviders,
    authenticateServer,
    resetServerPassword,
    verifyDroppedNeedleUrl
  };
}

module.exports = { createServerAuth, isSupportedServerUrl };
