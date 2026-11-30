const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/config/constants');
const { codeWindow, mergeDetails, validateDetails, decideVerification, handoverStatus } = require('../../src/services/handoverCore');
const { hashCode } = require('../../src/utils/handoverCode');

const KEY = '0123456789abcdef'.repeat(4);
const CLAIM = '3f2b8c1e-9d4a-4c7b-8a55-0e1d2c3b4a59';
const CODE = '482915';
const HOUR = 3600 * 1000;
const hashFn = (c) => hashCode(CLAIM, c, KEY);
const now = new Date('2026-11-01T10:00:00Z');
const live = (over = {}) => ({ attempts: 0, completed_at: null, code_expires_at: new Date(now.getTime() + 20 * HOUR), code_hash: hashFn(CODE), ...over });
const decide = (handover, code, at = now) => decideVerification({ handover, code, now: at, hashFn });

// ---------------------------------------------------------------- verification decisions
test('the right code completes the handover', () => {
  assert.deepEqual(decide(live(), CODE), { kind: 'ok' });
});

test('a wrong code counts an attempt and reports how many are left', () => {
  assert.deepEqual(decide(live(), '000000'), { kind: 'wrong', attempts: 1, attempts_left: 4, locked: false });
  assert.deepEqual(decide(live({ attempts: 3 }), '000000'), { kind: 'wrong', attempts: 4, attempts_left: 1, locked: false });
});

test('the 5th wrong code locks; the 6th attempt is refused even with the CORRECT code', () => {
  const fifth = decide(live({ attempts: C.HANDOVER_MAX_ATTEMPTS - 1 }), '000000');
  assert.deepEqual(fifth, { kind: 'wrong', attempts: C.HANDOVER_MAX_ATTEMPTS, attempts_left: 0, locked: true });
  const sixthCorrect = decide(live({ attempts: C.HANDOVER_MAX_ATTEMPTS }), CODE);
  assert.equal(sixthCorrect.kind, 'locked');
  assert.equal(decide(live({ attempts: C.HANDOVER_MAX_ATTEMPTS }), '000000').kind, 'locked', 'a wrong 6th is locked too');
});

test('walking through attempts 1..6 end to end', () => {
  let attempts = 0;
  const kinds = [];
  for (let i = 0; i < 6; i++) {
    const d = decide(live({ attempts }), '000000');
    kinds.push(d.kind);
    if (d.kind === 'wrong') attempts = d.attempts;
  }
  assert.deepEqual(kinds, ['wrong', 'wrong', 'wrong', 'wrong', 'wrong', 'locked']);
});

test('an expired code is refused before it is compared (no guessing oracle), and does not use an attempt', () => {
  const late = new Date(now.getTime() + 25 * HOUR);
  assert.equal(decide(live(), CODE, late).kind, 'expired');
  assert.equal(decide(live(), '000000', late).kind, 'expired');
  assert.equal(decide(live({ code_expires_at: now }), CODE, now).kind, 'ok', 'valid up to and including the expiry instant');
});

test('locked wins over expired; completed wins over everything', () => {
  const late = new Date(now.getTime() + 25 * HOUR);
  assert.equal(decide(live({ attempts: 5 }), CODE, late).kind, 'locked');
  assert.equal(decide(live({ completed_at: now, attempts: 5 }), CODE, late).kind, 'done');
});

// ---------------------------------------------------------------- status
test('handoverStatus', () => {
  const at = (over, claimStatus = 'handover_pending', t = now) => handoverStatus({ handover: live(over), claimStatus, now: t });
  assert.equal(at({}), 'scheduled');
  assert.equal(at({ attempts: 5 }), 'locked');
  assert.equal(at({}, 'handover_pending', new Date(now.getTime() + 30 * HOUR)), 'expired');
  assert.equal(at({ completed_at: now }, 'completed'), 'completed');
  assert.equal(at({}, 'cancelled'), 'inactive');
  assert.equal(at({}, 'expired'), 'inactive');
});

