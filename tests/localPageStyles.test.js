'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

test('launcher auth components have local styles and retain interactive states', () => {
  const html = read('assets/launch.html');
  const css = read('assets/launch.css');

  for (const className of [
    'dn-auth__brand',
    'dn-auth__wordmark',
    'dn-auth__kicker',
    'dn-auth-card__body',
    'dn-auth-card__error',
    'dn-auth-card__title',
    'dn-card-paper',
    'dn-card-torn',
  ]) {
    assert.match(html, new RegExp(`class="[^"]*\\b${className}\\b`));
    assert.match(css, new RegExp(`\\.${className}\\s*\\{[^}]*:[^}]+\\}`, 's'));
  }
  assert.match(css, /\.status-message\.is-visible\s*\{[^}]*display:\s*flex/s);
  assert.match(css, /\.password-field:focus-within\s*\{[^}]*outline:/s);
  assert.match(css, /:where\(\.btn\.dn-btn-action\)\s*\{[^}]*background:\s*var\(--dn-action\)/s);
  assert.match(css, /\.dn-card-paper\s+\.btn\.dn-btn-action\s*\{[^}]*border:\s*1px solid var\(--dn-paper-content\)/s);
  assert.match(html, /id="server-login-page" class="back-to-login server-login-action btn dn-btn-ghost"/);
  assert.match(html, /id="server-login-page"[\s\S]*<span>USE SERVER LOGIN PAGE<\/span>[\s\S]*<svg[\s\S]*<path d="m10 5 7 7-7 7"><\/path>/);
  assert.equal((html.match(/id="http-warning"/g) || []).length, 1);
  assert.match(html, /id="http-warning"[\s\S]*id="login-form"/);
  assert.match(css, /\.back-to-login\s*\{[^}]*justify-content:\s*center/s);
  assert.match(css, /\.server-login-action\s*\{[^}]*margin:\s*0\.5rem 0 0/s);
});

test('server error components have local styles and preserve hold feedback', () => {
  const html = read('assets/server-error.html');
  const css = read('assets/server-error.css');

  for (const className of ['dn-lph__eyebrow', 'dn-lph__title', 'dn-lph__sub', 'dn-lph__lede']) {
    assert.match(html, new RegExp(`class="[^"]*\\b${className}\\b`));
    assert.match(css, new RegExp(`\\.${className}\\s*\\{[^}]*:[^}]+\\}`, 's'));
  }
  assert.match(html, /Hold to reset server URL/);
  assert.match(css, /\.reset-server-button\s*\{[^}]*border:\s*1px solid var\(--color-error\);[^}]*color:\s*var\(--color-error\);[^}]*background:\s*transparent/s);
  assert.match(css, /\.reset-server-button:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--color-error\)/s);
  assert.match(css, /\.reset-server-button\.is-holding::before\s*\{[^}]*transform:\s*scaleX\(1\)/s);
  assert.match(css, /body\.is-recovering[\s\S]*?\.error-screen\s*\{[^}]*opacity:\s*0/s);
});
