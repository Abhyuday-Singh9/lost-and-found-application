const matching = require('../services/matchingService');

const priv = (res) => res.set('Cache-Control', 'private, no-store');

exports.forItem = async (req, res) => {
  priv(res);
  res.json(await matching.listForLostItem(req.valid.params.id, req.user));
};
exports.mine = async (req, res) => {
  priv(res);
  res.json(await matching.listMine(req.user));
};
exports.dismiss = async (req, res) => res.json(await matching.dismiss(req.user, req.valid.params.id));
exports.viewed = async (req, res) => res.json(await matching.markViewed(req.user, req.valid.params.id));
