const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { v4: uuid } = require('uuid');
const { env } = require('../config/env');
const C = require('../config/constants');
const images = require('../repositories/imagesRepository');
const { badRequest, forbidden } = require('../utils/errors');
const matching = require('./matchingService');

const dirs = {
  public: path.join(env.UPLOAD_ROOT, 'public'),
  private: path.join(env.UPLOAD_ROOT, 'private'),
};
const ALLOWED_FORMATS = ['jpeg', 'png', 'webp'];

/** 64-bit difference hash (hex). Similar pictures differ in only a few bits (Phase 8 matching). */
async function dHash(buffer) {
  const { data, info } = await sharp(buffer)
    .removeAlpha()
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const a = data[(y * 9 + x) * info.channels];
      const b = data[(y * 9 + x + 1) * info.channels];
      bits += a > b ? '1' : '0';
    }
  }
  return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
}

/**
 * Validates by decoding (magic-byte check, not the client's MIME type), auto-orients, strips ALL
 * metadata (EXIF/GPS/device), caps size at 1280px and re-encodes to WebP.
 */
async function sanitize(buffer) {
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
  } catch {
    throw badRequest('That file is not a valid image.', 'INVALID_IMAGE');
  }
  if (!ALLOWED_FORMATS.includes(meta.format)) throw badRequest('Only JPEG, PNG or WebP images are allowed.', 'INVALID_IMAGE');
  // sharp drops metadata on output unless withMetadata()/keepMetadata() is called.
  return sharp(buffer, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: C.MAX_IMAGE_EDGE_PX, height: C.MAX_IMAGE_EDGE_PX, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
}

async function addImage({ item, user, file, isPublic }) {
  if (item.user_id !== user.id) throw forbidden('Only the owner can add photos.');
  if (!file) throw badRequest('No image uploaded (field name "image").', 'NO_FILE');
  if ((await images.count(item.id)) >= C.MAX_IMAGES_PER_ITEM) {
    throw badRequest(`An item can have at most ${C.MAX_IMAGES_PER_ITEM} photos.`, 'TOO_MANY_IMAGES');
  }
  const clean = await sanitize(file.buffer);
  const phash = await dHash(clean);

  // Sensitive items never get public photos, whatever the client asks for.
  const makePublic = Boolean(isPublic) && !item.is_sensitive;
  const id = uuid();
  const privateName = `${uuid()}.webp`;
  const publicName = makePublic ? `${uuid()}.webp` : null;

  await fs.mkdir(dirs.private, { recursive: true });
  await fs.writeFile(path.join(dirs.private, privateName), clean, { flag: 'wx' });
  if (publicName) {
    await fs.mkdir(dirs.public, { recursive: true });
    await fs.writeFile(path.join(dirs.public, publicName), clean, { flag: 'wx' });
  }
  await images.insert({
    id,
    item_id: item.id,
    path_public: publicName,
    path_private: privateName,
    is_public: makePublic ? 1 : 0,
    phash,
  });
  // A new picture can change a match score, but only where the picture is used: a lost item's own photos, or a
  // found item's PUBLIC photos. A private photo of a found item never takes part in matching (Decision 61).
  if (item.type === 'lost' || makePublic) matching.schedule(item.id);
  return { id, is_public: makePublic, phash };
}

function privatePathFor(image) {
  const full = path.resolve(dirs.private, path.basename(image.path_private)); // basename => no traversal
  return full;
}

module.exports = { addImage, sanitize, dHash, privatePathFor, dirs };
