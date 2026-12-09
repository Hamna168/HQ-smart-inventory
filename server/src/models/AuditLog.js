import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema({
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  performedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true,
  },
  userName: { type: String, default: 'System' },
  userEmail: { type: String, default: '' },
  action: {
    type: String,
    required: true,
    index: true,
  },
  entityType: {
    type: String,
    index: true,
  },
  targetEntity: {
    type: String,
    index: true,
  },
  entityId: {
    type: mongoose.Schema.Types.Mixed,
    index: true,
  },
  summary: {
    type: String,
    default: '',
  },
  previousValue: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  newValue: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  changes: {
    before: { type: mongoose.Schema.Types.Mixed, default: null },
    after: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  timestamp: {
    type: Date,
    default: Date.now,
  },
  ipAddress: { type: String, default: '' },
  userAgent: { type: String, default: '' },
}, {
  timestamps: { createdAt: true, updatedAt: false }, // Immutable: createdAt only
});

// Bi-directional synchronization for SRS compliance & backward compatibility
auditLogSchema.pre('save', function () {
  if (this.organization && !this.organizationId) this.organizationId = this.organization;
  if (this.organizationId && !this.organization) this.organization = this.organizationId;

  if (this.performedBy && !this.userId) this.userId = this.performedBy;
  if (this.userId && !this.performedBy) this.performedBy = this.userId;

  if (this.entityType && !this.targetEntity) this.targetEntity = this.entityType;
  if (this.targetEntity && !this.entityType) this.entityType = this.targetEntity;

  if (this.changes?.before !== undefined && this.previousValue === null) this.previousValue = this.changes.before;
  if (this.previousValue !== null && (!this.changes || this.changes.before === null)) {
    this.changes = this.changes || {};
    this.changes.before = this.previousValue;
  }

  if (this.changes?.after !== undefined && this.newValue === null) this.newValue = this.changes.after;
  if (this.newValue !== null && (!this.changes || this.changes.after === null)) {
    this.changes = this.changes || {};
    this.changes.after = this.newValue;
  }

  if (!this.timestamp && this.createdAt) {
    this.timestamp = this.createdAt;
  }
});

// Guard against tampering: Block updates and deletes
const disallowMutation = function (next) {
  next(new Error('AuditLog records are strictly immutable and cannot be updated or deleted.'));
};

auditLogSchema.pre('updateOne', disallowMutation);
auditLogSchema.pre('updateMany', disallowMutation);
auditLogSchema.pre('findOneAndUpdate', disallowMutation);
auditLogSchema.pre('deleteOne', disallowMutation);
auditLogSchema.pre('deleteMany', disallowMutation);
auditLogSchema.pre('findOneAndDelete', disallowMutation);

// Compound indexes for fast audit log queries
auditLogSchema.index({ organization: 1, createdAt: -1 });
auditLogSchema.index({ organizationId: 1, createdAt: -1 });
auditLogSchema.index({ targetEntity: 1, entityId: 1, createdAt: -1 });
auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

export default mongoose.model('AuditLog', auditLogSchema);
