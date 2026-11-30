const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/config/constants');
const R = require('../../src/services/matchingRules');

const LOST = {
  title: 'Black phone',
  public_description: 'Black smartphone, Apple, cracked screen corner',
  color: 'black',
  brand: 'Apple',
  event_at: '2026-10-30T10:00:00Z',
  public_lat: 24.8171,
  public_lng: 93.9368,
  is_sensitive: 0,
};
const FOUND = {
  title: 'Black phone found near market',
  public_description: 'A black Apple phone lying on a bench',
  color: 'black',
  brand: 'Apple',
  event_at: '2026-10-30T14:00:00Z',
  public_lat: 24.819,
  public_lng: 93.938,
  is_sensitive: 0,
};
const H = 3600 * 1000;
const at = (base, deltaHours) => new Date(new Date(base).getTime() + deltaHours * H).toISOString();
// ~km north of a point (1 deg lat = 111.32 km)
const northKm = (lat, km) => lat + km / 111.32;

test('weights add up to 100 and thresholds are ordered', () => {
  assert.equal(Object.values(C.MATCH_WEIGHTS).reduce((a, b) => a + b, 0), 100);
  assert.ok(C.MATCH_STORE_MIN < C.MATCH_NOTIFY_MIN && C.MATCH_NOTIFY_MIN <= C.MATCH_MEDIUM_MIN && C.MATCH_MEDIUM_MIN < C.MATCH_HIGH_MIN);
  assert.ok(C.MATCH_SENSITIVE_CAP < C.MATCH_HIGH_MIN, 'a document can never be a "high" match');
  assert.ok(C.MATCH_SENSITIVE_CAP >= C.MATCH_NOTIFY_MIN, 'but a close document match still reaches its owner');
});

// ------------------------------------------------------------------------------------------ text

test('tokenize drops stop words, folds plurals and accents, and keeps digits', () => {
  assert.deepEqual(R.tokenize('The Black WALLETS were found near Café 13'), ['black', 'wallet', 'cafe', '13']);
  assert.deepEqual(R.tokenize('glass'), ['glass'], 'ss is not a plural');
  assert.deepEqual(R.tokenize('Smartphones and mobile'), ['phone', 'phone'], 'common item synonyms are folded');
  assert.deepEqual(R.tokenize('बैग phone'), ['बैग', 'phone'], 'non-Latin letters are retained');
  assert.deepEqual(R.tokenize(''), []);
  assert.deepEqual(R.tokenize(null), []);
  assert.deepEqual(R.tokenize('lost found item please help'), [], 'words that appear on both kinds of report carry no signal');
});

test('textSimilarity: identical = 1, disjoint = 0, symmetric, bounded', () => {
  const a = { title: 'Blue umbrella', description: 'Large blue umbrella with wooden handle' };
  assert.ok(Math.abs(R.textSimilarity(a, a) - 1) < 1e-9);
  assert.equal(R.textSimilarity(a, { title: 'Silver keys', description: 'Three keys on a ring' }), 0);
  const b = { title: 'Umbrella found', description: 'Blue, wooden handle' };
  assert.ok(Math.abs(R.textSimilarity(a, b) - R.textSimilarity(b, a)) < 1e-9);
  const s = R.textSimilarity(a, b);
  assert.ok(s > 0.4 && s <= 1);
  assert.equal(R.textSimilarity({ title: '', description: '' }, a), 0, 'nothing to compare');
});

test('numbers matter: iPhone 13 is not iPhone 14', () => {
  const x = { title: 'iPhone 13', description: '' };
  assert.ok(R.textSimilarity(x, { title: 'iPhone 13', description: '' }) > 0.99);
  assert.ok(Math.abs(R.textSimilarity(x, { title: 'iPhone 14', description: '' }) - 0.5) < 1e-9, 'only the shared word counts');
});

