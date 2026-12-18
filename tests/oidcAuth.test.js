const test = require('node:test');
const assert = require('node:assert/strict');

const { getOidcAuthorizeUrl, inspectOidcNavigation } = require('../oidcAuth');

test('OIDC authorization URLs accept only credential-free HTTP(S) addresses', () => {
  assert.equal(getOidcAuthorizeUrl('https://id.example.com/authorize'), 'https://id.example.com/authorize');
  assert.equal(getOidcAuthorizeUrl('http://127.0.0.1:8080/authorize'), 'http://127.0.0.1:8080/authorize');
  assert.equal(getOidcAuthorizeUrl('javascript:alert(1)'), null);
  assert.equal(getOidcAuthorizeUrl('file:///etc/passwd'), null);
  assert.equal(getOidcAuthorizeUrl(' https://id.example.com/authorize'), null);
  assert.equal(getOidcAuthorizeUrl('https://user:pass@id.example.com/authorize'), null);
  assert.equal(getOidcAuthorizeUrl(`https://id.example.com/${'a'.repeat(8192)}`), null);
});

test('OIDC navigation recognizes a deployment-base-path callback', () => {
  assert.deepEqual(
    inspectOidcNavigation(
      'https://music.example.net/dn/auth/callback?code=one-time',
      'https://music.example.net/dn/',
      false
    ),
    { type: 'callback' }
  );
});

test('OIDC failure redirects are handled without showing the hosted login page', () => {
  assert.deepEqual(
    inspectOidcNavigation(
      'https://music.example.net/dn/login',
      'https://music.example.net/dn',
      false
    ),
    { type: 'failure', message: 'SSO sign-in did not complete.' }
  );
  assert.deepEqual(
    inspectOidcNavigation(
      'https://music.example.net/dn/login?local&reason=cancelled',
      'https://music.example.net/dn',
      false
    ),
    { type: 'failure', message: 'SSO sign-in was cancelled.' }
  );
  assert.deepEqual(
    inspectOidcNavigation(
      'https://music.example.net/dn/login?local',
      'https://music.example.net/dn',
      true
    ),
    { type: 'failure', message: 'SSO sign-in did not complete.' }
  );
});

test('OIDC navigation accepts provider redirects and detects successful callback completion', () => {
  assert.deepEqual(
    inspectOidcNavigation(
      'https://identity.example.com/authorize?client_id=desktop',
      'https://music.example.net',
      false
    ),
    { type: 'continue' }
  );
  assert.deepEqual(
    inspectOidcNavigation('https://music.example.net/library', 'https://music.example.net', true),
    { type: 'success' }
  );
  assert.deepEqual(
    inspectOidcNavigation('javascript:alert(1)', 'https://music.example.net', false),
    { type: 'blocked' }
  );
});
