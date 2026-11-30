const { z } = require('zod');

module.exports = {
  create: z.object({
    target_type: z.enum(['item', 'user', 'message']),
    target_id: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(5).max(500),
  }).strict(),
  list: z.object({
    status: z.enum(['open', 'reviewing', 'actioned', 'dismissed']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before_id: z.coerce.number().int().positive().optional(),
  }),
  reportId: z.object({ id: z.coerce.number().int().positive() }),
  update: z.object({ status: z.enum(['open', 'reviewing', 'actioned', 'dismissed']) }).strict(),
  itemId: z.object({ id: z.string().uuid() }),
};
