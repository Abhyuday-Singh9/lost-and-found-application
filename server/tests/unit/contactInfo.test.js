const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeBody, maskContactInfo } = require('../../src/utils/contactInfo');

const mask = (t) => maskContactInfo(t);

test('phone numbers are detected in common forms, dates and short numbers are not', () => {
  for (const t of ['call me on 9876543210', 'my number is +91 98765 43210', '98765-43210', '(022) 2345 6789', '9 8 7 6 5 4 3 2 1 0']) {
    const r = mask(t);
    assert.ok(r.found.includes('phone'), t);
    assert.ok(r.text.includes('[phone hidden]'), t);
    assert.ok(!/\d{5}/.test(r.text.replace(/\D+/g, (m) => m)), `digits survived in "${r.text}"`);
  }
  for (const t of ['lost it on 12-03-2025', 'last 4 digits are 4721', 'it costs 25000 rupees', 'seat 14, row 22']) {
    assert.deepEqual(mask(t).found, [], t);
    assert.equal(mask(t).text, t);
  }
});

test('emails are detected, including (at)/(dot) forms', () => {
  for (const t of ['write to john.doe@gmail.com', 'john (at) gmail (dot) com', 'john[at]mail.co.in', 'john @ gmail . com']) {
    assert.ok(mask(t).found.includes('email'), t);
  }
  assert.equal(mask('mail me at a@b.com please').text, 'mail me at [email hidden] please');
});

test('literal "dot" obfuscation is detected and masked', () => {
  const result = mask('a [at] b dot com');
  assert.ok(result.found.includes('email'));
  assert.equal(result.text, '[email hidden]');
});

test('links and bare domains are detected', () => {
  for (const t of ['see https://wa.me/919876543210', 'www.example.org/x', 'add me on instagram.com/someone', 't.me/someone']) {
    assert.ok(mask(t).found.includes('url'), t);
  }
  assert.deepEqual(mask('it is e.g. a Samsung, i.e. a phone').found, []);
});

test('warn-only mode reports but does not change the text', () => {
  const r = maskContactInfo('ring 9876543210', { mask: false });
  assert.deepEqual(r.found, ['phone']);
  assert.equal(r.text, 'ring 9876543210');
});

test('sanitizeBody strips tags, control and zero-width characters, tidies whitespace', () => {
  assert.equal(sanitizeBody('  <b>hi</b> <script>alert(1)</script>there  '), 'hi alert(1)there');
  assert.equal(sanitizeBody('a\u0000b\u200Bc'), 'abc');
  assert.equal(sanitizeBody('a\r\n\r\n\r\n\r\nb'), 'a\n\nb');
  assert.equal(sanitizeBody('1 < 2 and 3 > 2'), '1 < 2 and 3 > 2');
  assert.equal(sanitizeBody(null), '');
});

test('zero-width characters cannot be used to smuggle a number past the filter', () => {
  const sneaky = '98\u200B76\u200B54\u200B32\u200B10';
  assert.ok(mask(sanitizeBody(sneaky)).found.includes('phone'));
});