test('a word in the title counts for more than one in the description', () => {
  const lost = { title: 'Wallet', description: 'leather' };
  const inTitle = R.textSimilarity(lost, { title: 'Wallet', description: 'something else entirely' });
  const inDescription = R.textSimilarity(lost, { title: 'something else entirely', description: 'wallet' });
  assert.ok(inTitle > inDescription);
});

// ------------------------------------------------------------------------------------------ place and time

test('locationScore: full inside the blur radius, linear fade, zero at the limit', () => {
  assert.equal(R.locationScore(0), 1);
  assert.equal(R.locationScore(C.MATCH_SAME_PLACE_KM), 1);
  assert.equal(R.locationScore(C.MATCH_MAX_DISTANCE_KM), 0);
  assert.equal(R.locationScore(99), 0);
  const mid = R.locationScore((C.MATCH_SAME_PLACE_KM + C.MATCH_MAX_DISTANCE_KM) / 2);
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
  assert.ok(R.locationScore(2) > R.locationScore(5));
  assert.equal(R.locationScore(2, 3) < R.locationScore(2), true, 'a smaller limit fades faster');
});

test('timeScore: found must follow lost; a small tolerance; fades over the window; outside it = null', () => {
  const t0 = '2026-10-30T10:00:00Z';
  assert.equal(R.timeScore(t0, at(t0, 2)), 1);
  assert.equal(R.timeScore(t0, at(t0, C.MATCH_FULL_TIME_HOURS)), 1);
  assert.equal(R.timeScore(t0, at(t0, -C.MATCH_TIME_TOLERANCE_HOURS / 2)), 1, 'slightly "before" is just a clumsy estimate');
  assert.equal(R.timeScore(t0, at(t0, -5)), null, 'found five hours BEFORE it was lost: impossible');
  assert.equal(R.timeScore(t0, at(t0, C.MATCH_MAX_DAYS * 24 + 1)), null);
  const mid = R.timeScore(t0, at(t0, (C.MATCH_FULL_TIME_HOURS + C.MATCH_MAX_DAYS * 24) / 2));
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
  assert.equal(R.timeScore(t0, 'not a date'), null);
});

test('candidateEventRange is the mirror image for lost and found anchors, and agrees with timeScore', () => {
  const t = '2026-10-30T10:00:00Z';
  const forLost = R.candidateEventRange('lost', t); // finds FOUND items
  const forFound = R.candidateEventRange('found', t); // finds LOST items
  assert.ok(forLost.from < new Date(t) && forLost.to > new Date(t));
  assert.ok(forFound.from < new Date(t) && forFound.to > new Date(t));
  assert.equal(forLost.to - new Date(t), C.MATCH_MAX_DAYS * 24 * H);
  assert.equal(new Date(t) - forFound.from, C.MATCH_MAX_DAYS * 24 * H);
  // every found time inside forLost scores (non-null); one second outside does not
  assert.notEqual(R.timeScore(t, forLost.from), null);
  assert.notEqual(R.timeScore(t, forLost.to), null);
  assert.equal(R.timeScore(t, new Date(forLost.to.getTime() + 1000)), null);
  assert.equal(R.timeScore(t, new Date(forLost.from.getTime() - 1000)), null);
  // anchor = found: lost times inside forFound
  assert.notEqual(R.timeScore(forFound.from, t), null);
  assert.equal(R.timeScore(new Date(forFound.from.getTime() - 1000), t), null);
});

// ------------------------------------------------------------------------------------------ attributes and photos

test('sameAttribute: case-insensitive; unknown on either side is null, not a mismatch', () => {
  assert.equal(R.sameAttribute('Black', ' black '), 1);
  assert.equal(R.sameAttribute('black', 'red'), 0);
  assert.equal(R.sameAttribute('black', ''), null);
  assert.equal(R.sameAttribute(null, 'red'), null);
  assert.equal(R.sameAttribute('Navy', 'dark blue', { fold: R.foldColor }), 1, 'colour aliases and modifiers are folded');
  assert.equal(R.sameAttribute('Nikee', 'Nike', { fold: R.foldBrand, fuzzy: true }), 1, 'one-character brand typos are tolerated');
});

