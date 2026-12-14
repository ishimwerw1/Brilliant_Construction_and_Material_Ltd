const mongoose = require('mongoose');

const settingSchema = new mongoose.Schema(
  {
    companyName: { type: String, default: 'Inventory Management System' },
    slogan: { type: String, default: 'Inventory, Sales & Stock Management' },
    phone: { type: String, default: '' },
    email: { type: String, default: 'info@inventory.local' },
    address: { type: String, default: '' },
    currency: { type: String, default: 'RWF' },
    logoUrl: { type: String, default: '/logo.png' },
    allowBackorders: { type: Boolean, default: false },
    defaultDueDays: { type: Number, default: 30 },
    invoiceFooterNote: { type: String, default: 'Thank you for your business!' }
  },
  { timestamps: true }
);

settingSchema.statics.getSettings = async function () {
  let settings = await this.findOne();
  if (!settings) settings = await this.create({});
  return settings;
};

module.exports = mongoose.model('Setting', settingSchema);
