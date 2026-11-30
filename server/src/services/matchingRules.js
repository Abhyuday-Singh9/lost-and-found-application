// Pure matching rules (no DB, no env, no I/O): unit-tested on their own. See matchingService.js for the part that
// reads and writes. A "lost" and a "found" report are scored 0-100 from what BOTH sides may legitimately see:
//   - the FUZZED public coordinates (never the exact ones: the score must not become a triangulation oracle),
//   - the public title/description/colour/brand (sensitive items only carry generic text, see Decision 7),
//   - the dHash of PUBLIC photos of the found item (a private photo never influences a visible result).
//
// Scale/quality changes vs the previous version:
//   - Unicode-aware tokenizer (Meitei, Bengali, Hindi... no longer collapse to zero tokens) + small synonym map.
//   - `strong` evidence flag: a pair may be STORED on place+time+a little text, but is only NOTIFIED with real evidence.
//   - Sensitive documents are gated on a non-identifying `doc_subtype` (passport / licence / ...).
//   - Colour aliases and typo-tolerant brand matching.
//   - Cached per-row word weights and a BigInt-free Hamming distance (scoring runs up to MATCH_CANDIDATE_LIMIT times per item).
const C = require('../config/constants');
const { haversineM } = require('../utils/fuzz');

const HOUR = 3600 * 1000;
const W = C.MATCH_WEIGHTS;

// Words that say nothing about WHICH item it is (and "lost"/"found" would match the wrong way round).
const STOP = new Set(
  ('the and for with was were are has have had that this from near around about into onto over under left right ' +
    'lost found item items missing please help reward today yesterday morning afternoon evening night very some any ' +
    'one two its it\'s his her their your our you who which when where while small big new old').split(' '),
);

// Applied to Latin words AFTER plural folding ("glasses" -> "glasse").
const SYNONYMS = Object.freeze({
  mobile: 'phone', cellphone: 'phone', smartphone: 'phone', handset: 'phone',
  backpack: 'bag', rucksack: 'bag', schoolbag: 'bag', handbag: 'bag',
  purse: 'wallet', billfold: 'wallet',
  glasse: 'glass', eyeglasse: 'glass', eyeglass: 'glass', spectacle: 'glass',
  earbud: 'earphone', airpod: 'earphone', headphone: 'earphone', headset: 'earphone',
});

const LATIN_WORD = /^[a-z0-9]+$/;

/**
 * Lower-case words, Latin diacritics folded, stop words dropped. Works for any script: letters, digits and combining marks
 * (needed by Indic vowel signs) are kept. Plural folding, stop words and synonyms only apply to Latin words.
 * Digits always count ("13" in "iPhone 13").
 */
function tokenize(text) {
  const words = String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);
  const out = [];
  for (let w of words) {
    if (/\d/.test(w)) { out.push(w); continue; }
    if (LATIN_WORD.test(w)) {
      if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
      if (w.length < 3 || STOP.has(w)) continue;
      out.push(SYNONYMS[w] || w);
    } else if ([...w].length >= 2) {
      out.push(w);
    }
  }
  return out;
}

// Title words weigh double: "Black wallet" says more than a stray word in the description.
function weights({ title, description }) {
  const m = new Map();
  for (const t of tokenize(description)) m.set(t, 1);
  for (const t of tokenize(title)) m.set(t, 2);
  return m;
}

function cosine(wa, wb) {
  if (!wa.size || !wb.size) return 0;
  let dot = 0;
  for (const [t, x] of wa) if (wb.has(t)) dot += x * wb.get(t);
  const norm = (m) => Math.sqrt([...m.values()].reduce((s, v) => s + v * v, 0));
  return dot / (norm(wa) * norm(wb));
}

/** Cosine similarity (0..1) of two {title, description} pairs over weighted word sets. */
function textSimilarity(a, b) {
  return cosine(weights(a), weights(b));
}

