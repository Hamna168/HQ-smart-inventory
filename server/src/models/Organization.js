import mongoose from 'mongoose';

const organizationSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  currency: { type: String, default: 'PKR', uppercase: true, trim: true },
  taxRate: { type: Number, default: 0, min: 0 },
  ntn: { type: String, trim: true, default: '' },
  strn: { type: String, trim: true, default: '' },
  contactEmail: { type: String, trim: true, lowercase: true },
  phone: { type: String, trim: true },
  logoUrl: { type: String, trim: true, default: '' },
  address: {
    street: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    postalCode: { type: String, default: '' },
    country: { type: String, default: '' },
  },
  settings: {
    defaultPaymentTermsDays: { type: Number, default: 30, min: 0 },
    allowExceedCreditLimit: { type: Boolean, default: false },
    enforceStrictCreditHold: { type: Boolean, default: true },
  },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

export default mongoose.model('Organization', organizationSchema);
