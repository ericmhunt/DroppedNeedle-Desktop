'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const fs = require('node:fs');
const path = require('node:path');
const { getServerLoginUrl, inspectServerLoginNavigation } = require('../lib/serverLogin');

test('server login URLs preserve deployment base paths and reject unsafe addresses', () => {
  assert.equal(
    getServerLoginUrl('https://music.example.net/dn'),
    'https://music.example.net/dn/login'
  );
  assert.equal(
    getServerLoginUrl('http://127.0.0.1:8080/'),
    'http://127.0.0.1:8080/login'
  );
  assert.equal(getServerLoginUrl('javascript:alert(1)'), null);
  assert.equal(getServerLoginUrl('https://user:pass@music.example.net/'), null);
});

test('server login navigation allows provider redirects and waits for server app navigation', () => {
  assert.deepEqual(
    inspectServerLoginNavigation('https://identity.example.com/authorize', 'https://music.example.net/dn'),
    { type: 'continue' }
  );
  assert.deepEqual(
    inspectServerLoginNavigation('https://music.example.net/dn/login', 'https://music.example.net/dn'),
    { type: 'login' }
  );
  assert.deepEqual(
    inspectServerLoginNavigation('https://music.example.net/dn/auth/callback', 'https://music.example.net/dn'),
    { type: 'callback' }
  );
  assert.deepEqual(
    inspectServerLoginNavigation('https://music.example.net/dn/library', 'https://music.example.net/dn'),
    { type: 'success' }
  );
  assert.deepEqual(
    inspectServerLoginNavigation('javascript:alert(1)', 'https://music.example.net/dn'),
    { type: 'blocked' }
  );
});

test('server login is embedded in the app view instead of a popup window', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const serverPages = fs.readFileSync(path.join(__dirname, '..', 'main', 'serverPages.js'), 'utf8');
  assert.match(serverPages, /function loadServerLoginView\(rawUrl\)/);
  assert.match(serverPages, /createRemoteView\(rawUrl, \{ serverLogin: true \}\)/);
  for (const source of [main, serverPages]) {
    assert.doesNotMatch(source, /openServerLoginWindow|new BrowserWindow\(\{[\s\S]*DroppedNeedle server login/);
  }
});