// ---------------------------------------------------------------- details
const ok = { method: 'police_station', meet_at: new Date(now.getTime() + 2 * HOUR), meet_location_text: 'Imphal Police Station', meet_lat: null, meet_lng: null };
const { expiresAt } = codeWindow(now);

test('codeWindow: 24 h by default', () => {
  assert.equal(expiresAt.getTime() - now.getTime(), C.HANDOVER_CODE_HOURS * HOUR);
});

test('validateDetails accepts a sensible meeting and trims the place', () => {
  const d = validateDetails({ ...ok, meet_location_text: '  Imphal Police Station ' }, { now, expiresAt });
  assert.equal(d.meet_location_text, 'Imphal Police Station');
  assert.equal(d.meet_lat, null);
});

test('validateDetails: time must fall inside the code window (small tolerance in the past)', () => {
  const bad = (meet_at) => assert.throws(() => validateDetails({ ...ok, meet_at }, { now, expiresAt }), (e) => e.code === 'MEET_AT_OUT_OF_RANGE' && e.status === 400);
  bad(new Date(now.getTime() - 10 * 60 * 1000));
  bad(new Date(expiresAt.getTime() + 1000));
  assert.doesNotThrow(() => validateDetails({ ...ok, meet_at: new Date(now.getTime() - 4 * 60 * 1000) }, { now, expiresAt }));
  assert.doesNotThrow(() => validateDetails({ ...ok, meet_at: expiresAt }, { now, expiresAt }));
});

test('validateDetails: required fields, method, place length, coordinates', () => {
  const code = (over) => { try { validateDetails({ ...ok, ...over }, { now, expiresAt }); return null; } catch (e) { return e.code; } };
  assert.equal(code({ method: undefined }), 'HANDOVER_DETAILS_REQUIRED');
  assert.equal(code({ method: 'dark_alley' }), 'HANDOVER_DETAILS_REQUIRED');
  assert.equal(code({ meet_at: undefined }), 'HANDOVER_DETAILS_REQUIRED');
  assert.equal(code({ meet_at: new Date('nope') }), 'HANDOVER_DETAILS_REQUIRED');
  assert.equal(code({ meet_location_text: ' a ' }), 'HANDOVER_DETAILS_REQUIRED');
  assert.equal(code({ meet_location_text: 'x'.repeat(C.HANDOVER_LOCATION_MAX_CHARS + 1) }), 'HANDOVER_DETAILS_INVALID');
  assert.equal(code({ meet_lat: 24.8 }), 'HANDOVER_DETAILS_INVALID');
  assert.equal(code({ meet_lat: 91, meet_lng: 10 }), 'HANDOVER_DETAILS_INVALID');
  assert.equal(code({ meet_lat: 24.8, meet_lng: 93.9 }), null);
});

test('mergeDetails: a re-issue patch keeps what is not changed; a new place drops the old pin', () => {
  const existing = { method: 'meet_public_place', meet_at: new Date(now.getTime() + HOUR), meet_location_text: 'City Mall gate', meet_lat: '24.810000', meet_lng: '93.930000' };
  const onlyTime = mergeDetails(existing, { meet_at: new Date(now.getTime() + 2 * HOUR) });
  assert.equal(onlyTime.meet_location_text, 'City Mall gate');
  assert.equal(onlyTime.meet_lat, 24.81);
  const newPlace = mergeDetails(existing, { meet_location_text: 'Police Station' });
  assert.equal(newPlace.meet_lat, null);
  assert.equal(newPlace.meet_lng, null);
  const newPlaceWithPin = mergeDetails(existing, { meet_location_text: 'Police Station', meet_lat: 24.7, meet_lng: 93.9 });
  assert.equal(newPlaceWithPin.meet_lat, 24.7);
  assert.equal(mergeDetails(existing, {}).method, 'meet_public_place');
});
