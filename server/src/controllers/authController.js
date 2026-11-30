const authService = require('../services/authService');
const userSelf = require('../serializers/userSelf');
const { env } = require('../config/env');
const C = require('../config/constants');
const { unauthorized } = require('../utils/errors');
const usersRepo = require('../repositories/usersRepository');

const COOKIE = 'refresh_token';
const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api/auth', // the cookie is only ever sent to auth endpoints
  maxAge: C.REFRESH_TOKEN_DAYS * 24 * 3600 * 1000,
};
const ctxOf = (req) => ({ userAgent: req.headers['user-agent'], ip: req.ip });

exports.register = async (req, res) => {
  const user = await authService.register(req.valid.body);
  res.status(201).json({
    message: 'Account created. Check your email to verify your address.',
    user: userSelf(user),
  });
};

exports.login = async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.login(req.valid.body, ctxOf(req));
  res.cookie(COOKIE, refreshToken, cookieOptions);
  res.json({ accessToken, user: userSelf(user) });
};

exports.refresh = async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (!token) throw unauthorized('Missing refresh token.', 'REFRESH_INVALID');
  try {
    const { user, accessToken, refreshToken } = await authService.refresh(token, ctxOf(req));
    res.cookie(COOKIE, refreshToken, cookieOptions);
    res.json({ accessToken, user: userSelf(user) });
  } catch (err) {
    res.clearCookie(COOKIE, { ...cookieOptions, maxAge: undefined });
    throw err;
  }
};

exports.logout = async (req, res) => {
  await authService.logout(req.cookies?.[COOKIE]);
  res.clearCookie(COOKIE, { ...cookieOptions, maxAge: undefined });
  res.status(204).end();
};

exports.me = async (req, res) => {
  const user = await usersRepo.findById(req.user.id);
  res.json({ user: userSelf(user) });
};

exports.verifyEmail = async (req, res) => {
  await authService.verifyEmail(req.valid.body.token);
  res.json({ message: 'Email verified.' });
};

exports.resendVerification = async (req, res) => {
  await authService.resendVerification(req.user.id);
  res.status(202).json({ message: 'Verification email sent.' });
};

exports.forgotPassword = async (req, res) => {
  await authService.forgotPassword(req.valid.body.email);
  res.status(202).json({ message: 'If that email exists, a reset link has been sent.' });
};

exports.resetPassword = async (req, res) => {
  await authService.resetPassword(req.valid.body);
  res.json({ message: 'Password updated. Please sign in.' });
};
