import AuditLog from '../models/AuditLog.js';

/**
 * Centrally records an immutable audit log entry.
 * Safely extracts request contextual data (user, org, IP, agent) if req is provided.
 */
export async function logAudit({
  req,
  organizationId,
  performedBy,
  userId,
  userName,
  userEmail,
  action,
  entityType,
  targetEntity,
  entityId,
  summary,
  changes,
  previousValue,
  newValue,
  metadata = {},
}) {
  try {
    const ipAddress = req
      ? (req.headers['x-forwarded-for']?.toString().split(',')[0].trim() || req.ip || req.socket?.remoteAddress || '')
      : '';
    const userAgent = req?.headers ? req.headers['user-agent'] || '' : '';

    const effectiveOrg = organizationId || req?.user?.organizationId || null;
    const effectiveUser = userId || performedBy || req?.user?.id || null;
    const effectiveUserName = userName || req?.user?.name || 'System';
    const effectiveUserEmail = userEmail || req?.user?.email || '';
    const effectiveTarget = targetEntity || entityType || 'System';
    const effectivePrev = previousValue !== undefined ? previousValue : (changes?.before ?? null);
    const effectiveNew = newValue !== undefined ? newValue : (changes?.after ?? null);

    const entry = new AuditLog({
      organization: effectiveOrg,
      organizationId: effectiveOrg,
      performedBy: effectiveUser,
      userId: effectiveUser,
      userName: effectiveUserName,
      userEmail: effectiveUserEmail,
      action,
      entityType: effectiveTarget,
      targetEntity: effectiveTarget,
      entityId,
      summary: summary || `${action} on ${effectiveTarget}`,
      previousValue: effectivePrev,
      newValue: effectiveNew,
      changes: changes || { before: effectivePrev, after: effectiveNew },
      metadata,
      ipAddress,
      userAgent,
      timestamp: new Date(),
    });

    await entry.save();
    return entry;
  } catch (err) {
    console.error('AuditLog writing failed:', err.message);
    return null;
  }
}

export default { logAudit };
