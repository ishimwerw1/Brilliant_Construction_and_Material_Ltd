const mongoose = require('mongoose');

const taxCategorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    description: { type: String, trim: true, default: '' },
    isDefault: { type: Boolean, default: false },
    isSystem: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

taxCategorySchema.index({ isActive: 1 });

module.exports = mongoose.model('TaxCategory', taxCategorySchema);
