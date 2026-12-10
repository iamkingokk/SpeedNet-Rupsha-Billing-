import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldBlockSecurityKeyEvent } from './securityGuard';

test('shouldBlockSecurityKeyEvent safely ignores autofill and synthetic events with undefined key', () => {
  assert.equal(shouldBlockSecurityKeyEvent({}), false);
  assert.equal(shouldBlockSecurityKeyEvent({ key: undefined, ctrlKey: true }), false);
  assert.equal(shouldBlockSecurityKeyEvent(null), false);
});

test('shouldBlockSecurityKeyEvent blocks DevTools and View Source shortcuts while allowing normal keys', () => {
  assert.equal(shouldBlockSecurityKeyEvent({ key: 'F12' }), true);
  assert.equal(shouldBlockSecurityKeyEvent({ key: 'i', ctrlKey: true, shiftKey: true }), true);
  assert.equal(shouldBlockSecurityKeyEvent({ key: 'u', ctrlKey: true }), true);
  assert.equal(shouldBlockSecurityKeyEvent({ key: 'i', metaKey: true, altKey: true }), true);
  assert.equal(shouldBlockSecurityKeyEvent({ key: 'c', ctrlKey: true }), false);
  assert.equal(shouldBlockSecurityKeyEvent({ key: 'Enter' }), false);
});
