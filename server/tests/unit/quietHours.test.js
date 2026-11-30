const test = require('node:test');
const assert = require('node:assert/strict');
const { inQuietHours, isValidTimeZone } = require('../../src/utils/quietHours');

const prefs = (over = {}) => ({ quiet_start: '22:00', quiet_end: '07:00', timezone: 'Asia/Kolkata', ...over });
// 2026-03-10 18:30Z == 00:00 IST (UTC+5:30)
const at = (iso) => new Date(iso);

test('window wrapping past midnight, evaluated in the user\'s time zone', () => {
  assert.equal(inQuietHours(at('2026-03-10T18:30:00Z'), prefs()), true); // 00:00 IST
  assert.equal(inQuietHours(at('2026-03-10T20:00:00Z'), prefs()), true); // 01:30 IST
  assert.equal(inQuietHours(at('2026-03-10T08:00:00Z'), prefs()), false); // 13:30 IST
});

test('boundaries: start inclusive, end exclusive', () => {
  assert.equal(inQuietHours(at('2026-03-10T16:30:00Z'), prefs()), true);  // 22:00 IST
  assert.equal(inQuietHours(at('2026-03-10T16:29:00Z'), prefs()), false); // 21:59 IST
  assert.equal(inQuietHours(at('2026-03-10T01:30:00Z'), prefs()), false); // 07:00 IST
  assert.equal(inQuietHours(at('2026-03-10T01:29:00Z'), prefs()), true);  // 06:59 IST
});

test('same-day window, and disabled/invalid settings', () => {
  const day = prefs({ quiet_start: '09:00', quiet_end: '17:00', timezone: 'UTC' });
  assert.equal(inQuietHours(at('2026-03-10T12:00:00Z'), day), true);
  assert.equal(inQuietHours(at('2026-03-10T18:00:00Z'), day), false);
  assert.equal(inQuietHours(new Date(), prefs({ quiet_start: null })), false);
  assert.equal(inQuietHours(new Date(), prefs({ timezone: 'Not/AZone' })), false);
  assert.equal(inQuietHours(new Date(), prefs({ quiet_start: '10:00', quiet_end: '10:00' })), false);
});

test('time zone validation', () => {
  assert.ok(isValidTimeZone('Asia/Kolkata'));
  assert.ok(!isValidTimeZone('Mars/Olympus'));
  assert.ok(!isValidTimeZone(''));
});
