const accountService = require('../services/accountService');
const { env } = require('../config/env');

exports.deleteAccount = async (req, res) => {
  await accountService.removeAccount(req.user.id, req.valid.body.password);
  res.clearCookie('refresh_token', {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/auth',
  });
  res.status(204).end();
};
