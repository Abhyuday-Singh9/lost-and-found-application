const { z } = require('zod');
const { normalizeAnswer } = require('../utils/crypto');
const C = require('../config/constants');
const { questionProblem, questionSetProblem, revealedIn } = require('../services/questionQuality');

const emptyToUndefined = (v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== ''))
    : v;

const lat = z.coerce.number().min(-90).max(90);
const lng = z.coerce.number().min(-180).max(180);
const uuid = z.string().uuid();
const docSubtype = z.enum(['passport', 'national_id', 'driving_licence', 'student_id', 'bank_card']);

const questionSchema = z
  .object({
    question: z.string().trim().min(5).max(300),
    answer_type: z.enum(['exact', 'choice', 'free_text']),
    expected_answer: z.string().trim().min(1).max(200).optional(),
    choices: z.array(z.string().trim().min(1).max(80)).min(3).max(6).optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    const add = (message, path) => ctx.addIssue({ code: 'custom', message, path: [path] });
    const problem = questionProblem(q);
    if (problem) add(problem, 'question');
    if (q.answer_type === 'free_text') {
      if (q.choices) add('Free-text questions cannot have choices.', 'choices');
      return;
    }
    if (!q.expected_answer) add('An expected answer is required.', 'expected_answer');
    if (q.answer_type === 'exact' && q.choices) add('Exact questions cannot have choices.', 'choices');
    if (q.answer_type === 'choice') {
      if (!q.choices) return add('Choice questions need 3-6 choices (include decoys).', 'choices');
      const norm = q.choices.map(normalizeAnswer);
      if (new Set(norm).size !== norm.length) add('Choices must be distinct.', 'choices');
      if (q.expected_answer && !norm.includes(normalizeAnswer(q.expected_answer))) {
        add('The expected answer must be one of the choices.', 'expected_answer');
      }
    }
  });

const createItem = z
  .object({
    type: z.enum(['lost', 'found']),
    title: z.string().trim().min(3).max(120),
    public_description: z.string().trim().min(10).max(2000),
    private_notes: z.string().trim().max(1000).optional(),
    category_id: z.number().int().positive(),
    color: z.string().trim().min(1).max(30).optional(),
    brand: z.string().trim().min(1).max(60).optional(),
    doc_subtype: docSubtype.optional(),
    event_at: z.coerce.date(),
    location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict(),
    address_hint: z.string().trim().max(255).optional(),
    holding_type: z.enum(['with_finder', 'at_police', 'at_custody_point']).optional(),
    questions: z.array(questionSchema).max(5).optional().default([]),
  })
  .strict() // unknown keys (e.g. is_sensitive, status, user_id) are rejected, never trusted
  .superRefine((v, ctx) => {
    const add = (message, path) => ctx.addIssue({ code: 'custom', message, path: [path] });
    const now = Date.now();
    if (v.event_at.getTime() > now + 24 * 3600 * 1000) add('Date cannot be in the future.', 'event_at');
    if (v.event_at.getTime() < now - 365 * 24 * 3600 * 1000) add('Date is too far in the past.', 'event_at');
    if (v.type === 'found') {
      if (v.questions.length < 3 || v.questions.length > 5) {
        add('Found items need 3-5 verification questions.', 'questions');
      }
      const setProblem = questionSetProblem(v.questions);
      if (setProblem) add(setProblem, 'questions');
      const seen = new Set();
      v.questions.forEach((q, i) => {
        const key = q.question.toLowerCase().replace(/\s+/g, ' ');
        if (seen.has(key)) ctx.addIssue({ code: 'custom', message: 'Each question must be different.', path: ['questions', i, 'question'] });
        seen.add(key);
        if (q.expected_answer && revealedIn(q.expected_answer, v.title, v.public_description)) {
          ctx.addIssue({
            code: 'custom',
            message: 'Your public title/description already reveals this answer. Remove it from the public text.',
            path: ['questions', i, 'expected_answer'],
          });
        }
      });
    } else {
      if (v.questions.length) add('Lost items cannot have verification questions.', 'questions');
      if (v.holding_type) add('holding_type only applies to found items.', 'holding_type');
    }
  });

