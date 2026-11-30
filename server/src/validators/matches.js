const { z } = require('zod');

// Match ids are auto-increment integers: access is always checked against the lost item's owner, never by id alone.
const idParams = z.object({ id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });

module.exports = { idParams };
