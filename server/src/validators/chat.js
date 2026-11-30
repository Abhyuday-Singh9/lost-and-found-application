const { z } = require('zod');
const C = require('../config/constants');
const { isValidTimeZone, toMinutes } = require('../utils/quietHours');

const emptyToUndefined = (v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '')) : v;

const messagesQuery = z.preprocess(
  emptyToUndefined,
  z
    .object({
      after_id: z.coerce.number().int().min(0).optional(),
      before_id: z.coerce.number().int().positive().optional(),
      limit: z.coerce.number().int().min(1).max(C.CHAT_PAGE_MAX).default(C.CHAT_PAGE_DEFAULT),
    })
    .strict()
    .refine((v) => v.after_id === undefined || v.before_id === undefined, { message: 'Use after_id or before_id, not both.' }),
);

const sendBody = z.object({ body: z.string().max(C.CHAT_MAX_BODY_CHARS * 2, 'Message is too long.') }).strict();
const readBody = z.object({ up_to_id: z.number().int().positive().optional() }).strict();

// ---- notifications ----
const notificationsQuery = z.preprocess(
  emptyToUndefined,
  z
    .object({
      after_id: z.coerce.number().int().min(0).optional(),
      before_id: z.coerce.number().int().positive().optional(),
      unread: z.enum(['true', 'false', '1', '0']).optional().transform((v) => v === 'true' || v === '1'),
      limit: z.coerce.number().int().min(1).max(C.NOTIFY_PAGE_MAX).default(C.NOTIFY_PAGE_DEFAULT),
    })
    .strict()
    .refine((v) => v.after_id === undefined || v.before_id === undefined, { message: 'Use after_id or before_id, not both.' }),
);

const notificationParams = z.object({ id: z.coerce.number().int().positive() });

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour).');
const preferences = z
  .object({
    in_app: z.boolean(),
    email: z.boolean(),
    quiet_start: hhmm.nullable().default(null),
    quiet_end: hhmm.nullable().default(null),
    timezone: z.string().trim().max(64).nullable().default(null),
  })
  .strict()
  .superRefine((v, ctx) => {
    const add = (message, path) => ctx.addIssue({ code: 'custom', message, path: [path] });
    const set = [v.quiet_start, v.quiet_end].filter((x) => x !== null).length;
    if (set === 1) add('Set both quiet hours or neither.', v.quiet_start === null ? 'quiet_start' : 'quiet_end');
    if (set === 2 && toMinutes(v.quiet_start) === toMinutes(v.quiet_end)) add('Quiet hours cannot start and end at the same time.', 'quiet_end');
    if (set === 2 && !v.timezone) add('A time zone is required for quiet hours.', 'timezone');
    if (v.timezone && !isValidTimeZone(v.timezone)) add('Unknown time zone (use e.g. Asia/Kolkata).', 'timezone');
  });

module.exports = { messagesQuery, sendBody, readBody, notificationsQuery, notificationParams, preferences };
