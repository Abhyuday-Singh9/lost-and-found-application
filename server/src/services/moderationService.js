const fs = require('node:fs/promises');
const path = require('node:path');
const { db } = require('../db/knex');
const { dirs } = require('./imageService');
const logger = require('../utils/logger');
const { AppError, badRequest, notFound } = require('../utils/errors');

async function targetExists(trx, type, id) {
  if (type === 'item') return trx('items').where({ id }).first('id');
  if (type === 'user') return trx('users').where({ id }).whereNot({ status: 'deleted' }).first('id');
  if (!/^\d+$/.test(id)) return null;
  return trx('messages').where({ id }).first('id', 'sender_id');
}

async function createReport(reporter, input, ip) {
  if (input.target_type === 'user' && input.target_id === reporter.id) {
    throw badRequest('You cannot report your own account.', 'INVALID_REPORT_TARGET');
  }
  const result = await db.transaction(async (trx) => {
    const target = await targetExists(trx, input.target_type, input.target_id);
    if (!target) throw notFound('Report target not found.');
    if (input.target_type === 'message' && target.sender_id === reporter.id) {
      throw badRequest('You cannot report your own message.', 'INVALID_REPORT_TARGET');
    }
    const [id] = await trx('reports').insert({
      reporter_id: reporter.id,
      target_type: input.target_type,
      target_id: input.target_id,
      reason: input.reason,
    });
    await trx('audit_logs').insert({
      actor_id: reporter.id,
      action: 'report.created',
      entity: 'report',
      entity_id: String(id),
      ip: ip || null,
      meta_json: JSON.stringify({ target_type: input.target_type }),
    });
    return trx('reports').where({ id }).first('id', 'target_type', 'target_id', 'reason', 'status', 'created_at');
  });
  return result;
}

async function listReports(filters) {
  const query = db('reports')
    .select('id', 'reporter_id', 'target_type', 'target_id', 'reason', 'status', 'created_at', 'updated_at')
    .orderBy('id', 'desc')
    .limit(filters.limit);
  if (filters.status) query.where({ status: filters.status });
  if (filters.before_id) query.where('id', '<', filters.before_id);
  return query;
}

async function updateReport(id, status, actor, ip) {
  return db.transaction(async (trx) => {
    const report = await trx('reports').where({ id }).forUpdate().first('id', 'status');
    if (!report) throw notFound('Report not found.');
    await trx('reports').where({ id }).update({ status });
    await trx('audit_logs').insert({
      actor_id: actor.id,
      action: 'report.status_changed',
      entity: 'report',
      entity_id: String(id),
      ip: ip || null,
      meta_json: JSON.stringify({ from: report.status, to: status }),
    });
    return trx('reports').where({ id }).first('id', 'target_type', 'target_id', 'reason', 'status', 'created_at', 'updated_at');
  });
}

async function removeItem(itemId, actor, ip) {
  const result = await db.transaction(async (trx) => {
    const item = await trx('items').where({ id: itemId }).forUpdate().first('id', 'status');
    if (!item) throw notFound('Item not found.');
    const images = await trx('item_images').where({ item_id: itemId }).whereNotNull('path_public').select('path_public');
    if (item.status !== 'removed') {
      await trx('items').where({ id: itemId }).update({ status: 'removed' });
      await trx('item_status_history').insert({
        item_id: itemId,
        from_status: item.status,
        to_status: 'removed',
        actor_id: actor.id,
        note: 'Removed by moderation',
      });
    }
    if (images.length) {
      await trx('item_images').where({ item_id: itemId }).whereNotNull('path_public').update({
        path_public: null,
        is_public: 0,
      });
    }
    await trx('audit_logs').insert({
      actor_id: actor.id,
      action: 'item.removed_by_moderation',
      entity: 'item',
      entity_id: itemId,
      ip: ip || null,
      meta_json: JSON.stringify({ from: item.status }),
    });
    return { item: { id: itemId, status: 'removed' }, publicFiles: images.map((image) => image.path_public) };
  });
  try {
    await Promise.all(result.publicFiles.map(async (filename) => {
      try {
        await fs.unlink(path.join(dirs.public, path.basename(filename)));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }));
  } catch (error) {
    logger.error({ err: error.message, item_id: itemId }, 'item removed but public image cleanup failed');
    throw new AppError(500, 'ITEM_REMOVE_CLEANUP_FAILED', 'The item was removed, but some public images could not be deleted.');
  }
  return result.item;
}

module.exports = { createReport, listReports, updateReport, removeItem };
