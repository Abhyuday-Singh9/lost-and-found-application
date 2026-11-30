const chat = require('../services/chatService');

exports.list = async (req, res) => {
  const q = req.valid.query;
  res.set('Cache-Control', 'private, no-store');
  res.json(await chat.listMessages(req.valid.params.id, req.user, { afterId: q.after_id, beforeId: q.before_id, limit: q.limit }));
};
exports.send = async (req, res) => res.status(201).json(await chat.sendMessage(req.valid.params.id, req.user, req.valid.body));
exports.read = async (req, res) => res.json(await chat.markRead(req.valid.params.id, req.user, req.valid.body.up_to_id));
