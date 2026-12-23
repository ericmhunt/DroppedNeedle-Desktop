const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  inspectServerResponse,
  describeRequestError,
  getSameOriginRedirectUrl
} = require('../lib/serverVerification');

const URL_UNDER_TEST = 'https://music.example.com/';
const HTML_OK = '<html><head><title>DroppedNeedle</title></head><body><div id="app-root"></div></body></html>';

function response(overrides = {}) {
  return {
    status: 200,
    data: HTML_OK,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    ...overrides
  };
}

test('a DroppedNeedle page is valid and keeps the verified URL and status', () => {
  assert.deepEqual(inspectServerResponse(URL_UNDER_TEST, response()), {
    valid: true,
    url: URL_UNDER_TEST,
    statusCode: 200
  });
});

test('any one of the app-shell markers is enough', () => {
  const markers = [
    '<div id="app-root"></div>',
    "<script src='/_app/immutable/entry.js'></script>",
    '<link rel="manifest" href="/site.webmanifest">'
  ];
  for (const marker of markers) {
    const html = `<title>DroppedNeedle</title>${marker}`;
    assert.equal(inspectServerResponse(URL_UNDER_TEST, response({ data: html })).valid, true, marker);
  }
});

test('content type matching is case-insensitive and accepts XHTML', () => {
  assert.equal(
    inspectServerResponse(URL_UNDER_TEST, response({ headers: { 'content-type': 'Text/HTML; charset=UTF-8' } })).valid,
    true
  );
  assert.equal(
    inspectServerResponse(URL_UNDER_TEST, response({ headers: { 'content-type': 'application/xhtml+xml' } })).valid,
    true
  );
});

test('a non-HTML response is rejected even when the body looks right', () => {
  const result = inspectServerResponse(
    URL_UNDER_TEST,
    response({ headers: { 'content-type': 'application/json' } })
  );
  assert.deepEqual(result, {
    valid: false,
    message: 'DroppedNeedle server not found.',
    statusCode: 200
  });
});

test('a page without DroppedNeedle branding is rejected', () => {
  const html = '<div id="app-root"></div><title>Other Service</title>';
  assert.equal(inspectServerResponse(URL_UNDER_TEST, response({ data: html })).valid, false);
});

test('a page with branding but no app-shell marker is rejected', () => {
  const html = '<title>DroppedNeedle</title><p>Landing page</p>';
  assert.equal(inspectServerResponse(URL_UNDER_TEST, response({ data: html })).valid, false);
});

test('a non-string body is rejected', () => {
  assert.equal(inspectServerResponse(URL_UNDER_TEST, response({ data: { DroppedNeedle: true } })).valid, false);
});

test('a missing content-type header is rejected', () => {
  assert.equal(inspectServerResponse(URL_UNDER_TEST, response({ headers: {} })).valid, false);
});

test('an oversized response maps to the size message', () => {
  assert.deepEqual(describeRequestError({ code: 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED' }), {
    valid: false,
    message: 'The site response is too large.'
  });
  assert.equal(
    describeRequestError(new Error('maxContentLength size of 2097152 exceeded')).message,
    'The site response is too large.'
  );
});

test('timeouts map to the slow-response message', () => {
  for (const code of ['ECONNABORTED', 'ETIMEDOUT']) {
    assert.equal(describeRequestError({ code }).message, 'The site took too long to respond.');
  }
});

test('an HTTP error response reports its status code', () => {
  assert.deepEqual(describeRequestError({ response: { status: 404 } }), {
    valid: false,
    message: 'The site returned HTTP 404.',
    statusCode: 404
  });
});

test('other network failures are reported as unreachable', () => {
  assert.deepEqual(describeRequestError({ code: 'ENOTFOUND' }), {
    valid: false,
    message: 'Unable to reach that address.'
  });
});

test('verification redirects may stay on the original HTTP or HTTPS origin', () => {
  assert.equal(
    getSameOriginRedirectUrl(
      'https://music.example.com/library',
      '/library/',
      'https://music.example.com'
    ),
    'https://music.example.com/library/'
  );
  assert.equal(
    getSameOriginRedirectUrl(
      'http://music.example.com/',
      'https://music.example.com/',
      'http://music.example.com'
    ),
    null
  );
});

test('verification rejects cross-origin, credentialed, unsupported, and malformed redirects', () => {
  const currentUrl = 'https://music.example.com/';
  const expectedOrigin = 'https://music.example.com';

  for (const location of [
    'https://other.example.com/',
    'https://user:password@music.example.com/',
    'javascript:alert(1)',
    'http://[',
    '',
    undefined
  ]) {
    assert.equal(
      getSameOriginRedirectUrl(currentUrl, location, expectedOrigin),
      null,
      String(location)
    );
  }
});
