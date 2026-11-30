const claims = require('../services/claimsService');

const ctx = (req) => ({ ip: req.ip });

exports.form = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(await claims.getClaimForm(req.valid.params.id, req.user));
};
exports.submit = async (req, res) => {
  const claim = await claims.submitClaim(req.valid.params.id, req.user, req.valid.body, ctx(req));
  res.status(201).json({ claim });
};
exports.mine = async (req, res) => res.json({ claims: await claims.listMine(req.user) });
exports.forItem = async (req, res) => res.json({ claims: await claims.listForItem(req.valid.params.id, req.user) });
exports.detail = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ claim: await claims.getClaim(req.valid.params.id, req.user) });
};
exports.review = async (req, res) =>
  res.json({ claim: await claims.reviewClaim(req.valid.params.id, req.user, req.valid.body.marks, ctx(req)) });
exports.openChat = async (req, res) => res.json({ claim: await claims.openChat(req.valid.params.id, req.user, ctx(req)) });
exports.approve = async (req, res) => res.json({ claim: await claims.approveClaim(req.valid.params.id, req.user, ctx(req)) });
exports.reject = async (req, res) =>
  res.json({ claim: await claims.rejectClaim(req.valid.params.id, req.user, req.valid.body.reason, ctx(req)) });
exports.cancel = async (req, res) => res.json({ claim: await claims.cancelClaim(req.valid.params.id, req.user, ctx(req)) });
