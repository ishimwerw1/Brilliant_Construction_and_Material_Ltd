/**
 * Defensive input sanitization for MongoDB/Mongoose.
 *
 * Rejects request keys containing NoSQL operator prefixes ($) or dotted paths,
 * which are common vectors for operator injection in JSON APIs. Normal nested
 * objects (used throughout the existing business modules) remain untouched.
 */
const ApiError = require('../utils/ApiError');

const unsafeKey = (key) => key.startsWith('$') || key.includes('.');

const scan = (value, path = 'body') => {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scan(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof Buffer)) {
    for (const key of Object.keys(value)) {
      if (unsafeKey(key)) {
        throw new ApiError(400, `Unsafe field name at ${path}: ${key}`);
      }
      scan(value[key], `${path}.${key}`);
    }
  }
};

const sanitize = (req, _res, next) => {
  try {
    scan(req.body, 'body');
    scan(req.query, 'query');
    scan(req.params, 'params');
    next();
  } catch (err) {
    next(err);
  }
};

module.exports = { sanitize };
