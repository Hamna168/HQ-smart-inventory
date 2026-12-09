import './bootstrap.js';

/**
 * Production Environment & Security Configuration Validator
 * Enforces ISO/IEC 27001 & OWASP ASVS Level 2 requirements before server boot.
 */

export function validateProductionConfig(env = process.env, shouldExitOnFailure = true) {
  const isProduction = env.NODE_ENV === 'production';
  const errors = [];
  const warnings = [];

  // 1. JWT Secret Verification
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret) {
    if (isProduction) {
      errors.push('JWT_SECRET is missing. A strong 32+ character secret is strictly required in production.');
    } else {
      warnings.push('JWT_SECRET is not set in development. Using temporary development fallback secret.');
      process.env.JWT_SECRET = 'dev_only_temporary_jwt_secret_hq_inventory_2026_local';
    }
  } else if (isProduction) {
    if (jwtSecret.length < 32) {
      errors.push('JWT_SECRET must be at least 32 characters in production.');
    }
    if (['secret', '12345', 'change_this', 'default'].some(w => jwtSecret.toLowerCase().includes(w))) {
      errors.push('JWT_SECRET contains insecure default/placeholder tokens.');
    }
  }

  // 2. Client Origin / CORS Policy
  const clientOrigin = env.CLIENT_ORIGIN;
  if (isProduction) {
    if (!clientOrigin || clientOrigin === '*' || clientOrigin === 'true') {
      errors.push('In production, CLIENT_ORIGIN must be explicitly set to a valid HTTPS origin (e.g. https://hq.yourdomain.com). Wildcard and origin reflection are forbidden.');
    } else if (!clientOrigin.startsWith('https://') && !clientOrigin.includes('localhost')) {
      warnings.push(`CLIENT_ORIGIN '${clientOrigin}' does not use HTTPS. Production traffic must be SSL-encrypted.`);
    }
  }

  // 3. Webhook Signing Secrets
  const safepaySecret = env.SAFEPAY_WEBHOOK_SECRET;
  if (isProduction && !safepaySecret) {
    errors.push('SAFEPAY_WEBHOOK_SECRET is required in production for server-to-server webhook verification.');
  }

  // 4. Offline Licensing Public Key / Secret
  const licenseKey = env.VENDOR_PUBLIC_KEY || env.LICENSE_SECRET;
  if (isProduction && !licenseKey) {
    errors.push('VENDOR_PUBLIC_KEY (or LICENSE_SECRET) must be set via environment variables in production. Built-in fallback strings are forbidden.');
  }

  // 5. Database Connection
  const mongoUri = env.MONGO_URI;
  if (isProduction && !mongoUri) {
    errors.push('MONGO_URI must be explicitly defined in production.');
  }

  if (warnings.length > 0 && !env.SUPPRESS_CONFIG_WARNINGS) {
    console.warn('\n⚠️ [SECURITY CONFIGURATION WARNINGS]:');
    warnings.forEach(w => console.warn(`   - ${w}`));
  }

  if (errors.length > 0) {
    if (!env.SUPPRESS_CONFIG_WARNINGS) {
      console.error('\n❌ [PRODUCTION SECURITY RELEASE BLOCKERS DETECTED]:');
      errors.forEach(e => console.error(`   - ${e}`));
      console.error('\nRefusing to start in production mode until security configuration is resolved.\n');
    }
    if (shouldExitOnFailure) {
      process.exit(1);
    }
    return { ok: false, errors, warnings };
  }

  return { ok: true, errors: [], warnings };
}
