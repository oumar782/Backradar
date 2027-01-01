import { Pool } from "pg";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ==========================================
// 1. CONFIGURATION DATABASE URL
// ==========================================

const rawDatabaseUrl = process.env.DATABASE_URL?.trim();

if (!rawDatabaseUrl) {
  throw new Error("[DB] DATABASE_URL manquante.");
}

let parsedUrl;

try {
  parsedUrl = new URL(rawDatabaseUrl);
} catch {
  throw new Error("[DB] DATABASE_URL invalide.");
}

// Vérifier le type de connexion Supabase
if (parsedUrl.hostname.endsWith(".pooler.supabase.com")) {
  console.log("[DB] Connexion Supabase Pooler détectée.");
}

// Supprimer les paramètres SSL de l'URL.
// Ils pourraient remplacer la configuration SSL explicite.
["sslmode", "sslrootcert", "sslcert", "sslkey"].forEach(param => {
  parsedUrl.searchParams.delete(param);
});

const connectionString = parsedUrl.toString();

// ==========================================
// 2. CERTIFICAT RACINE SUPABASE
// ==========================================

let caCertificate;

try {
  caCertificate = fs
    .readFileSync(path.join(__dirname, "certs", "supabase-ca.crt"), "utf8")
    .trim();
} catch (err) {
  throw new Error(
    `[DB] Impossible de lire certs/supabase-ca.crt : ${err.message}`
  );
}

if (
  !caCertificate.startsWith("-----BEGIN CERTIFICATE-----") ||
  !caCertificate.includes("-----END CERTIFICATE-----")
) {
  throw new Error("[DB] Certificat CA Supabase invalide.");
}

// ==========================================
// 3. CONFIGURATION SSL SÉCURISÉE
// ==========================================

const ssl = {
  rejectUnauthorized: true,
  ca: caCertificate
};

// ==========================================
// 4. POOL POSTGRESQL
// ==========================================

const pool = new Pool({
  connectionString,
  ssl,

  // Paramètres adaptés aux fonctions serverless
  max: 1,
  min: 0,

  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 10000,

  keepAlive: true,
  allowExitOnIdle: true
});

// ==========================================
// 5. FORMATAGE DES ERREURS
// ==========================================

export function formatDbError(error) {
  if (!error) {
    return {
      code: "UNKNOWN",
      message: "Erreur inconnue de la base de données."
    };
  }

  return {
    code: error.code || error.name || "UNKNOWN",

    message: error.message || "Erreur PostgreSQL inconnue.",

    ...(Array.isArray(error.errors)
      ? {
          details: error.errors.map(e => ({
            code: e.code || e.name,
            message: e.message,
            address: e.address,
            port: e.port
          }))
        }
      : {}),

    ...(error.cause
      ? {
          cause: {
            code: error.cause.code || error.cause.name,
            message: error.cause.message
          }
        }
      : {})
  };
}

// ==========================================
// 6. GESTION DES ERREURS DU POOL
// ==========================================

pool.on("error", error => {
  console.error(
    "[DB] Erreur inattendue du pool PostgreSQL:",
    formatDbError(error)
  );
});

// ==========================================
// 7. TEST DE CONNEXION
// ==========================================

export async function testDatabaseConnection() {
  let client;

  try {
    client = await pool.connect();

    const result = await client.query(
      "SELECT NOW() AS current_time"
    );

    return {
      connected: true,
      databaseTime: result.rows[0].current_time
    };

  } catch (error) {
    console.error(
      "[DB] Échec du test PostgreSQL:",
      formatDbError(error)
    );

    throw error;

  } finally {
    if (client) {
      client.release();
    }
  }
}

// ==========================================
// 8. EXPORT
// ==========================================

export default pool;