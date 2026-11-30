import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeContactInfo } from '../src/contactCheck.js';

test('detects phone, email, obfuscated email, and URL contact details', () => {
  for (const text of [
    '+91 98765 43210',
    'person@example.com',
    'person [at] example dot com',
    'a [at] b dot com',
    'https://example.com/contact',
    'www.example.in',
  ]) {
    assert.equal(looksLikeContactInfo(text), true, text);
  }
});

test('does not flag ordinary dates, prices, or short item descriptions', () => {
  for (const text of ['2026-10-31', '₹500', '3 keys', 'blue bag']) {
    assert.equal(looksLikeContactInfo(text), false, text);
  }
});
