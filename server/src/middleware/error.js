const { ZodError } = require('zod');
const multer = require('multer');
const logger = require('../utils/logger');
const { AppError } = require('../utils/errors');

const body = (code, message, details) => ({ error: { code, message, ...(details ? { details } : {}) } });

function notFoundHandler(req, res) {
  res.status(404).json(body('NOT_FOUND', 'Route not found.'));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return res.status(400).json(body('VALIDATION_ERROR', 'Invalid request.', details));
  }
  if (err instanceof AppError) {
    return res.status(err.status).json(body(err.code, err.message, err.details));
  }
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    return res
      .status(tooBig ? 413 : 400)
      .json(body(tooBig ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR', tooBig ? 'Image is too large (max 5 MB).' : 'Upload failed.'));
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json(body('INVALID_JSON', 'Request body is not valid JSON.'));
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json(body('PAYLOAD_TOO_LARGE', 'Request body is too large.'));
  }
  if (err && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json(body(err.status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', 'Request could not be processed.'));
  }
  // Unknown error: log details server-side, never leak them to the client.
  logger.error({ err, method: req.method, path: req.path }, 'Unhandled error');
  return res.status(500).json(body('INTERNAL_SERVER_ERROR', 'Something went wrong.'));
}

module.exports = { errorHandler, notFoundHandler };
