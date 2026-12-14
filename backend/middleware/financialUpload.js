const multer = require('multer');
const ApiError = require('../utils/ApiError');

const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];

/**
 * Financial EBM invoice documents. Files are kept in memory only long enough for
 * invoiceExtractionService to preserve the original on disk and read it.
 */
const financialUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_TYPES.includes(file.mimetype)) {
      return cb(new ApiError(400, 'Only PDF, JPG, JPEG or PNG invoice documents are allowed.'));
    }
    cb(null, true);
  }
});

module.exports = financialUpload;