// The anchor row is compared with up to MATCH_CANDIDATE_LIMIT rows: tokenise each row object once.
const weightCache = new WeakMap();
function rowWeights(row) {
  let w = weightCache.get(row);
  if (!w) {
    w = weights({ title: row.title, description: row.public_description });
    weightCache.set(row, w);
  }
  return w;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** 1 inside the blur radius of two fuzzed points, fading linearly to 0 at `maxKm`. */
function locationScore(distanceKm, maxKm = C.MATCH_MAX_DISTANCE_KM) {
  if (distanceKm <= C.MATCH_SAME_PLACE_KM) return 1;
  if (distanceKm >= maxKm) return 0;
  return clamp01(1 - (distanceKm - C.MATCH_SAME_PLACE_KM) / (maxKm - C.MATCH_SAME_PLACE_KM));
}

/**
 * Found must come after lost (a small tolerance covers clumsy time estimates). Full marks within a day, fading to 0
 * at MATCH_MAX_DAYS. Returns null when the pair is outside the window: not a candidate at all.
 */
function timeScore(lostAt, foundAt) {
  const hours = (new Date(foundAt).getTime() - new Date(lostAt).getTime()) / HOUR;
  if (Number.isNaN(hours) || hours < -C.MATCH_TIME_TOLERANCE_HOURS || hours > C.MATCH_MAX_DAYS * 24) return null;
  if (hours <= C.MATCH_FULL_TIME_HOURS) return 1;
  return clamp01(1 - (hours - C.MATCH_FULL_TIME_HOURS) / (C.MATCH_MAX_DAYS * 24 - C.MATCH_FULL_TIME_HOURS));
}

const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

const COLOR_ALIASES = Object.freeze({
  grey: 'gray', navy: 'blue', sky: 'blue', maroon: 'red', burgundy: 'red', golden: 'gold', khaki: 'beige', tan: 'beige',
  violet: 'purple', orange: 'orange',
});
/** "Dark Blue", "navy", "blue" -> "blue". */
function foldColor(v) {
  const s = norm(v).replace(/^(dark|light|deep|pale|bright|dull)\s+/, '');
  return COLOR_ALIASES[s] || s;
}
const foldBrand = (v) => norm(v).replace(/[^\p{L}\p{N}]+/gu, '');

function withinOneEdit(x, y) {
  if (Math.abs(x.length - y.length) > 1) return false;
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  if (x.length === y.length) return x.slice(i + 1) === y.slice(i + 1);
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  return s.slice(i) === l.slice(i + 1);
}

/** 1 = same, 0 = different, null = unknown on either side (neither rewarded nor punished). */
function sameAttribute(a, b, { fold = norm, fuzzy = false } = {}) {
  const x = fold(a);
  const y = fold(b);
  if (!x || !y) return null;
  if (x === y) return 1;
  if (fuzzy && Math.min(x.length, y.length) >= 4 && withinOneEdit(x, y)) return 1; // "Nikee" ~ "Nike"
  return 0;
}

const HASH = /^[0-9a-f]{16}$/i;
const popcount32 = (v) => {
  let x = v >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
};
/** Hamming distance of two 16-hex-digit hashes (no BigInt: this runs in the innermost loop). */
function hamming(a, b) {
  let n = 0;
  for (let i = 0; i < 16; i += 8) n += popcount32(parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16));
  return n;
}

/** Best (closest) pair of dHashes between two photo sets; null when either side has no usable photo. */
function photoScore(hashesA, hashesB) {
  const a = (hashesA || []).filter((h) => HASH.test(h));
  const b = (hashesB || []).filter((h) => HASH.test(h));
  if (!a.length || !b.length) return null;
  let best = 64;
  for (const x of a) for (const y of b) best = Math.min(best, hamming(x, y));
  const { MATCH_PHOTO_FULL_BITS: lo, MATCH_PHOTO_ZERO_BITS: hi } = C;
  if (best <= lo) return 1;
  if (best >= hi) return 0;
  return clamp01(1 - (best - lo) / (hi - lo));
}

const confidenceOf = (score) => (score >= C.MATCH_HIGH_MIN ? 'high' : score >= C.MATCH_MEDIUM_MIN ? 'medium' : 'low');

/** Generic, non-numeric reasons shown to the lost item's owner. Never the weights, never the raw numbers. */
function reasonsOf(c) {
  const r = ['category'];
  if (c.location >= 0.8) r.push('nearby');
  if (c.time !== null && c.time >= 0.8) r.push('time');
  if (c.text !== null && c.text >= 0.35) r.push('description');
  if (c.color === 1) r.push('color');
  if (c.brand === 1) r.push('brand');
  if (c.photo !== null && c.photo >= C.MATCH_STRONG_PHOTO) r.push('photo');
  return r;
}