test('hamming and photoScore', () => {
  const a = '0000000000000000';
  assert.equal(R.hamming(a, a), 0);
  assert.equal(R.hamming(a, 'ffffffffffffffff'), 64);
  assert.equal(R.hamming('0000000000000003', a), 2);
  assert.equal(R.photoScore([a], [a]), 1);
  assert.equal(R.photoScore([a], ['ffffffffffffffff']), 0);
  assert.equal(R.photoScore([], [a]), null);
  assert.equal(R.photoScore(null, null), null);
  assert.equal(R.photoScore(['zz'], [a]), null, 'malformed hashes are ignored');
  // 6 bits apart = same picture, 20 bits apart = unrelated, in between = partial
  assert.equal(R.photoScore([a], ['000000000000003f']), 1);
  assert.equal(R.photoScore([a], ['00000000000fffff']), 0);
  const partial = R.photoScore([a], ['0000000000003fff']); // 14 bits
  assert.ok(partial > 0 && partial < 1);
  // the CLOSEST pair of photos counts
  assert.equal(R.photoScore(['ffffffffffffffff', a], [a]), 1);
});

// ------------------------------------------------------------------------------------------ whole pair

test('a realistic pair scores high and explains itself with generic reasons only', () => {
  const r = R.scorePair(LOST, FOUND);
  assert.equal(r.eligible, true);
  assert.ok(r.score >= C.MATCH_HIGH_MIN, `score ${r.score}`);
  assert.equal(r.confidence, 'high');
  assert.deepEqual(r.reasons, ['category', 'nearby', 'time', 'description', 'color', 'brand']);
  assert.equal(r.components.photo, null, 'no photos on either side: not judged');
  assert.ok(r.distance_km >= 0 && r.distance_km < 1);
  assert.ok(r.score <= 100);
});

test('hard filters: too far, wrong time order / too old, and no shared wording', () => {
  assert.deepEqual(R.scorePair(LOST, { ...FOUND, public_lat: northKm(LOST.public_lat, 12) }), { eligible: false, reason: 'too_far' });
  assert.deepEqual(R.scorePair(LOST, { ...FOUND, event_at: at(LOST.event_at, -6) }), { eligible: false, reason: 'time_window' });
  assert.deepEqual(R.scorePair(LOST, { ...FOUND, event_at: at(LOST.event_at, 24 * 40) }), { eligible: false, reason: 'time_window' });
  assert.deepEqual(
    R.scorePair(LOST, { ...FOUND, title: 'Silver bicycle key', public_description: 'Three keys on a ring' }),
    { eligible: false, reason: 'no_text_overlap' },
  );
});

test('closer and sooner beat farther and later (everything else equal)', () => {
  const near = R.scorePair(LOST, FOUND).score;
  const far = R.scorePair(LOST, { ...FOUND, public_lat: northKm(LOST.public_lat, 6) }).score;
  const late = R.scorePair(LOST, { ...FOUND, event_at: at(LOST.event_at, 24 * 15) }).score;
  assert.ok(near > far && far > 0);
  assert.ok(near > late && late > 0);
});

test('a colour mismatch costs points; a missing colour does not', () => {
  const same = R.scorePair(LOST, FOUND).score;
  const mismatch = R.scorePair(LOST, { ...FOUND, color: 'red' });
  const unknown = R.scorePair(LOST, { ...FOUND, color: null });
  assert.ok(mismatch.score < unknown.score, 'wrong colour is evidence against');
  assert.ok(unknown.components.color === null && mismatch.components.color === 0);
  assert.ok(!mismatch.reasons.includes('color') && !unknown.reasons.includes('color'));
  assert.ok(same > mismatch.score);
  // unknown colour and brand are left out of the average, not counted as zero
  const sparse = R.scorePair({ ...LOST, color: null, brand: null }, FOUND);
  assert.ok(sparse.score >= C.MATCH_HIGH_MIN - 10);
});

