'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const start = source.indexOf('function getServerApiUrl(');
const end = source.indexOf('// Verification checks that the address serves', start);
assert.ok(start >= 0 && end > start, 'authentication functions must exist');

function createAuthentication({ get, fetch = async () => { throw new Error('unexpected login'); } }) {
  const context = {
    URL,
    AbortController,
    Buffer,
    setTimeout,
    clearTimeout,
    axios: { get },
    electronSession: { defaultSession: { fetch } },
    serverConfig: { setServerUrl() {} },
    selectAppearanceServer() {},
    sendServerState() {}
  };
  return vm.runInNewContext(`${source.slice(start, end)}\n({ authenticateServer, resetServerPassword })`, context);
}

test('sign-in reports an unreachable server without sending credentials', async () => {
  let loginRequests = 0;
  const auth = createAuthentication({
    get: async () => { throw new Error('connection refused'); },
    fetch: async () => { loginRequests++; }
  });

  const result = await auth.authenticateServer('https://example.test', 'user', 'password', false);
  assert.equal(result.success, false);
  assert.match(result.message, /reach the server/i);
  assert.match(result.message, /online.*try again/i);
  assert.doesNotMatch(result.message, /sign-in page/i);
  assert.equal(loginRequests, 0);
});

test('unavailable provider data differs from disabled password sign-in', async () => {
  for (const data of [null, {}, { local: false }]) {
    const auth = createAuthentication({ get: async () => ({ data }) });
    const result = await auth.authenticateServer('https://example.test', 'user', 'password', false);
    assert.equal(result.success, false);
    assert.match(result.message, data?.local === false ? /disabled.*administrator/i : /reach the server/i);
    assert.doesNotMatch(result.message, /sign-in page/i);
  }
});

test('sign-in reports an outage after provider discovery', async () => {
  for (const fetch of [
    async () => { throw new Error('connection refused'); },
    ...[502, 503, 504].map(status => async () => new Response(null, { status }))
  ]) {
    const auth = createAuthentication({ get: async () => ({ data: { local: true } }), fetch });
    const result = await auth.authenticateServer('https://example.test', 'user', 'password', false);
    assert.equal(result.success, false);
    assert.match(result.message, /server.*(unavailable|complete sign-in)/i);
    assert.match(result.message, /online.*try again/i);
    assert.doesNotMatch(result.message, /sign-in page/i);
  }
});

test('successful sign-in still uses the verified server session', async () => {
  let request;
  const auth = createAuthentication({
    get: async () => ({ data: { local: true } }),
    fetch: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({ user: { id: 1 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  });
  const result = await auth.authenticateServer('https://example.test/base', 'user', 'password', false);
  assert.equal(result.success, true);
  assert.equal(request.url, 'https://example.test/base/api/v3/auth/login');
  assert.equal(request.options.credentials, 'include');
  assert.equal(request.options.redirect, 'error');
});

test('disabled sign-in and unavailable recovery do not refer to a server sign-in page', async () => {
  const disabledLogin = createAuthentication({
    get: async () => ({ data: { local: true } }),
    fetch: async () => new Response(null, { status: 403 })
  });
  const login = await disabledLogin.authenticateServer('https://example.test', 'user', 'password', false);
  assert.match(login.message, /disabled.*administrator/i);
  assert.doesNotMatch(login.message, /sign-in page/i);

  for (const status of [403, 404]) {
    const auth = createAuthentication({
      get: async () => ({ data: { local: true } }),
      fetch: async () => new Response(null, { status })
    });
    const recovery = await auth.resetServerPassword('https://example.test', 'user', 'code', 'new password', false);
    assert.equal(recovery.unsupported, true);
    assert.match(recovery.message, /administrator/i);
    assert.doesNotMatch(recovery.message, /sign-in page/i);
  }
});

test('recovery reports an unavailable server without sending recovery details', async () => {
  let recoveryRequests = 0;
  const auth = createAuthentication({
    get: async () => { throw new Error('connection refused'); },
    fetch: async () => { recoveryRequests++; }
  });
  const result = await auth.resetServerPassword('https://example.test', 'user', 'code', 'new password', false);
  assert.equal(result.success, false);
  assert.match(result.message, /reach the server/i);
  assert.doesNotMatch(result.message, /sign-in page/i);
  assert.equal(recoveryRequests, 0);
});
