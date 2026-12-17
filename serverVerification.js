// Pure response checks for the server-verification flow in main.js. They take plain
// response and error data so the rules can be tested without Electron or the network.

function inspectServerResponse(url, response) {
  const html = typeof response.data === 'string' ? response.data : '';
  const contentType = String(response.headers['content-type'] || '').toLowerCase();
  const hasHtmlContentType =
    contentType.includes('text/html') ||
    contentType.includes('application/xhtml+xml');
  const hasDroppedNeedleBranding = /DroppedNeedle/i.test(html);
  const hasExpectedAppShell =
    /id=["']app-root["']/i.test(html) ||
    /_app\/immutable/i.test(html) ||
    /site\.webmanifest/i.test(html);

  if (!hasHtmlContentType || !hasDroppedNeedleBranding || !hasExpectedAppShell) {
    return {
      valid: false,
      message: 'DroppedNeedle server not found.',
      statusCode: response.status
    };
  }

  return {
    valid: true,
    url,
    statusCode: response.status
  };
}

function describeRequestError(error) {
  if (
    error.code === 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED' ||
    /maxContentLength|maxBodyLength/i.test(error.message || '')
  ) {
    return {
      valid: false,
      message: 'The site response is too large.'
    };
  }

  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return {
      valid: false,
      message: 'The site took too long to respond.'
    };
  }

  if (error.response) {
    return {
      valid: false,
      message: `The site returned HTTP ${error.response.status}.`,
      statusCode: error.response.status
    };
  }

  return {
    valid: false,
    message: 'Unable to reach that address.'
  };
}

function getSameOriginRedirectUrl(currentUrl, location, expectedOrigin) {
  if (typeof location !== 'string' || !location.trim()) return null;

  try {
    const redirectedUrl = new URL(location, currentUrl);
    if (
      !['http:', 'https:'].includes(redirectedUrl.protocol) ||
      redirectedUrl.username ||
      redirectedUrl.password ||
      redirectedUrl.origin !== expectedOrigin
    ) {
      return null;
    }

    return redirectedUrl.toString();
  } catch {
    return null;
  }
}

module.exports = {
  inspectServerResponse,
  describeRequestError,
  getSameOriginRedirectUrl
};
