import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Explicitly load .env files before any subsequent application code evaluates.
// Searches server/.env, workspace root .env, and current working directory .env.
const candidatePaths = [
  path.resolve(__dirname, '../../.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'server/.env'),
];

for (const envPath of candidatePaths) {
  dotenv.config({ path: envPath });
}

export const isConfigLoaded = true;

