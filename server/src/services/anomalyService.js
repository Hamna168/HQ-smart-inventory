import InventoryLedger from '../models/InventoryLedger.js';
import RMA from '../models/RMA.js';
import SalesOrder from '../models/SalesOrder.js';
import { logAudit } from './auditLogger.js';

/**
 * Statistical z-score helper (population mean & standard deviation).
 */
export function computeZScores(values = []) {
  if (!Array.isArray(values) || values.length < 3) return values.map(() => 0);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / values.length;
  const stdDev = Math.sqrt(variance);
  if (stdDev === 0) return values.map(() => 0);
  return values.map(v => Number(((v - mean) / stdDev).toFixed(2)));
}

/**
 * Scans recent inventory adjustments, quarantined returns, and dispatch discounts
 * using statistical z-score thresholds and optionally logs high-severity alerts
 * into immutable AuditLog for the OrganizationOwner.
 */
export async function detectOperationalAnomalies(organizationId, { threshold = 2.0, logAlerts = false } = {}) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const anomalies = [];

  const [adjustments, rmas, salesOrders] = await Promise.all([
    InventoryLedger.find({
      organizationId,
      transactionType: 'ADJUSTMENT',
      createdAt: { $gte: since },
    }).sort({ createdAt: -1 }).limit(100).lean(),
    RMA.find({
      organizationId,
      createdAt: { $gte: since },
    }).sort({ createdAt: -1 }).limit(100).lean(),
    SalesOrder.find({
      organizationId,
      createdAt: { $gte: since },
    }).sort({ createdAt: -1 }).limit(100).lean(),
  ]);

  // 1. Unusual inventory adjustments
  if (adjustments.length >= 3) {
    const mags = adjustments.map(a => Math.abs(Number(a.quantityChange) || 0));
    const zScores = computeZScores(mags);
    adjustments.forEach((adj, idx) => {
      if (Math.abs(zScores[idx]) >= threshold) {
        anomalies.push({
          type: 'UNUSUAL_INVENTORY_ADJUSTMENT',
          severity: Math.abs(zScores[idx]) >= 3 ? 'HIGH' : 'MEDIUM',
          zScore: zScores[idx],
          entityType: 'InventoryLedger',
          entityId: adj._id,
          sku: adj.variantSku,
          metricValue: adj.quantityChange,
          detectedAt: new Date(),
          summary: `Unusual adjustment of ${adj.quantityChange} units on SKU ${adj.variantSku} (z-score: ${zScores[idx]}).`,
        });
      }
    });
  }

  // 2. Quarantined return spikes
  if (rmas.length >= 3) {
    const quarantinedQtys = rmas.map(r =>
      (r.items || [])
        .filter(i => i.disposition === 'QUARANTINE')
        .reduce((sum, i) => sum + (Number(i.returnedQuantity) || 0), 0)
    );
    const zScores = computeZScores(quarantinedQtys);
    rmas.forEach((rma, idx) => {
      if (zScores[idx] >= threshold && quarantinedQtys[idx] > 0) {
        anomalies.push({
          type: 'QUARANTINE_RETURN_SPIKE',
          severity: zScores[idx] >= 3 ? 'HIGH' : 'MEDIUM',
          zScore: zScores[idx],
          entityType: 'RMA',
          entityId: rma._id,
          metricValue: quarantinedQtys[idx],
          detectedAt: new Date(),
          summary: `Spike in quarantined returns on ${rma.rmaNumber}: ${quarantinedQtys[idx]} units (z-score: ${zScores[idx]}).`,
        });
      }
    });
  }

  // 3. Abnormal sales order discounts
  if (salesOrders.length >= 3) {
    const discounts = salesOrders.map(so => Number(so.discount || so.discountAmount || 0));
    const zScores = computeZScores(discounts);
    salesOrders.forEach((so, idx) => {
      if (zScores[idx] >= threshold && discounts[idx] > 0) {
        anomalies.push({
          type: 'ABNORMAL_DISPATCH_DISCOUNT',
          severity: zScores[idx] >= 3 ? 'HIGH' : 'MEDIUM',
          zScore: zScores[idx],
          entityType: 'SalesOrder',
          entityId: so._id,
          metricValue: discounts[idx],
          detectedAt: new Date(),
          summary: `Abnormal discount of ${discounts[idx]} on order ${so.orderNumber} (z-score: ${zScores[idx]}).`,
        });
      }
    });
  }

  if (logAlerts && anomalies.length > 0) {
    for (const anomaly of anomalies.slice(0, 10)) {
      await logAudit({
        organizationId,
        userName: 'Anomaly Detection Engine',
        userEmail: 'alerts@platform',
        action: `ANOMALY_${anomaly.type}`,
        entityType: anomaly.entityType,
        entityId: anomaly.entityId,
        summary: anomaly.summary,
        metadata: { severity: anomaly.severity, zScore: anomaly.zScore },
      });
    }
  }

  return {
    threshold,
    totalAnomalies: anomalies.length,
    anomalies,
  };
}
