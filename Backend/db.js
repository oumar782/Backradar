
import { Pool } from "pg";
import { existsSync, readFileSync } from "node:fs";
import tls from "node:tls";
import "./env.js";

// ======================================
// CONFIGURATION SSL POSTGRESQL / SUPABASE
// ======================================

const ssl = {
  rejectUnauthorized: true,
  ca: tls.rootCertificates
};

// Chargement facultatif du certificat CA Supabase
const rawCaPath = process.env.DATABASE_SSL_CA_PATH
  ?.trim()
  .replace(/^["']|["']$/g, "");

if (rawCaPath) {
  if (existsSync(rawCaPath)) {
    const customCa = readFileSync(rawCaPath, "utf8");

    ssl.ca = [
      ...tls.rootCertificates,
      customCa
    ];

    console.log("[DB] Certificat CA personnalisé chargé.");
  } else {
    console.error(
      "[DB] Certificat SSL introuvable :",
      rawCaPath
    );
  }
}

// ======================================
// URL DE CONNEXION
// ======================================

const connectionString = process.env.DATABASE_URL
  ?.trim();

if (!connectionString) {
  console.error("[DB] DATABASE_URL est absente.");
}

// ======================================
// POOL POSTGRESQL
// ======================================

const pool = new Pool({
  connectionString,
  ssl,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  max: 5,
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
// GESTION DES ERREURS DU POOL
// ======================================

pool.on("error", error => {
  console.error(
    "[DB] Erreur du pool PostgreSQL:",
    formatDbError(error)
  );
});

// ======================================
// EXPORT
// ======================================

export default pool;
