const multer = require('multer');
const { MAX_UPLOAD_BYTES } = require('../config/constants');
const { badRequest } = require('../utils/errors');

// Memory storage: nothing touches disk until sharp has decoded + re-encoded the image.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 },
  fileFilter(_req, file, cb) {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return cb(null, true);
    return cb(badRequest('Only JPEG, PNG or WebP images are allowed.', 'UNSUPPORTED_MEDIA'));
  },
});

module.exports = { uploadSingleImage: upload.single('image') };
