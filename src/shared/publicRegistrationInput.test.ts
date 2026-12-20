import assert from 'node:assert/strict';
import test from 'node:test';
import { readBoundedPublicText } from './publicRegistrationInput.ts';

test('accepts and trims bounded public text', () => {
  assert.equal(readBoundedPublicText('  Abdu  ', 10), 'Abdu');
  assert.equal(readBoundedPublicText('123456789', 5), '12345');
});

test('treats omitted optional values as empty strings', () => {
  assert.equal(readBoundedPublicText(undefined, 20), '');
  assert.equal(readBoundedPublicText(null, 20), '');
});

test('rejects non-string values rather than coercing untrusted objects', () => {
  assert.equal(readBoundedPublicText({ value: 'x' }, 20), null);
  assert.equal(readBoundedPublicText(['x'], 20), null);
  assert.equal(readBoundedPublicText(42, 20), null);
});

test('rejects invalid length limits', () => {
  assert.equal(readBoundedPublicText('x', -1), null);
  assert.equal(readBoundedPublicText('x', 1.5), null);
});
