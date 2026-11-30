// Pure rules for the handover (guide 7.4). No DB, no env: unit-tested on their own.
const C = require('../config/constants');
const { badRequest } = require('../utils/errors');
const { safeEqualHex } = require('../utils/handoverCode');

const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;

const codeWindow = (now) => ({ issuedAt: now, expiresAt: new Date(now.getTime() + C.HANDOVER_CODE_HOURS * HOUR) });

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Existing handover columns merged with a (possibly partial) patch. A new place text drops the old map pin. */
function mergeDetails(existing, patch) {
  const base = existing
    ? { method: existing.method, meet_at: existing.meet_at, meet_location_text: existing.meet_location_text, meet_lat: num(existing.meet_lat), meet_lng: num(existing.meet_lng) }
    : {};
  const merged = { ...base, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
  if (patch.meet_location_text !== undefined && patch.meet_lat === undefined && patch.meet_lng === undefined) {
    merged.meet_lat = null;
    merged.meet_lng = null;
  }
  return merged;
}

/** Throws a 400 AppError for anything that cannot be a sensible meeting. Returns the cleaned details. */
function validateDetails(d, { now, expiresAt, locationText }) {
  if (!d.method || !C.HANDOVER_METHODS.includes(d.method)) throw badRequest('Choose where the handover happens.', 'HANDOVER_DETAILS_REQUIRED');
  if (!(d.meet_at instanceof Date) || Number.isNaN(d.meet_at.getTime())) throw badRequest('Choose a meeting time.', 'HANDOVER_DETAILS_REQUIRED');
  const text = locationText ?? d.meet_location_text;
  if (!text || text.trim().length < 3) throw badRequest('Describe the meeting place (for example the name of the police station).', 'HANDOVER_DETAILS_REQUIRED');
  if (text.length > C.HANDOVER_LOCATION_MAX_CHARS) throw badRequest('The place description is too long.', 'HANDOVER_DETAILS_INVALID');
  const earliest = now.getTime() - C.HANDOVER_MEET_TOLERANCE_MINUTES * MINUTE;
  if (d.meet_at.getTime() < earliest || d.meet_at.getTime() > expiresAt.getTime()) {
    throw badRequest(
      `Pick a meeting time within the next ${C.HANDOVER_CODE_HOURS} hours, while the code is valid. You can issue a new code later to reschedule.`,
      'MEET_AT_OUT_OF_RANGE',
    );
  }
  const lat = num(d.meet_lat);
  const lng = num(d.meet_lng);
  if ((lat === null) !== (lng === null)) throw badRequest('Send both latitude and longitude, or neither.', 'HANDOVER_DETAILS_INVALID');
  if (lat !== null && (!(lat >= -90 && lat <= 90) || !(lng >= -180 && lng <= 180))) throw badRequest('Coordinates are out of range.', 'HANDOVER_DETAILS_INVALID');
  return { method: d.method, meet_at: d.meet_at, meet_location_text: text.trim(), meet_lat: lat, meet_lng: lng };
}

/**
 * What happens when the finder enters `code`. Order matters and is part of the security design:
 *   done -> locked -> expired -> compare. Locked/expired are decided BEFORE looking at the code, so a refused
 *   attempt can never be used to test a guess, and the 6th attempt is refused even when it is correct.
 */
function decideVerification({ handover, code, now, hashFn }) {
  const max = C.HANDOVER_MAX_ATTEMPTS;
  const attempts = Number(handover.attempts) || 0;
  if (handover.completed_at) return { kind: 'done' };
  if (attempts >= max) return { kind: 'locked', attempts, attempts_left: 0 };
  if (now.getTime() > new Date(handover.code_expires_at).getTime()) return { kind: 'expired' };
  if (safeEqualHex(hashFn(code), handover.code_hash)) return { kind: 'ok' };
  const used = attempts + 1;
  return { kind: 'wrong', attempts: used, attempts_left: Math.max(0, max - used), locked: used >= max };
}

/** scheduled | locked | expired | completed | inactive (claim cancelled/expired/...). */
function handoverStatus({ handover, claimStatus, now }) {
  if (handover.completed_at) return 'completed';
  if (claimStatus !== 'handover_pending') return 'inactive';
  if ((Number(handover.attempts) || 0) >= C.HANDOVER_MAX_ATTEMPTS) return 'locked';
  if (now.getTime() > new Date(handover.code_expires_at).getTime()) return 'expired';
  return 'scheduled';
}

module.exports = { codeWindow, mergeDetails, validateDetails, decideVerification, handoverStatus };
