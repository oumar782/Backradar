
// db.js

import { Pool } from "pg";
import { existsSync, readFileSync } from "node:fs";
import "./env.js";

// ======================================
// CONFIGURATION POSTGRESQL / SUPABASE
// ======================================

const connectionString = process.env.DATABASE_URL?.trim();

if (!connectionString) {
  throw new Error("DATABASE_URL manquante.");
}

// ======================================
// CONFIGURATION SSL
// ======================================

const caPath = process.env.DATABASE_SSL_CA_PATH
  ?.trim()
  .replace(/^["']|["']$/g, "");

const caCertificate = process.env.DATABASE_SSL_CA?.trim();

let ssl = {
  rejectUnauthorized: true
};

// Priorité au certificat fourni par variable d'environnement
if (caCertificate) {
  ssl.ca = caCertificate;
}

// Sinon, chargement depuis un fichier local
else if (caPath && existsSync(caPath)) {
  ssl.ca = readFileSync(caPath, "utf8");
}

console.log(
  "[DB] Configuration SSL :",
  caCertificate || (caPath && existsSync(caPath))
    ? "Certificat CA personnalisé chargé"
    : "Certificats système utilisés"
);

// ======================================
// POOL POSTGRESQL
// ======================================

const pool = new Pool({
  connectionString,
  ssl,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 10000,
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
    "[DB] Erreur PostgreSQL :",
    formatDbError(error)
  );
});

export default pool;