/**
 * Scores one lost/found pair. Both rows need: title, public_description, color, brand, event_at, public_lat, public_lng,
 * is_sensitive, doc_subtype. `photos` = { lost: [hex dHash...], found: [hex dHash of PUBLIC photos...] }.
 * Returns { eligible: false, reason } or { eligible: true, score, confidence, strong, reasons, components, distance_km }.
 * `strong` = independent evidence beyond "same category, nearby, around the same time". Only strong pairs may notify.
 * Components that cannot be judged (missing colour, no photos, sensitive text) are left out of BOTH sides of the
 * average, so a sparse report is not punished for what it never said.
 */
function scorePair(lost, found, photos = {}) {
  const sensitive = Boolean(lost.is_sensitive || found.is_sensitive);
  const distanceKm = haversineM(Number(lost.public_lat), Number(lost.public_lng), Number(found.public_lat), Number(found.public_lng)) / 1000;
  const maxKm = sensitive ? C.MATCH_SENSITIVE_MAX_KM : C.MATCH_MAX_DISTANCE_KM;
  if (!(distanceKm < maxKm)) return { eligible: false, reason: 'too_far' };

  const time = timeScore(lost.event_at, found.event_at);
  if (time === null) return { eligible: false, reason: 'time_window' };

  const c = { location: locationScore(distanceKm, maxKm), time, text: null, color: null, brand: null, photo: null };
  let strong = false;
  let cap = 100;

  if (sensitive) {
    // No wording or photos to compare: the only discriminator is the document type (passport, licence...).
    const sub = sameAttribute(lost.doc_subtype, found.doc_subtype);
    if (sub === 0) return { eligible: false, reason: 'doc_type_mismatch' };
    strong = sub === 1;
    cap = strong ? C.MATCH_SENSITIVE_CAP : C.MATCH_SENSITIVE_UNKNOWN_CAP;
  } else {
    c.text = cosine(rowWeights(lost), rowWeights(found));
    if (c.text < C.MATCH_MIN_TEXT) return { eligible: false, reason: 'no_text_overlap' };
    c.color = sameAttribute(lost.color, found.color, { fold: foldColor });
    c.brand = sameAttribute(lost.brand, found.brand, { fold: foldBrand, fuzzy: true });
    c.photo = photoScore(photos.lost, photos.found);

    const photoStrong = c.photo !== null && c.photo >= C.MATCH_STRONG_PHOTO;
    strong = c.text >= C.MATCH_STRONG_TEXT || photoStrong || (c.brand === 1 && c.color === 1);
    if (c.brand === 0 && !photoStrong) strong = false; // two known, different brands: never notify on wording alone
  }

  let sum = 0;
  let max = 0;
  for (const k of Object.keys(W)) {
    if (c[k] === null) continue;
    sum += W[k] * c[k];
    max += W[k];
  }
  let score = (sum / max) * 100;
  score = Math.min(score, cap);
  score = Math.round(score * 10) / 10;

  return {
    eligible: true,
    score,
    confidence: confidenceOf(score),
    strong,
    reasons: reasonsOf(c),
    distance_km: Math.round(distanceKm * 10) / 10,
    components: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v === null ? null : Math.round(v * 1000) / 1000])),
  };
}

/** The event_at range a candidate must fall into, given the anchor item (so the query can use the index). */
function candidateEventRange(anchorType, anchorEventAt) {
  const t = new Date(anchorEventAt).getTime();
  const tol = C.MATCH_TIME_TOLERANCE_HOURS * HOUR;
  const span = C.MATCH_MAX_DAYS * 24 * HOUR;
  // anchor lost  -> candidates are found items:  found.event_at in [lost - tol, lost + span]
  // anchor found -> candidates are lost items:   lost.event_at  in [found - span, found + tol]
  return anchorType === 'lost' ? { from: new Date(t - tol), to: new Date(t + span) } : { from: new Date(t - span), to: new Date(t + tol) };
}

module.exports = {
  tokenize, textSimilarity, locationScore, timeScore, sameAttribute, hamming, photoScore,
  confidenceOf, reasonsOf, scorePair, candidateEventRange, foldColor, foldBrand,
};
