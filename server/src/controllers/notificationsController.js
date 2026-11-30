const svc = require('../services/notificationsService');

exports.list = async (req, res) => {
  const q = req.valid.query;
  res.set('Cache-Control', 'private, no-store');
  res.json(await svc.list(req.user, { afterId: q.after_id, beforeId: q.before_id, limit: q.limit, unreadOnly: q.unread }));
};
exports.read = async (req, res) => res.json(await svc.markRead(req.user, req.valid.params.id));
exports.readAll = async (req, res) => res.json(await svc.markAllRead(req.user));
exports.getPrefs = async (req, res) => res.json({ preferences: await svc.getPreferences(req.user.id) });
exports.putPrefs = async (req, res) => res.json({ preferences: await svc.setPreferences(req.user.id, req.valid.body) });
