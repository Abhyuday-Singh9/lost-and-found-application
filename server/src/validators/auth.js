const { z } = require('zod');

const email = z.string().trim().toLowerCase().email().max(255);
const password = z.string().min(8, 'Password must be at least 8 characters').max(128);

module.exports = {
  register: z.object({
    email,
    password,
    captcha_token: z.string().min(1).max(2048).optional(),
    full_name: z.string().trim().min(1).max(120).optional(),
  }),
  login: z.object({ email, password: z.string().min(1).max(128) }),
  token: z.object({ token: z.string().regex(/^[a-f0-9]{64}$/, 'Invalid token') }),
  forgot: z.object({ email }),
  reset: z.object({
    token: z.string().regex(/^[a-f0-9]{64}$/, 'Invalid token'),
    password,
  }),
};
