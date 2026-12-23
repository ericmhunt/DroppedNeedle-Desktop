const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServerUrlVerifications } = require('../lib/serverUrlVerifications');

test('a verification result is bound to its requesting sender and URL', () => {
  const verifications = createServerUrlVerifications();
  const launcher = {};
  const settings = {};
  const attempt = verifications.begin(launcher);

  assert.equal(verifications.record(launcher, attempt, 'https://music.example.com'), true);
  assert.equal(verifications.get(launcher).url, 'https://music.example.com');
  assert.equal(verifications.get(settings), null);
});

test('a newer verification attempt invalidates an older in-flight result', () => {
  const verifications = createServerUrlVerifications();
  const settings = {};
  const olderAttempt = verifications.begin(settings);
  const newerAttempt = verifications.begin(settings);

  assert.equal(verifications.record(settings, olderAttempt, 'https://old.example.com'), false);
  assert.equal(verifications.record(settings, newerAttempt, 'https://new.example.com'), true);
  assert.equal(verifications.get(settings).url, 'https://new.example.com');
});

test('a successful save or sign-in can consume its matching verification once', () => {
  const verifications = createServerUrlVerifications();
  const launcher = {};
  assert.equal(verifications.consume(launcher, null), false);

  const attempt = verifications.begin(launcher);
  verifications.record(launcher, attempt, 'https://music.example.com');

  const verification = verifications.get(launcher);
  assert.equal(verifications.consume(launcher, verification), true);
  assert.equal(verifications.get(launcher), null);
  assert.equal(verifications.consume(launcher, verification), false);
});
