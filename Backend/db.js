import { Pool } from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import tls from 'node:tls';
import './env.js';

const ssl = { rejectUnauthorized: true };
const rawCaPath = process.env.DATABASE_SSL_CA_PATH?.trim().replace(/^["']|["']$/g, '');
if (rawCaPath) {
  if (existsSync(rawCaPath)) {
    ssl.ca = [...tls.rootCertificates, readFileSync(rawCaPath, 'utf8')];
  } else {
    console.error(`⚠️  Fichier certificat SSL introuvable (DATABASE_SSL_CA_PATH): ${rawCaPath}`);
  }
}

// Dans db.js, après avoir chargé le CA :
const connectionString = process.env.DATABASE_URL?.trim().replace(/[?&]sslmode=[^&]*/g, '');

const pool = new Pool({
  connectionString,
  ssl,
  connectionTimeoutMillis: 10000
});

export function formatDbError(error) {
  return {
    code: error?.code || error?.name || 'UNKNOWN',
    message: error?.message || '',
    ...(Array.isArray(error?.errors)
      ? { details: error.errors.map(e => ({ code: e?.code || e?.name, message: e?.message, address: e?.address, port: e?.port })) }
      : {}),
    ...(error?.cause ? { cause: { code: error.cause?.code || error.cause?.name, message: error.cause?.message } } : {})
  };
}

pool.on('error', (error) => {
  console.error('Erreur du pool PostgreSQL:', formatDbError(error));
});

export default pool;
