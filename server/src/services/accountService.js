const argon2 = require('argon2');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { db } = require('../db/knex');
const { env } = require('../config/env');
const { dirs } = require('./imageService');
const logger = require('../utils/logger');
const { unauthorized, notFound, AppError } = require('../utils/errors');

const ACTIVE_CLAIM_STATUSES = ['submitted', 'under_review', 'chat_open', 'approved', 'handover_pending', 'disputed'];
const OPEN_ITEM_STATUSES = ['draft', 'active', 'claim_pending', 'handover_pending'];
const DELETED_MESSAGE = '[Message removed after account deletion]';

async function removeAccount(userId, password) {
  const current = await db('users').where({ id: userId }).first('id', 'password_hash', 'status');
  if (!current || current.status === 'deleted') throw notFound('Account not found.');
  const passwordMatches = await argon2.verify(current.password_hash, password).catch(() => false);
  if (!passwordMatches) throw unauthorized('Password confirmation failed.', 'PASSWORD_INVALID');

  const replacementHash = await argon2.hash(crypto.randomBytes(32).toString('hex'), { type: argon2.argon2id });
  let filesToRemove = [];
  await db.transaction(async (trx) => {
    const user = await trx('users').where({ id: userId }).forUpdate().first('id', 'password_hash', 'status');
    if (!user || user.status === 'deleted') throw notFound('Account not found.');
    if (user.password_hash !== current.password_hash) {
      throw unauthorized('Password changed; please retry account deletion.', 'PASSWORD_INVALID');
    }

    const ownedItems = await trx('items').where({ user_id: userId }).select('id', 'status').forUpdate();
    const itemIds = ownedItems.map((item) => item.id);
    if (itemIds.length) {
      filesToRemove = await trx('item_images')
        .whereIn('item_id', itemIds)
        .select('path_public', 'path_private');
    }

    const relatedClaims = await trx('claims as c')
      .leftJoin('items as i', 'i.id', 'c.item_id')
      .where((query) => query.where('c.claimant_id', userId).orWhere('i.user_id', userId))
      .select('c.id', 'c.item_id', 'c.status')
      .forUpdate();
    const claimIds = relatedClaims.map((claim) => claim.id);
    const openClaims = relatedClaims.filter((claim) => ACTIVE_CLAIM_STATUSES.includes(claim.status));
    const openClaimIds = openClaims.map((claim) => claim.id);
    const affectedItemIds = [...new Set(openClaims.map((claim) => claim.item_id).filter((id) => !itemIds.includes(id)))];

    if (openClaimIds.length) {
      await trx('claims').whereIn('id', openClaimIds).update({ status: 'cancelled', answers_purged_at: trx.fn.now() });
    }
    if (claimIds.length) {
      await trx('claim_answers').whereIn('claim_id', claimIds).del();
      await trx('claims').whereIn('id', claimIds).whereNull('answers_purged_at').update({ answers_purged_at: trx.fn.now() });
      await trx('conversations').whereIn('claim_id', claimIds).update({ status: 'closed' });
    }
    await trx('messages').where({ sender_id: userId }).whereNot({ type: 'system' }).update({
      body: DELETED_MESSAGE,
      type: 'text',
    });

    for (const item of ownedItems) {
      if (OPEN_ITEM_STATUSES.includes(item.status)) {
        await trx('items').where({ id: item.id }).update({ status: 'removed' });
        await trx('item_status_history').insert({
          item_id: item.id,
          from_status: item.status,
          to_status: 'removed',
          actor_id: userId,
          note: 'Account deleted',
        });
      }
    }
    if (itemIds.length) await trx('item_images').whereIn('item_id', itemIds).del();
    await trx('notifications').where({ user_id: userId }).del();
    await trx('notification_preferences').where({ user_id: userId }).del();
    if (itemIds.length) {
      await trx('matches').where((query) => query.whereIn('lost_item_id', itemIds).orWhereIn('found_item_id', itemIds)).del();
    }

    for (const itemId of affectedItemIds) {
      const item = await trx('items').where({ id: itemId }).forUpdate().first('id', 'status');
      if (!item || !['claim_pending', 'handover_pending'].includes(item.status)) continue;
      const remaining = await trx('claims')
        .where({ item_id: itemId })
        .whereIn('status', ACTIVE_CLAIM_STATUSES)
        .first('id');
      if (!remaining) {
        await trx('items').where({ id: itemId }).update({ status: 'active' });
        await trx('item_status_history').insert({
          item_id: itemId,
          from_status: item.status,
          to_status: 'active',
          actor_id: userId,
          note: 'Claim cancelled after account deletion',
        });
      }
    }

    await trx('email_tokens').where({ user_id: userId }).del();
    await trx('refresh_tokens').where({ user_id: userId }).del();
    await trx('users').where({ id: userId }).update({
      alias: `Deleted-${userId.slice(0, 11)}`,
      email: `deleted+${userId}@example.invalid`,
      password_hash: replacementHash,
      full_name: null,
      phone: null,
      email_verified_at: null,
      trust_score: 0,
      status: 'deleted',
    });
    await trx('audit_logs').where({ actor_id: userId }).update({ ip: null, meta_json: null });
    await trx('audit_logs').insert({
      actor_id: userId,
      action: 'account.deleted',
      entity: 'user',
      entity_id: userId,
      ip: null,
      meta_json: JSON.stringify({
        active_items_removed: ownedItems.filter((item) => OPEN_ITEM_STATUSES.includes(item.status)).length,
      }),
    });
  });

  const root = path.resolve(env.UPLOAD_ROOT);
  const paths = filesToRemove
    .flatMap((image) => [
      image.path_private && path.join(dirs.private, path.basename(image.path_private)),
      image.path_public && path.join(dirs.public, path.basename(image.path_public)),
    ])
    .filter(Boolean);
  try {
    await Promise.all(paths.map(async (file) => {
      const resolved = path.resolve(file);
      if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error('Stored image path is outside the configured upload directory.');
      try {
        await fs.unlink(resolved);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }));
  } catch (error) {
    logger.error({ err: error.message, user_id: userId }, 'account deleted but stored image cleanup failed');
    throw new AppError(
      500,
      'ACCOUNT_DELETE_CLEANUP_FAILED',
      'The account was anonymized, but stored images could not all be removed. Contact support.',
    );
  }
}

module.exports = { removeAccount };
