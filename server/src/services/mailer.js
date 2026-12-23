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
    console.warn('[Mailer Warning]: SMTP transport initialization failed:', err.message);
  }
}

const offlineAlertQueue = [];

export function isMailerConfigured() {
  return Boolean(
    process.env.RESEND_API_KEY ||
    process.env.BREVO_API_KEY ||
    (transporter && !isOfflineConfig)
  );
}

export function getOfflineAlertsQueue() {
  return [...offlineAlertQueue];
}

/**
 * Sends an email via HTTP API (Resend or Brevo) — works reliably on Render free tier
 * where outbound SMTP ports 25/465/587 are blocked.
 */
async function sendViaHttpApi({ to, subject, html, from }) {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  const defaultFrom = (process.env.EMAIL_FROM || process.env.SMTP_FROM || 'HQ Smart Inventory <onboarding@resend.dev>').trim();
  const sender = from || defaultFrom;

  if (resendKey) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: sender,
        to: [to],
        subject,
        html,
      }),
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(`Resend API error (HTTP ${resp.status}): ${body?.message || JSON.stringify(body)}`);
    }
    return { provider: 'RESEND', id: body?.id };
  }

  if (brevoKey) {
    const emailMatch = sender.match(/<([^>]+)>/);
    const senderEmail = emailMatch ? emailMatch[1] : sender;
    const senderName = emailMatch ? sender.replace(/<[^>]+>/, '').trim() : 'HQ Smart Inventory';

    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName || 'HQ Smart Inventory', email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(`Brevo API error (HTTP ${resp.status}): ${body?.message || JSON.stringify(body)}`);
    }
    return { provider: 'BREVO', id: body?.messageId };
  }

  return null;
}

/**
 * Dispatch low-stock alert without ever blocking core inventory or sales operations.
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

  if (!isMailerConfigured()) {
    offlineAlertQueue.push(alertRecord);
    if (offlineAlertQueue.length > 100) offlineAlertQueue.shift();

    console.log(`[Offline Alert]: Low-stock notice recorded locally for ${product.name} (${product.sku}).`);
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

  const subject = `LOW STOCK ALERT: ${product.name} (${product.sku})`;
  const html = `
    <div style="font-family: sans-serif; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
      <h2 style="color: #dc2626;">Low Stock Alert Warning</h2>
      <p>The following product has reached a critical stock level and needs reordering:</p>
      <ul>
        <li><strong>Product:</strong> ${product.name}</li>
        <li><strong>SKU:</strong> ${product.sku}</li>
        <li><strong>Current Stock:</strong> <span style="color: #dc2626; font-weight: bold;">${product.stockQuantity}</span></li>
        <li><strong>Min Threshold:</strong> ${product.minStockThreshold}</li>
      </ul>
      <p>Please log in to your portal to place a supplier purchase order.</p>
    </div>
  `;

  try {
    const httpResult = await sendViaHttpApi({ to: managerEmail, subject, html });
    if (httpResult) {
      console.log(`[Mailer] Low-stock email sent via ${httpResult.provider} to ${managerEmail}`);
      return;
    }
    await transporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.SMTP_FROM || '"HQ Smart Inventory" <alerts@hqinventory.com>',
      to: managerEmail,
      subject,
      html,
    });
    console.log(`[Mailer] Low-stock email sent via SMTP to ${managerEmail}`);
  } catch (err) {
    console.error(`[Mailer Failure]: Low-stock email failed for ${managerEmail}:`, err.message);
    alertRecord.status = 'FAILED_NETWORK';
    offlineAlertQueue.push(alertRecord);
  }
}

/**
 * Send password reset email via HTTP API (Resend/Brevo) or SMTP fallback.
 * Never silently swallows provider errors — always logs server-side with console.error.
 */
export async function sendPasswordResetEmail({ email, name, resetUrl, token }) {
  const subject = 'Reset Your HQ Smart Inventory Password';
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px; border: 1px solid #e2e8f0; border-radius: 10px; max-width: 540px; margin: 0 auto;">
      <h2 style="color: #0f172a; margin-top: 0;">Password Reset Request</h2>
      <p style="color: #334155; font-size: 14px;">Hello ${name || 'User'},</p>
      <p style="color: #334155; font-size: 14px;">We received a request to reset your password. Click the button below within <strong>30 minutes</strong> to choose a new password:</p>
      <p style="margin: 24px 0;">
        <a href="${resetUrl}" style="display:inline-block;padding:12px 22px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">Reset Password</a>
      </p>
      <p style="color: #64748b; font-size: 12px; word-break: break-all;">Or copy this link into your browser:<br/>${resetUrl}</p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
      <p style="font-size: 12px; color: #94a3b8; margin: 0;">If you did not request a password reset, you can safely ignore this email.</p>
    </div>
  `;

  try {
    const httpResult = await sendViaHttpApi({ to: email, subject, html });
    if (httpResult) {
      console.log(`[Mailer] Password reset email dispatched via ${httpResult.provider} to ${email} (id: ${httpResult.id || 'n/a'})`);
      return { sent: true, provider: httpResult.provider };
    }

    if (transporter && !isOfflineConfig) {
      await transporter.sendMail({
        from: process.env.EMAIL_FROM || process.env.SMTP_FROM || '"HQ Smart Inventory" <noreply@hqinventory.com>',
        to: email,
        subject,
        html,
      });
      console.log(`[Mailer] Password reset email dispatched via SMTP to ${email}`);
      return { sent: true, provider: 'SMTP' };
    }

    console.error(`[Mailer Not Configured]: Cannot send password reset email to ${email}. Set RESEND_API_KEY (or BREVO_API_KEY) and EMAIL_FROM in Render Environment.`);
    return { sent: false, error: 'Email provider not configured' };
  } catch (err) {
    console.error(`[Mailer Failure]: Password reset email failed for ${email}:`, err.message);
    return { sent: false, error: err.message };
  }
}
