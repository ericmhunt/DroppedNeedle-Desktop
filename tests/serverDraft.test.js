const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadServerConfig(t) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-server-draft-test-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  const moduleObject = { exports: {} };
  const context = {
    app: { getPath: () => scratch },
    fs,
    path,
    require: name => {
      if (name === 'electron') return { app: context.app };
      if (name === 'fs') return fs;
      if (name === 'path') return path;
      throw new Error(`Unexpected require: ${name}`);
    },
    module: moduleObject,
    exports: moduleObject.exports
  };

  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'serverConfig.js'), 'utf8');
  vm.runInNewContext(source, context);
  return moduleObject.exports;
}

test('successful verification draft survives until sign-in or server removal', t => {
  const config = loadServerConfig(t);
  const draftUrl = 'https://music.example.com/';

  config.setDraftServerUrl(draftUrl);
  assert.equal(config.getDraftServerUrl(), draftUrl);
  assert.equal(config.getServerUrl(), null);

  config.setServerUrl(draftUrl);
  assert.equal(config.getServerUrl(), draftUrl);
  assert.equal(config.getDraftServerUrl(), null);
});

test('removing the configured server also clears its draft', t => {
  const config = loadServerConfig(t);
  config.setDraftServerUrl('https://draft.example.com/');
  config.setServerUrl('https://configured.example.com/');

  config.clearServerUrl();
  assert.equal(config.getServerUrl(), null);
  assert.equal(config.getDraftServerUrl(), null);
});
