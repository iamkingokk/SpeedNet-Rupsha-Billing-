import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAppsScriptRedirectUrl,
  validateAppsScriptUrl,
} from './sheetsStorage';

test('validateAppsScriptUrl accepts valid Google Apps Script Web App /exec URLs only', () => {
  const valid = validateAppsScriptUrl(
    'https://script.google.com/macros/s/AKfycbx1234567890abcdef/exec'
  );
  assert.ok(valid !== null);
  assert.equal(valid.hostname, 'script.google.com');

  const workspaceValid = validateAppsScriptUrl(
    'https://script.google.com/a/macros/speednet.net/s/AKfycbx123/exec'
  );
  assert.ok(workspaceValid !== null);

  assert.equal(
    validateAppsScriptUrl('http://script.google.com/macros/s/AKfycbx123/exec'),
    null
  );
  assert.equal(validateAppsScriptUrl('https://127.0.0.1/macros/s/abc/exec'), null);
  assert.equal(validateAppsScriptUrl('https://169.254.169.254/latest/meta-data'), null);
  assert.equal(validateAppsScriptUrl('https://example.com/macros/s/abc/exec'), null);
  assert.equal(validateAppsScriptUrl('https://script.google.com/home'), null);
  assert.equal(
    validateAppsScriptUrl('https://script.google.com/macros/s/AKfycbx123/dev'),
    null
  );
  assert.equal(validateAppsScriptUrl(''), null);
});

test('validateAppsScriptRedirectUrl allows script.googleusercontent.com and blocks external hosts', () => {
  const base = new URL('https://script.google.com/macros/s/AKfycbx123/exec');
  const validEcho = validateAppsScriptRedirectUrl(
    'https://script.googleusercontent.com/macros/echo?user_content_key=abc',
    base
  );
  assert.ok(validEcho !== null);
  assert.equal(validEcho.hostname, 'script.googleusercontent.com');

  assert.equal(
    validateAppsScriptRedirectUrl('https://accounts.google.com/ServiceLogin', base),
    null
  );
  assert.equal(
    validateAppsScriptRedirectUrl('http://script.googleusercontent.com/macros/echo', base),
    null
  );
  assert.equal(
    validateAppsScriptRedirectUrl('https://169.254.169.254/latest/meta-data', base),
    null
  );
});
