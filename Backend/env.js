import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

const envFiles = [
  fileURLToPath(new URL('.env', import.meta.url))
];

let loaded = false;

/**
 * Load only Backend/.env once regardless of process.cwd().
 */
export function loadEnv() {
  if (loaded) return;
  dotenv.config({ path: envFiles });
  loaded = true;
}

loadEnv();