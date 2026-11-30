const moderation = require('../services/moderationService');

exports.create = async (req, res) => {
  res.status(201).json({ report: await moderation.createReport(req.user, req.valid.body, req.ip) });
};

exports.list = async (req, res) => {
  res.json({ reports: await moderation.listReports(req.valid.query) });
};

exports.update = async (req, res) => {
  res.json({
    report: await moderation.updateReport(req.valid.params.id, req.valid.body.status, req.user, req.ip),
  });
};

exports.removeItem = async (req, res) => {
  res.json({ item: await moderation.removeItem(req.valid.params.id, req.user, req.ip) });
};
