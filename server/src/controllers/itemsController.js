const itemsService = require('../services/itemsService');
const timelineService = require('../services/timelineService');
const categoriesRepo = require('../repositories/categoriesRepository');

exports.listCategories = async (_req, res) => {
  res.json({ categories: await categoriesRepo.list() });
};

exports.create = async (req, res) => {
  const item = await itemsService.createItem(req.user, req.valid.body);
  res.status(201).json({ item });
};

exports.search = async (req, res) => {
  res.json(await itemsService.searchItems(req.valid.query));
};

exports.map = async (req, res) => {
  res.json(await itemsService.mapPoints(req.valid.query));
};

exports.mine = async (req, res) => {
  res.json({ items: await itemsService.listMine(req.user) });
};

exports.detail = async (req, res) => {
  res.json({ item: await itemsService.getItemForViewer(req.valid.params.id, req.user) });
};

exports.uploadImage = async (req, res) => {
  const image = await itemsService.uploadImage(req.valid.params.id, req.user, req.file, req.valid.body.is_public);
  res.status(201).json({ image });
};

exports.privateImage = async (req, res) => {
  const file = await itemsService.getPrivateImagePath(req.valid.params.id, req.valid.params.imageId, req.user);
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type('image/webp').sendFile(file);
};

exports.close = async (req, res) => {
  res.json({ item: await itemsService.closeItem(req.valid.params.id, req.user) });
};

exports.timeline = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(await timelineService.getTimeline(req.valid.params.id, req.user));
};

exports.update = async (req, res) => {
  res.json({ item: await itemsService.updateItem(req.valid.params.id, req.user, req.valid.body) });
};

exports.ownerView = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ item: await itemsService.getOwnerView(req.valid.params.id, req.user) });
};

// DELETE /items/:id = withdraw my report (a soft delete: status `closed`, history kept; legal only from `active`).
exports.withdraw = async (req, res) => {
  res.json({ item: await itemsService.closeItem(req.valid.params.id, req.user, 'Withdrawn by owner') });
};
