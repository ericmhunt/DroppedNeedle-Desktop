'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

test('launcher includes local theme variables and component tags', () => {
  const html = read('assets/launch.html');
  const css = read('assets/launch.css');

  assert.match(html, /<html[^>]+data-theme="dark"/);
  assert.match(html, /class="logo-title dn-lph dn-lph--compact"/);
  assert.match(html, /class="main-title dn-lph__title"/);
  assert.match(html, /class="form-container card dn-card-paper dn-card-torn"/);
  assert.match(html, /class="[^"]*\bbtn\b[^"]*\bdn-btn-action\b[^"]*"/);

  for (const variable of [
    '--font-sans',
    '--font-mono',
    '--font-display',
    '--dn-action',
    '--dn-paper',
    '--dn-paper-content',
  ]) {
    assert.match(css, new RegExp(`${variable}:`));
  }
});

test('502 page includes local theme variables and component tags', () => {
  const html = read('assets/server-error.html');
  const css = read('assets/server-error.css');

  assert.match(html, /<html[^>]+data-theme="dark"/);
  assert.match(html, /class="error-content dn-lph dn-lph--compact"/);
  assert.match(html, /class="error-code dn-lph__title"/);
  assert.match(html, /class="reset-server-button btn dn-btn-action"/);

  for (const variable of [
    '--font-sans',
    '--font-display',
    '--dn-action',
    '--dn-title',
    '--dn-muted',
  ]) {
    assert.match(css, new RegExp(`${variable}:|var\\(${variable}`));
  }
});
