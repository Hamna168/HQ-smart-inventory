import mongoose from 'mongoose';

/**
 * Enterprise Multi-Tenant Boundary Isolation Helper Module
 * Enforces OWASP ASVS 4.0.3 Level 2 and ISO/IEC 27001 multi-tenant boundary controls.
 */

const IMMUTABLE_TENANT_FIELDS = [
  '_id',
  'organizationId',
  'organization',
  'createdAt',
  'updatedAt',
  '__v',
];

/**
 * Find a single document strictly bounded by tenant organizationId.
 * @param {mongoose.Model} Model
 * @param {string|mongoose.Types.ObjectId} id
 * @param {string|mongoose.Types.ObjectId} organizationId
 * @param {Object} [options]
 * @returns {Promise<mongoose.Document|null>}
 */
export async function findTenantDocument(Model, id, organizationId, options = {}) {
  if (!id || !organizationId) return null;
  if (!mongoose.Types.ObjectId.isValid(id)) return null;

  const query = Model.findOne({
    _id: id,
    organizationId,
    ...(options.filter || {}),
  });

  if (options.session) query.session(options.session);
  if (options.select) query.select(options.select);
  if (options.populate) query.populate(options.populate);

  return query.exec();
}

/**
 * Verify and return a tenant-scoped document, throwing 404/403 if it does not belong to the tenant.
 * @param {mongoose.Model} Model
 * @param {string|mongoose.Types.ObjectId} id
 * @param {string|mongoose.Types.ObjectId} organizationId
 * @param {string} entityName
 * @param {Object} [options]
 * @returns {Promise<mongoose.Document>}
 */
export async function requireTenantDocument(Model, id, organizationId, entityName = 'Record', options = {}) {
  const doc = await findTenantDocument(Model, id, organizationId, options);
  if (!doc) {
    const error = new Error(`${entityName} not found or unauthorized for this organization.`);
    error.status = 404;
    error.code = 'NOT_FOUND_OR_CROSS_TENANT';
    throw error;
  }
  return doc;
}

/**
 * Sanitize an update payload by stripping tenant identity and immutable keys,
 * preventing cross-tenant document reassignment or ownership mutation.
 * @param {Object} body
 * @param {string[]} [allowedFields]
 * @returns {Object}
 */
export function sanitizeTenantUpdate(body, allowedFields = null) {
  if (!body || typeof body !== 'object') return {};

  const sanitized = { ...body };
  for (const field of IMMUTABLE_TENANT_FIELDS) {
    delete sanitized[field];
  }

  if (Array.isArray(allowedFields) && allowedFields.length > 0) {
    const filtered = {};
    for (const key of allowedFields) {
      if (key in sanitized) {
        filtered[key] = sanitized[key];
      }
    }
    return filtered;
  }

  return sanitized;
}
