import Organization from '../models/Organization.js';

let cachedDefaultOrg = null;

export async function getDefaultOrganization() {
  if (cachedDefaultOrg) return cachedDefaultOrg;

  let org = await Organization.findOne({ isActive: true }).sort({ createdAt: 1 });
  if (!org) {
    org = await Organization.create({
      name: 'Enterprise B2B Distribution',
      code: 'HQ-MAIN',
      currency: 'PKR',
      taxRate: 0,
      contactEmail: '',
      phone: '',
      address: {
        street: '',
        city: '',
        state: '',
        postalCode: '',
        country: '',
      },
      settings: {
        defaultPaymentTermsDays: 30,
        allowExceedCreditLimit: false,
        enforceStrictCreditHold: true,
      },
      isActive: true,
    });
    console.log('Initialized default organization:', org.name, `(${org.code})`);
  }

  cachedDefaultOrg = org;
  return org;
}

export function clearCachedOrganization() {
  cachedDefaultOrg = null;
}
