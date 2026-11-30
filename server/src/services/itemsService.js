const { v4: uuid } = require('uuid');
const { db } = require('../db/knex');
const C = require('../config/constants');
const itemsRepo = require('../repositories/itemsRepository');
const questionsRepo = require('../repositories/questionsRepository');
const imagesRepo = require('../repositories/imagesRepository');
const categoriesRepo = require('../repositories/categoriesRepository');
const historyRepo = require('../repositories/historyRepository');
const { transitionItem } = require('./itemStatus');
const { addImage, privatePathFor } = require('./imageService');
const { fuzzLocation } = require('../utils/fuzz');
const { encrypt, decrypt } = require('../utils/crypto');
const { revealedIn } = require('./questionQuality');
const auditRepo = require('../repositories/auditRepository');
const { publicItem } = require('../serializers/publicItem');
const { ownerItem } = require('../serializers/ownerItem');
const { hydratePublic } = require('./itemViews');
const matching = require('./matchingService');
const { badRequest, notFound, forbidden, conflict } = require('../utils/errors');

const DAY = 24 * 3600 * 1000;
const isPrivileged = (viewer, row) => Boolean(viewer && (viewer.id === row.user_id || viewer.role === 'admin'));

async function createItem(user, input) {
  const category = await categoriesRepo.findById(input.category_id);
  if (!category) throw badRequest('Unknown category.', 'INVALID_CATEGORY');

  // Privacy rules are decided HERE from the category, never from the client.
  const sensitive = Boolean(category.is_sensitive);
  if (!sensitive && input.doc_subtype !== undefined) {
    throw badRequest('Document subtype only applies to sensitive items.', 'INVALID_DOC_SUBTYPE');
  }
  let title = input.title;
  let description = input.public_description;
  let notes = input.private_notes || '';
  if (sensitive) {
    notes = [`Original title: ${input.title}`, `Original description: ${input.public_description}`, notes]
      .filter(Boolean)
      .join('\n')
      .slice(0, 2000);
    title = C.SENSITIVE_TITLE;
    description = C.SENSITIVE_DESCRIPTION;
  }

  const fuzzed = fuzzLocation(input.location.lat, input.location.lng, C.PUBLIC_RADIUS_M);
  const id = uuid();
  const expiryDays = input.type === 'found' ? C.FOUND_EXPIRY_DAYS : C.LOST_EXPIRY_DAYS;

  await db.transaction(async (trx) => {
    await itemsRepo.insertItem(trx, {
      id,
      type: input.type,
      user_id: user.id,
      category_id: category.id,
      title,
      public_description: description,
      private_notes_enc: notes ? encrypt(notes) : null,
      color: sensitive ? null : input.color || null,
      brand: sensitive ? null : input.brand || null,
      event_at: input.event_at,
      lat: input.location.lat,
      lng: input.location.lng,
      exact_lat: input.location.lat,
      exact_lng: input.location.lng,
      public_lat: fuzzed.lat,
      public_lng: fuzzed.lng,
      public_radius_m: C.PUBLIC_RADIUS_M,
      address_hint: input.address_hint || null,
      is_sensitive: sensitive ? 1 : 0,
      doc_subtype: sensitive ? input.doc_subtype || null : null,
      status: 'draft',
      holding_type: input.type === 'found' ? input.holding_type || 'with_finder' : null,
      expires_at: new Date(Date.now() + expiryDays * DAY),
    });
    await questionsRepo.insertMany(
      trx,
      input.questions.map((q, i) => ({
        id: uuid(),
        item_id: id,
        question: q.question,
        answer_type: q.answer_type,
        expected_answer_enc: q.expected_answer ? encrypt(q.expected_answer) : null,
        choices_json: q.choices ? JSON.stringify(q.choices) : null,
        weight: 1,
        position: i + 1,
      })),
    );
    await transitionItem(trx, id, 'active', user, 'Report created');
  });

  matching.schedule(id); // after commit, in the background; a failure here never affects the response (Phase 8)
  return getItemForViewer(id, user);
}

async function getItemForViewer(id, viewer) {
  const owned = await itemsRepo.findOwnerId(id);
  if (!owned) throw notFound('Item not found.');

  if (isPrivileged(viewer, owned)) {
    const row = await itemsRepo.findOwnerRow(id);
    const [questions, images, history] = await Promise.all([
      questionsRepo.listForItem(id),
      imagesRepo.listForItem(id),
      historyRepo.listForItem(id),
    ]);
    return ownerItem(row, { questions, images, history });
  }

  if (!C.PUBLIC_STATUSES.includes(owned.status)) throw notFound('Item not found.'); // hide drafts/removed/etc.
  const row = await itemsRepo.findPublicRow(id);
  const [photos, counts] = await Promise.all([imagesRepo.listPublicForItems([id]), questionsRepo.countForItems([id])]);
  return publicItem(row, { photos, questionCount: counts.get(id) || 0 });
}

async function searchItems(q) {
  const statuses = q.status ? [q.status] : C.PUBLIC_STATUSES;
  const { rows, total } = await itemsRepo.search({ ...q, statuses });
  return {
    items: await hydratePublic(rows),
    page: q.page,
    limit: q.limit,
    total,
    has_more: q.page * q.limit < total,
  };
}

