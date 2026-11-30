const { verifyCaptcha } = require('../services/captchaService');

async function requireCaptcha(req, _res, next) {
  try {
    await verifyCaptcha(req.valid.body.captcha_token, req.ip);
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { requireCaptcha };
