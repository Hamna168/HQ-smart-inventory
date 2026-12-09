import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateProductionConfig } from '../src/config/envValidator.js';

describe('Production Startup Environment & Secret Validation', () => {
  it('should tolerate development environment with safe fallbacks and zero fatal exits', () => {
    const devEnv = {
      NODE_ENV: 'development',
      SUPPRESS_CONFIG_WARNINGS: 'true',
    };

    const result = validateProductionConfig(devEnv, false);
    assert.strictEqual(result.ok, true, 'Development should pass without fatal exit');
    assert.ok(result.warnings.length > 0, 'Should warn about missing dev secrets');
  });

  it('should strictly reject production boot if JWT_SECRET is missing or too short', () => {
    const prodMissingJwt = {
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://hq.pakwholesale.pk',
      SAFEPAY_WEBHOOK_SECRET: 'test_safepay_secret_32_characters_long_123',
      VENDOR_PUBLIC_KEY: 'test_vendor_public_key_32_chars_long_12345',
      MONGO_URI: 'mongodb://127.0.0.1:27017/hq_inventory',
      SUPPRESS_CONFIG_WARNINGS: 'true',
    };

    const resMissing = validateProductionConfig(prodMissingJwt, false);
    assert.strictEqual(resMissing.ok, false);
    assert.ok(resMissing.errors.some(e => e.includes('JWT_SECRET is missing')));

    const prodShortJwt = {
      ...prodMissingJwt,
      JWT_SECRET: 'short_secret_under_32',
    };

    const resShort = validateProductionConfig(prodShortJwt, false);
    assert.strictEqual(resShort.ok, false);
    assert.ok(resShort.errors.some(e => e.includes('at least 32 characters')));
  });

  it('should reject production boot if JWT_SECRET contains weak placeholder tokens', () => {
    const prodWeakJwt = {
      NODE_ENV: 'production',
      JWT_SECRET: 'my_super_production_secret_key_12345_token',
      CLIENT_ORIGIN: 'https://hq.pakwholesale.pk',
      SAFEPAY_WEBHOOK_SECRET: 'test_safepay_secret_32_characters_long_123',
      VENDOR_PUBLIC_KEY: 'test_vendor_public_key_32_chars_long_12345',
      MONGO_URI: 'mongodb://127.0.0.1:27017/hq_inventory',
      SUPPRESS_CONFIG_WARNINGS: 'true',
    };

    const result = validateProductionConfig(prodWeakJwt, false);
    assert.strictEqual(result.ok, false);
    assert.ok(result.errors.some(e => e.includes('insecure default/placeholder')));
  });

  it('should reject production boot if CLIENT_ORIGIN is wildcard or missing', () => {
    const prodWildcardOrigin = {
      NODE_ENV: 'production',
      JWT_SECRET: 'd8f4c2e1a9b0c7e6f5d4c3b2a1e0f9d8c7b6a5e4d3c2b1a0f9e8d7c6b5a4e3d2',
      CLIENT_ORIGIN: '*',
      SAFEPAY_WEBHOOK_SECRET: 'test_safepay_token_32_characters_long_123',
      VENDOR_PUBLIC_KEY: 'test_vendor_public_key_32_chars_long_12345',
      MONGO_URI: 'mongodb://127.0.0.1:27017/hq_inventory',
      SUPPRESS_CONFIG_WARNINGS: 'true',
    };

    const result = validateProductionConfig(prodWildcardOrigin, false);
    assert.strictEqual(result.ok, false);
    assert.ok(result.errors.some(e => e.includes('CLIENT_ORIGIN must be explicitly set')));
  });

  it('should reject production boot if SAFEPAY_WEBHOOK_SECRET or VENDOR_PUBLIC_KEY is missing', () => {
    const prodMissingSecrets = {
      NODE_ENV: 'production',
      JWT_SECRET: 'd8f4c2e1a9b0c7e6f5d4c3b2a1e0f9d8c7b6a5e4d3c2b1a0f9e8d7c6b5a4e3d2',
      CLIENT_ORIGIN: 'https://hq.pakwholesale.pk',
      MONGO_URI: 'mongodb://127.0.0.1:27017/hq_inventory',
      SUPPRESS_CONFIG_WARNINGS: 'true',
    };

    const result = validateProductionConfig(prodMissingSecrets, false);
    assert.strictEqual(result.ok, false);
    assert.ok(result.errors.some(e => e.includes('SAFEPAY_WEBHOOK_SECRET is required')));
    assert.ok(result.errors.some(e => e.includes('VENDOR_PUBLIC_KEY')));
  });

  it('should approve production boot when all cryptographic and origin parameters are valid', () => {
    const validProd = {
      NODE_ENV: 'production',
      JWT_SECRET: 'd8f4c2e1a9b0c7e6f5d4c3b2a1e0f9d8c7b6a5e4d3c2b1a0f9e8d7c6b5a4e3d2',
      CLIENT_ORIGIN: 'https://hq.pakwholesale.pk',
      SAFEPAY_WEBHOOK_SECRET: 'valid_safepay_webhook_signing_token_32chars',
      VENDOR_PUBLIC_KEY: 'valid_vendor_asymmetric_public_verification_key_here',
      MONGO_URI: 'mongodb+srv://admin:pass@cluster.mongodb.net/hq_prod',
      SUPPRESS_CONFIG_WARNINGS: 'true',
    };

    const result = validateProductionConfig(validProd, false);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.errors.length, 0);
  });
});