// Edit (PATCH): only plain descriptive fields. Never type/category/status/owner/questions (changing questions would
// silently invalidate answers already given in claims). '' clears an optional text field.
const clearable = (max) => z.string().trim().max(max).nullable();
const updateItem = z
  .object({
    title: z.string().trim().min(3).max(120),
    public_description: z.string().trim().min(10).max(2000),
    private_notes: clearable(1000),
    color: clearable(30),
    brand: clearable(60),
    doc_subtype: docSubtype.nullable(),
    event_at: z.coerce.date(),
    location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict(),
    address_hint: clearable(255),
    holding_type: z.enum(['with_finder', 'at_police', 'at_custody_point']),
  })
  .partial()
  .strict()
  .superRefine((v, ctx) => {
    if (!Object.keys(v).length) ctx.addIssue({ code: 'custom', message: 'Nothing to update.', path: [] });
    if (v.event_at) {
      const now = Date.now();
      if (v.event_at.getTime() > now + 24 * 3600 * 1000) ctx.addIssue({ code: 'custom', message: 'Date cannot be in the future.', path: ['event_at'] });
      if (v.event_at.getTime() < now - 365 * 24 * 3600 * 1000) ctx.addIssue({ code: 'custom', message: 'Date is too far in the past.', path: ['event_at'] });
    }
  });

const searchQuery = z.preprocess(
  emptyToUndefined,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      type: z.enum(['lost', 'found']).optional(),
      category: z.coerce.number().int().positive().optional(),
      status: z.enum(['active', 'claim_pending']).optional(),
      color: z.string().trim().max(30).optional(),
      brand: z.string().trim().max(60).optional(),
      date_from: z.coerce.date().optional(),
      date_to: z.coerce.date().optional(),
      lat: lat.optional(),
      lng: lng.optional(),
      radius_km: z.coerce.number().min(0.1).max(C.SEARCH_MAX_RADIUS_KM).optional(),
      sort: z.enum(['newest', 'nearest', 'relevance']).optional(),
      page: z.coerce.number().int().min(1).max(10000).default(1),
      limit: z.coerce.number().int().min(1).max(C.SEARCH_MAX_LIMIT).default(C.SEARCH_DEFAULT_LIMIT),
    })
    .superRefine((v, ctx) => {
      const add = (message, path, code = 'custom') => ctx.addIssue({ code, message, path: [path] });
      const hasLat = v.lat !== undefined;
      const hasLng = v.lng !== undefined;
      if (hasLat !== hasLng) add('lat and lng must be provided together.', hasLat ? 'lng' : 'lat');
      if (v.radius_km !== undefined && !(hasLat && hasLng)) add('radius_km needs lat and lng.', 'radius_km');
      if (v.sort === 'nearest' && !(hasLat && hasLng)) {
        add('Sorting by nearest needs lat and lng (pin a location if GPS is unavailable).', 'sort');
      }
      if (v.sort === 'relevance' && !v.q) add('Sorting by relevance needs q.', 'sort');
      if (v.date_from && v.date_to && v.date_from > v.date_to) add('date_from is after date_to.', 'date_from');
    }),
);

const mapQuery = z.preprocess(
  emptyToUndefined,
  z
    .object({
      bbox: z.string().transform((s, ctx) => {
        const parts = s.split(',').map((p) => Number(p.trim()));
        if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
          ctx.addIssue({ code: 'custom', message: 'bbox must be minLng,minLat,maxLng,maxLat.' });
          return z.NEVER;
        }
        const [minLng, minLat, maxLng, maxLat] = parts;
        if (minLat < -90 || maxLat > 90 || minLng < -180 || maxLng > 180 || minLat >= maxLat || minLng >= maxLng) {
          ctx.addIssue({ code: 'custom', message: 'bbox is out of range or inverted.' });
          return z.NEVER;
        }
        return { minLng, minLat, maxLng, maxLat };
      }),
      type: z.enum(['lost', 'found']).optional(),
      category: z.coerce.number().int().positive().optional(),
    })
    .strict(),
);

const idParams = z.object({ id: uuid });
const imageParams = z.object({ id: uuid, imageId: uuid });

const imageBody = z.object({
  is_public: z
    .enum(['true', 'false'])
    .optional()
    .default('true')
    .transform((v) => v === 'true'),
});

module.exports = { createItem, updateItem, searchQuery, mapQuery, idParams, imageParams, imageBody };