test('photos help when they agree and hurt when they clearly differ; no photos = no effect on the rest', () => {
  const a = 'a5a5a5a5a5a5a5a5';
  const base = R.scorePair(LOST, FOUND).score;
  const agree = R.scorePair(LOST, FOUND, { lost: [a], found: [a] });
  const differ = R.scorePair(LOST, FOUND, { lost: [a], found: ['5a5a5a5a5a5a5a5a'] });
  assert.ok(agree.score >= base && agree.reasons.includes('photo'));
  assert.ok(differ.score < base && !differ.reasons.includes('photo'));
  const oneSided = R.scorePair(LOST, FOUND, { lost: [a], found: [] });
  assert.equal(oneSided.score, base);
});

test('sensitive items: known document types are strong evidence; unknown types stay below notification threshold', () => {
  const lostDoc = { ...LOST, is_sensitive: 1, title: C.SENSITIVE_TITLE, public_description: C.SENSITIVE_DESCRIPTION, color: null, brand: null };
  const foundDoc = { ...FOUND, is_sensitive: 1, title: C.SENSITIVE_TITLE, public_description: C.SENSITIVE_DESCRIPTION, color: null, brand: null };
  const unknown = R.scorePair(lostDoc, foundDoc);
  assert.equal(unknown.score, C.MATCH_SENSITIVE_UNKNOWN_CAP);
  assert.equal(unknown.strong, false);
  assert.ok(unknown.score < C.MATCH_NOTIFY_MIN);

  const r = R.scorePair({ ...lostDoc, doc_subtype: 'passport' }, { ...foundDoc, doc_subtype: 'passport' });
  assert.equal(r.eligible, true);
  assert.equal(r.strong, true);
  assert.deepEqual([r.components.text, r.components.color, r.components.brand, r.components.photo], [null, null, null, null]);
  assert.equal(r.score, C.MATCH_SENSITIVE_CAP);
  assert.equal(r.confidence, 'medium');
  assert.ok(r.score >= C.MATCH_NOTIFY_MIN, 'a document found right where it was lost still reaches its owner');
  assert.deepEqual(
    R.scorePair({ ...lostDoc, doc_subtype: 'passport' }, { ...foundDoc, doc_subtype: 'driving_licence' }),
    { eligible: false, reason: 'doc_type_mismatch' },
  );
  // identical generic wording must NOT count as a text match (it says nothing)
  assert.ok(!r.reasons.includes('description'));
  // tighter radius: 5 km is fine for a phone, too far for a document
  const away = { public_lat: northKm(LOST.public_lat, 5) };
  assert.equal(R.scorePair(lostDoc, { ...foundDoc, ...away }).eligible, false);
  assert.equal(R.scorePair(LOST, { ...FOUND, ...away }).eligible, true);
  // a sensitive item on EITHER side switches the pair to the careful rules
  assert.equal(R.scorePair(LOST, { ...foundDoc, ...away }).eligible, false);
});

test('confidenceOf follows the documented bands', () => {
  assert.equal(R.confidenceOf(C.MATCH_HIGH_MIN), 'high');
  assert.equal(R.confidenceOf(C.MATCH_HIGH_MIN - 0.1), 'medium');
  assert.equal(R.confidenceOf(C.MATCH_MEDIUM_MIN), 'medium');
  assert.equal(R.confidenceOf(C.MATCH_MEDIUM_MIN - 0.1), 'low');
});

test('the result never carries anything that identifies a person or an exact place', () => {
  const dump = JSON.stringify(R.scorePair({ ...LOST, user_id: 'SECRET-USER', exact_lat: 1.234567 }, { ...FOUND, user_id: 'OTHER-SECRET', exact_lng: 7.654321 }));
  for (const s of ['SECRET-USER', 'OTHER-SECRET', '1.234567', '7.654321']) assert.ok(!dump.includes(s));
});
