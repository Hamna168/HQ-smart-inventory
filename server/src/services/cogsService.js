import InventoryLedger from '../models/InventoryLedger.js';

/**
 * Enterprise FIFO (First-In, First-Out) Inventory Cost Valuation Engine
 *
 * Implements SRS FR-3.1 & FR-5.4:
 * Real historical FIFO lot consumption without rounding discrepancies.
 *
 * @param {Object} params
 * @param {string|mongoose.Types.ObjectId} params.organizationId
 * @param {string|mongoose.Types.ObjectId} params.warehouseId
 * @param {string} params.variantSku
 * @param {number} params.quantityToDispatch
 * @param {number} [params.fallbackCost=0] Catalog cost price fallback if receipts are exhausted
 * @param {mongoose.ClientSession} [params.session]
 * @returns {Promise<{ unitCost: number, totalCogs: number, layers: Array }>}
 */
export async function calculateFifoCogs({
  organizationId,
  warehouseId,
  variantSku,
  quantityToDispatch,
  fallbackCost = 0,
  session = null,
}) {
  if (quantityToDispatch <= 0) {
    return { unitCost: fallbackCost, totalCogs: 0, layers: [] };
  }

  // 1. Calculate cumulative historical quantity already consumed/dispatched
  const priorOutQuery = InventoryLedger.aggregate([
    {
      $match: {
        organizationId,
        warehouseId,
        variantSku,
        transactionType: { $in: ['SALES_SHIPMENT', 'TRANSFER_OUT', 'SUPPLIER_RETURN'] },
      },
    },
    {
      $group: {
        _id: null,
        totalConsumed: { $sum: { $abs: '$quantityChange' } },
      },
    },
  ]);
  if (session) priorOutQuery.session(session);
  const outResult = await priorOutQuery.exec();
  let unitsToSkip = outResult.length > 0 ? Number(outResult[0].totalConsumed) || 0 : 0;

  // 2. Retrieve all purchase receipt batches in strict chronological order (Earliest in = First out)
  const receiptsQuery = InventoryLedger.find({
    organizationId,
    warehouseId,
    variantSku,
    transactionType: 'PURCHASE_RECEIPT',
    quantityChange: { $gt: 0 },
  })
    .sort({ createdAt: 1, _id: 1 });
  if (session) receiptsQuery.session(session);
  const purchaseReceipts = await receiptsQuery.exec();

  let remainingToDispatch = quantityToDispatch;
  let totalCost = 0;
  const layers = [];

  for (const receipt of purchaseReceipts) {
    const receiptQty = receipt.quantityChange;
    const receiptCost = receipt.unitCost > 0 ? receipt.unitCost : fallbackCost;

    if (unitsToSkip >= receiptQty) {
      // This entire historical batch was already consumed by prior orders
      unitsToSkip -= receiptQty;
      continue;
    }

    // Available quantity in this batch layer
    const availableInLayer = receiptQty - unitsToSkip;
    unitsToSkip = 0; // Past skipped batches

    const takeQty = Math.min(availableInLayer, remainingToDispatch);
    const layerCost = takeQty * receiptCost;
    totalCost += layerCost;
    remainingToDispatch -= takeQty;

    layers.push({
      receiptId: receipt._id,
      batchNumber: receipt.batchNumber || 'DEFAULT',
      quantity: takeQty,
      unitCost: receiptCost,
      subtotal: layerCost,
    });

    if (remainingToDispatch <= 0) break;
  }

  // If order exceeds documented purchase receipts (e.g. initial demo stock or untracked balance),
  // price the remainder at fallback catalog cost
  if (remainingToDispatch > 0) {
    const unlayeredCost = remainingToDispatch * fallbackCost;
    totalCost += unlayeredCost;
    layers.push({
      receiptId: null,
      batchNumber: 'DEFAULT',
      quantity: remainingToDispatch,
      unitCost: fallbackCost,
      subtotal: unlayeredCost,
    });
  }

  const effectiveUnitCost = quantityToDispatch > 0 ? (totalCost / quantityToDispatch) : fallbackCost;

  return {
    unitCost: Math.round(effectiveUnitCost * 100) / 100,
    totalCogs: Math.round(totalCost * 100) / 100,
    layers,
  };
}
