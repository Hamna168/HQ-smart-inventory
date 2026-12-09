import nodemailer from 'nodemailer';
import { logAudit } from './auditLogger.js';

const isOfflineConfig = process.env.OFFLINE_MODE === 'true' || !process.env.SMTP_USER;

let transporter = null;
if (!isOfflineConfig && process.env.SMTP_HOST) {
  try {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  } catch (err) {
    console.warn('[Mailer Warning]: SMTP transport initialization failed, falling back to offline logging:', err.message);
  }
}

// In-memory queue for offline alert dispatch if SMTP is unavailable
const offlineAlertQueue = [];

export function isMailerConfigured() {
  return Boolean(transporter && !isOfflineConfig);
}

export function getOfflineAlertsQueue() {
  return [...offlineAlertQueue];
}

/**
 * Dispatch low-stock alert without ever blocking core inventory or sales operations.
 * If offline or SMTP is unreachable, queues the alert and records it in the audit log.
 */
export async function sendLowStockAlert(product, managerEmail, req = null) {
  const alertRecord = {
    timestamp: new Date(),
    productId: product._id || product.id,
    productName: product.name,
    sku: product.sku,
    currentStock: product.stockQuantity,
    minThreshold: product.minStockThreshold,
    recipientEmail: managerEmail || 'admin@hq.com',
    status: 'QUEUED_LOCAL',
  };

  // If in offline mode or transporter is not configured, record in local audit trail and return
  if (!transporter || isOfflineConfig) {
    offlineAlertQueue.push(alertRecord);
    if (offlineAlertQueue.length > 100) offlineAlertQueue.shift(); // Bound memory queue

    console.log(`[Offline Alert]: Low-stock notice recorded locally for ${product.name} (${product.sku}). (Offline mode active, external email skipped).`);
    
    if (req) {
      await logAudit({
        req,
        action: 'LOW_STOCK_ALERT_QUEUED',
        entityType: 'Product',
        entityId: alertRecord.productId,
        summary: `Low-stock alert queued locally for ${product.name} (Stock: ${product.stockQuantity}, Min: ${product.minStockThreshold})`,
      }).catch(() => {});
    }
    return;
  }

  const mailOptions = {
    from: '"HQ Smart Inventory" <alerts@hqinventory.com>',
    to: managerEmail,
    subject: `🚨 CRITICAL LOW STOCK: ${product.name} (${product.sku})`,
    html: `
      <div style="font-family: sans-serif; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #dc2626;">Low Stock Alert Warning</h2>
        <p>The following product has reached a critical stock level and needs immediate reordering:</p>
        <ul>
          <li><strong>Product:</strong> ${product.name}</li>
          <li><strong>SKU:</strong> ${product.sku}</li>
          <li><strong>Current Stock:</strong> <span style="color: #dc2626; font-weight: bold;">${product.stockQuantity}</span></li>
          <li><strong>Min Threshold:</strong> ${product.minStockThreshold}</li>
        </ul>
        <p>Please log in to your HQ Smart Inventory portal to place a supplier purchase order.</p>
      </div>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log(`Low stock email alert sent to ${managerEmail}`);
  } catch (err) {
    console.warn(`[Mailer Network Failure]: Could not reach SMTP host (${err.message}). Storing alert in local queue.`);
    alertRecord.status = 'FAILED_NETWORK';
    offlineAlertQueue.push(alertRecord);
  }
}

/**
 * Send password reset email when SMTP is configured, or log safely in dev/offline mode.
 */
export async function sendPasswordResetEmail({ email, name, resetUrl, token }) {
  if (!transporter || isOfflineConfig) {
    console.log(`[Password Reset (Offline/Dev)]: Reset requested for ${email}. Token: ${token}`);
    return { sent: false, queuedLocally: true };
  }

  const mailOptions = {
    from: process.env.SMTP_FROM || '"HQ Smart Inventory" <noreply@hqinventory.com>',
    to: email,
    subject: 'Reset Your HQ Smart Inventory Password',
    html: `
      <div style="font-family: sans-serif; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px; max-width: 520px;">
        <h2 style="color: #0f172a; margin-top: 0;">Password Reset Request</h2>
        <p>Hello ${name || 'User'},</p>
        <p>Use the reset token or link below within <strong>30 minutes</strong> to set a new password:</p>
        <p style="padding: 12px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; font-family: monospace; word-break: break-all;">
          ${token}
        </p>
        ${resetUrl ? `<p><a href="${resetUrl}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-weight:bold;">Reset Password</a></p>` : ''}
        <p style="font-size: 12px; color: #64748b;">If you did not request this, you can safely ignore this message.</p>
      </div>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    return { sent: true };
  } catch (err) {
    console.warn(`[Mailer Failure]: Password reset email failed (${err.message}).`);
    return { sent: false, error: err.message };
  }
}