async function mapPoints(q) {
  const rows = await itemsRepo.mapPoints({
    bbox: q.bbox,
    type: q.type,
    category: q.category,
    statuses: C.PUBLIC_STATUSES,
    limit: C.MAP_MAX_POINTS,
  });
  const truncated = rows.length > C.MAP_MAX_POINTS;
  return {
    truncated,
    points: rows.slice(0, C.MAP_MAX_POINTS).map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      category_id: r.category_id,
      lat: Number(r.public_lat),
      lng: Number(r.public_lng),
      radius_m: Number(r.public_radius_m),
      event_at: r.event_at,
    })),
  };
}

async function listMine(user) {
  const rows = await itemsRepo.listMine(user.id);
  return hydratePublic(rows);
}

async function ownedItemOr404(id, user) {
  const item = await itemsRepo.findOwnerId(id);
  if (!item) throw notFound('Item not found.');
  if (item.user_id !== user.id) throw forbidden('You do not own this item.');
  return item;
}

async function uploadImage(id, user, file, isPublic) {
  const item = await ownedItemOr404(id, user);
  return addImage({ item, user, file, isPublic });
}

async function getPrivateImagePath(id, imageId, viewer) {
  const item = await itemsRepo.findOwnerId(id);
  if (!item) throw notFound('Item not found.');
  if (!isPrivileged(viewer, item)) throw forbidden('Only the owner can view private photos.');
  const image = await imagesRepo.findForItem(id, imageId);
  if (!image) throw notFound('Image not found.');
  return privatePathFor(image);
}

async function closeItem(id, user, note = 'Closed by owner') {
  await ownedItemOr404(id, user);
  await db.transaction((trx) => transitionItem(trx, id, 'closed', user, note));
  return getItemForViewer(id, user);
}

/**
 * Owner edit (guide 8: PATCH /items/:id). Allowed only while the report is `active` (no claim in flight, so nobody is
 * judged against details that change underneath them). Exact coordinates are re-blurred ONCE, and only if the location
 * changed. Sensitive reports keep their generic public text: title/description/colour/brand cannot be edited.
 */
async function updateItem(id, user, input) {
  await ownedItemOr404(id, user);
  const fields = {};
  let point = null;
  await db.transaction(async (trx) => {
    const row = await itemsRepo.lockForEdit(trx, id);
    if (!row || row.user_id !== user.id) throw notFound('Item not found.');
    if (row.status !== 'active') throw conflict('This report can only be edited while it is open and has no claim in progress.', 'ITEM_NOT_EDITABLE');
    if (row.is_sensitive) {
      for (const k of ['title', 'public_description', 'color', 'brand']) {
        if (input[k] !== undefined) throw badRequest('Public details of identity documents cannot be edited.', 'SENSITIVE_FIELD');
      }
    } else if (input.doc_subtype !== undefined) {
      throw badRequest('Document subtype only applies to sensitive items.', 'INVALID_DOC_SUBTYPE');
    }
    if (input.holding_type !== undefined && row.type !== 'found') throw badRequest('holding_type only applies to found items.', 'VALIDATION_ERROR');

    if (input.title !== undefined) fields.title = input.title;
    if (input.public_description !== undefined) fields.public_description = input.public_description;
    if (input.color !== undefined) fields.color = input.color || null;
    if (input.brand !== undefined) fields.brand = input.brand || null;
    if (input.doc_subtype !== undefined) fields.doc_subtype = input.doc_subtype || null;
    if (input.address_hint !== undefined) fields.address_hint = input.address_hint || null;
    if (input.holding_type !== undefined) fields.holding_type = input.holding_type;
    if (input.private_notes !== undefined) fields.private_notes_enc = input.private_notes ? encrypt(input.private_notes) : null;
    if (input.event_at !== undefined) fields.event_at = input.event_at;

    // The public text must still not give away any verification answer (same rule as on creation).
    if (row.type === 'found' && (input.title !== undefined || input.public_description !== undefined)) {
      const title = fields.title ?? row.title;
      const description = fields.public_description ?? row.public_description;
      for (const q of await questionsRepo.listForItem(id, trx)) {
        if (q.expected_answer_enc && revealedIn(decrypt(q.expected_answer_enc), title, description)) {
          throw badRequest('Your public title/description would reveal a verification answer. Remove it from the public text.', 'REVEALS_ANSWER');
        }
      }
    }
    if (input.location) {
      const fuzzed = fuzzLocation(input.location.lat, input.location.lng, C.PUBLIC_RADIUS_M);
      Object.assign(fields, { exact_lat: input.location.lat, exact_lng: input.location.lng, public_lat: fuzzed.lat, public_lng: fuzzed.lng });
      point = input.location;
    }
    await itemsRepo.updateItem(trx, id, fields, point);
    await auditRepo.add(trx, { actor_id: user.id, action: 'item.updated', entity: 'item', entity_id: id, meta: { fields: Object.keys(input) } });
  });
  matching.schedule(id); // new wording/place/time can create or change matches
  return getItemForViewer(id, user);
}

/** GET /items/:id/owner-view: the full owner DTO, or 404 for everyone else (never confirms an item exists to a non-owner). */
async function getOwnerView(id, user) {
  const owned = await itemsRepo.findOwnerId(id);
  if (!owned || !isPrivileged(user, owned)) throw notFound('Item not found.');
  return getItemForViewer(id, user);
}

module.exports = { updateItem, getOwnerView, createItem, getItemForViewer, searchItems, mapPoints, listMine, uploadImage, getPrivateImagePath, closeItem };
