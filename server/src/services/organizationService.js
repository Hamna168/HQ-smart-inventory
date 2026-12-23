import Organization from '../models/Organization.js';

let cachedDefaultOrg = null;

export async function getDefaultOrganization() {
  if (cachedDefaultOrg) return cachedDefaultOrg;

  let org = await Organization.findOne({ isActive: true }).sort({ createdAt: 1 });
  if (!org) {
    org = await Organization.create({
      name: 'Enterprise B2B Distribution',
      code: 'HQ-MAIN',
      currency: 'USD',
      taxRate: 5.0,
      contactEmail: 'admin@hqinventory.com',
      phone: '+1 (555) 019-2834',
      address: {
        street: '100 Enterprise Way',
        city: 'New York',
        state: 'NY',
        postalCode: '10001',
        country: 'USA',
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
