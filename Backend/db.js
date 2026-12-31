
import { Pool } from "pg";
import tls from "node:tls";
import "./env.js";

// ======================================
// CONFIGURATION SSL SUPABASE
// ======================================

const caCertificate = process.env.DATABASE_SSL_CA?.trim();

if (!caCertificate) {
  throw new Error(
    "DATABASE_SSL_CA manquante : certificat CA Supabase requis."
  );
}

const ssl = {
  rejectUnauthorized: true,
  ca: [
    ...tls.rootCertificates,
    caCertificate
  ]
};

// ======================================
// CONNEXION POSTGRESQL
// ======================================

const connectionString = process.env.DATABASE_URL?.trim();

if (!connectionString) {
  throw new Error("DATABASE_URL manquante.");
}

// ======================================
// POOL VERCEL / SUPABASE
// ======================================

const pool = new Pool({
  connectionString,
  ssl,
  max: 1,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 10000,
  keepAlive: true
});

// ======================================
// FORMATAGE DES ERREURS
// ======================================

export function formatDbError(error) {
  return {
    code: error?.code || error?.name || "UNKNOWN",
    message: error?.message || "",

    ...(Array.isArray(error?.errors)
      ? {
          details: error.errors.map(e => ({
            code: e?.code || e?.name,
            message: e?.message,
            address: e?.address,
            port: e?.port
          }))
        }
      : {}),

    ...(error?.cause
      ? {
          cause: {
            code: error.cause?.code || error.cause?.name,
            message: error.cause?.message
          }
        }
      : {})
  };
}

// ======================================
// ERREURS DU POOL
// ======================================

pool.on("error", error => {
  console.error(
    "[DB] Erreur PostgreSQL:",
    formatDbError(error)
  );
});

export default pool;
