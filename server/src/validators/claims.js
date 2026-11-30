const { z } = require('zod');
const C = require('../config/constants');

const uuid = z.string().uuid();

const submitClaim = z
  .object({
    captcha_token: z.string().min(1).max(2048).optional(),
    answers: z
      .array(
        z
          .object({ question_id: uuid, answer: z.string().trim().min(1, 'Answer every question.').max(C.CLAIM_ANSWER_MAX_CHARS) })
          .strict(),
      )
      .min(1)
      .max(5),
    lost_item_id: uuid.optional(),
  })
  .strict();

const reviewBody = z
  .object({
    marks: z.array(z.object({ question_id: uuid, mark: z.enum(['correct', 'wrong', 'unsure']) }).strict()).min(1).max(5),
  })
  .strict();

const rejectBody = z.object({ reason: z.enum(C.CLAIM_REJECT_REASONS) }).strict();

const idParams = z.object({ id: uuid });

module.exports = { submitClaim, reviewBody, rejectBody, idParams };
