import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function printHelp() {
  console.log(`
======================================================================
  HQ SMART INVENTORY — VENDOR LICENSE ISSUANCE AUTHORITY CLI
======================================================================

USAGE:
  Generate Keypair:
    node src/scripts/vendor_issue_license.js --generate-keys

  Issue Offline License:
    node src/scripts/vendor_issue_license.js --orgId <id> --orgCode <code/name> [--days 365] [--tier ENTERPRISE_OFFLINE_LOCAL]

OPTIONS:
  --orgId <id>          Target organization MongoDB ObjectId (REQUIRED)
  --orgCode <code>      Organization business code or display name
  --days <number>       Duration in days (default: 365)
  --tier <name>         License tier (default: ENTERPRISE_OFFLINE_LOCAL)
  --keyPath <path>      Path to vendor private key PEM (default: server/vendor_private.pem or VENDOR_PRIVATE_KEY)
  --help                Show this help screen
======================================================================
`);
}

function generateKeys() {
  console.log('Generating 2048-bit RSA vendor keypair for offline license signing...');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const privPath = path.resolve(__dirname, '../../vendor_private.pem');
  const pubPath = path.resolve(__dirname, '../../vendor_public.pem');

  fs.writeFileSync(privPath, privateKey, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey, { encoding: 'utf8', mode: 0o644 });

  console.log(`✅ Private key written to: ${privPath}`);
  console.log(`✅ Public key written to:  ${pubPath}`);
  console.log('\n🔒 SECURITY INSTRUCTION:');
  console.log('Keep vendor_private.pem secure and NEVER distribute it to customer servers.');
  console.log('Set VENDOR_PUBLIC_KEY in the customer server .env or copy vendor_public.pem to verify licenses.');
}

function issueLicense(args) {
  const orgId = args.orgId;
  const orgCode = args.orgCode || 'HQ-CLIENT-PK';
  const days = Number(args.days) || 365;
  const tier = args.tier || 'ENTERPRISE_OFFLINE_LOCAL';

  if (!orgId) {
    console.error('❌ Error: --orgId is required to bind the license to a specific customer organization.');
    process.exit(1);
  }

  // Find private key
  let privateKey = process.env.VENDOR_PRIVATE_KEY;
  const defaultKeyPath = path.resolve(__dirname, '../../vendor_private.pem');

  if (!privateKey && fs.existsSync(defaultKeyPath)) {
    privateKey = fs.readFileSync(defaultKeyPath, 'utf8');
  }

  const issuedAt = new Date();
  const licensedUntil = new Date(issuedAt.getTime() + days * 24 * 60 * 60 * 1000);

  const payload = {
    v: 2,
    orgId: String(orgId),
    orgCode,
    tier,
    issuedAt: issuedAt.toISOString(),
    licensedUntil: licensedUntil.toISOString(),
    maxOfflineDays: days,
  };

  const payloadJson = JSON.stringify(payload);
  let tokenObject;

  if (privateKey) {
    const signer = crypto.createSign('SHA256');
    signer.update(payloadJson);
    signer.end();
    const signature = signer.sign(privateKey, 'base64');
    tokenObject = { ...payload, alg: 'RSA-SHA256', sig: signature };
  } else {
    const secret = process.env.LICENSE_SECRET || 'hq_inventory_offline_dev_secret_pakistan_2026';
    const signature = crypto.createHmac('sha256', secret).update(payloadJson).digest('hex');
    tokenObject = { ...payload, alg: 'HMAC-SHA256', sig: signature };
    console.warn('⚠️  Warning: No vendor_private.pem found; signed using HMAC secret fallback.');
  }

  const licenseKey = Buffer.from(JSON.stringify(tokenObject)).toString('base64');

  console.log('\n======================================================');
  console.log('✅ AUTHORITATIVE OFFLINE LICENSE GENERATED');
  console.log('======================================================');
  console.log(`Target Organization ID: ${orgId}`);
  console.log(`Organization Code:      ${orgCode}`);
  console.log(`License Tier:           ${tier}`);
  console.log(`Valid From:             ${issuedAt.toISOString()}`);
  console.log(`Licensed Until:         ${licensedUntil.toISOString()}`);
  console.log(`Duration:               ${days} Days`);
  console.log('------------------------------------------------------');
  console.log('LICENSE KEY (Copy and deliver to customer):');
  console.log('------------------------------------------------------');
  console.log(licenseKey);
  console.log('======================================================\n');
}

// Parse CLI flags
const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--help' || argv[i] === '-h') {
    printHelp();
    process.exit(0);
  }
  if (argv[i] === '--generate-keys') {
    generateKeys();
    process.exit(0);
  }
  if (argv[i].startsWith('--')) {
    const key = argv[i].slice(2);
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    args[key] = value;
  }
}

if (!args.orgId) {
  printHelp();
  process.exit(0);
}

issueLicense(args);
