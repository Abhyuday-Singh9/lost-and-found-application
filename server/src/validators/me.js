const { z } = require('zod');

module.exports = {
  deleteAccount: z.object({ password: z.string().min(1).max(128) }).strict(),
};
