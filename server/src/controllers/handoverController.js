const handover = require('../services/handoverService');

const ctx = (req) => ({ ip: req.ip });
// Everything here is private to the two parties; none of it may be cached by the browser or a proxy.
const noStore = (res) => res.set('Cache-Control', 'private, no-store');

exports.view = async (req, res) => {
  noStore(res);
  res.json(await handover.getHandover(req.valid.params.id, req.user));
};
exports.code = async (req, res) => {
  noStore(res);
  res.json(await handover.getCode(req.valid.params.id, req.user));
};
exports.setup = async (req, res) => {
  noStore(res);
  res.status(201).json(await handover.setupHandover(req.valid.params.id, req.user, req.valid.body, ctx(req)));
};
exports.reissue = async (req, res) => {
  noStore(res);
  res.json(await handover.reissueHandover(req.valid.params.id, req.user, req.valid.body, ctx(req)));
};
exports.verify = async (req, res) => {
  noStore(res);
  res.json(await handover.verifyHandover(req.valid.params.id, req.user, req.valid.body.code, ctx(req)));
};
exports.confirm = async (req, res) => {
  noStore(res);
  res.json(await handover.confirmHandover(req.valid.params.id, req.user, req.valid.body, ctx(req)));
};
