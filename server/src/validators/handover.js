const { z } = require('zod');
const C = require('../config/constants');

const place = {
  method: z.enum(C.HANDOVER_METHODS),
  meet_at: z.coerce.date(),
  meet_location_text: z.string().trim().min(3, 'Describe the meeting place.').max(C.HANDOVER_LOCATION_MAX_CHARS * 2),
  meet_lat: z.number().min(-90).max(90),
  meet_lng: z.number().min(-180).max(180),
};
const pinBoth = (v) => (v.meet_lat === undefined) === (v.meet_lng === undefined);
const pinMessage = { message: 'Send both latitude and longitude, or neither.', path: ['meet_lat'] };

const setupBody = z
  .object({ method: place.method, meet_at: place.meet_at, meet_location_text: place.meet_location_text, meet_lat: place.meet_lat.optional(), meet_lng: place.meet_lng.optional() })
  .strict()
  .refine(pinBoth, pinMessage);

// Re-issue: every field optional (merged with the current arrangement; the service validates the result).
const reissueBody = z
  .object({ method: place.method.optional(), meet_at: place.meet_at.optional(), meet_location_text: place.meet_location_text.optional(), meet_lat: place.meet_lat.optional(), meet_lng: place.meet_lng.optional() })
  .strict()
  .refine(pinBoth, pinMessage);

// "123456", "123 456" and "123-456" are all fine; the service normalises. Anything else fails here.
const verifyBody = z.object({ code: z.string().trim().regex(/^[0-9]{3}[\s-]?[0-9]{3}$/, 'Enter the 6-digit code.') }).strict();

const confirmBody = z.object({ rating: z.number().int().min(1).max(5).optional() }).strict();

module.exports = { setupBody, reissueBody, verifyBody, confirmBody };
