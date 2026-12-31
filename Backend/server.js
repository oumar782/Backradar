
// server.js

import "./env.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";

import db, { formatDbError } from "./db.js";
import { cleanExpiredDemoStores } from "./demo-store.js";
import { requireAuth } from "./auth.js";

import AuthRoutes from "./routes/auth.js";
import CommerceRoutes from "./routes/commerces.js";
import CommerceDataRoutes from "./routes/commerce.js";
import OperationsRoutes from "./routes/operations.js";
import AnalyticsRoutes from "./routes/analytics.js";
import Demo from "./Gestiondemo/demo.js";

const app = express();

// ===============================
// CONFIGURATION GÉNÉRALE
// ===============================

app.disable("x-powered-by");

app.set(
  "trust proxy",
  process.env.TRUST_PROXY === "true" ? 1 : false
);

// ===============================
// IDENTIFIANT UNIQUE DES REQUÊTES
// ===============================

app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
});

// ===============================
// CONFIGURATION CORS
// ===============================

const defaultOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "https://radar-pied-ten-74.vercel.app"
];

const configuredOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",")
  : defaultOrigins;

const allowedOrigins = configuredOrigins
  .map(origin => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    // Autoriser les requêtes sans origine
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = origin.trim().replace(/\/+$/, "");

    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    console.warn("[CORS] Origine refusée :", origin);

    return callback(null, false);
  },

  methods: [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS"
  ],

  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Demo-Token"
  ],

  credentials: true,

  optionsSuccessStatus: 204,

  maxAge: 86400
};

// IMPORTANT : CORS doit être avant les autres middlewares
app.use(cors(corsOptions));

// ===============================
// SÉCURITÉ HTTP
// ===============================

app.use(helmet());

// ===============================
// PARSING DES REQUÊTES
// ===============================

app.use(express.json({ limit: "1mb" }));

app.use(
  express.urlencoded({
    extended: true,
    limit: "100kb",
    parameterLimit: 100
  })
);

// ===============================
// LIMITATION DES REQUÊTES
// ===============================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 240,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

app.use("/api", apiLimiter);

// ===============================
// ROUTE PRINCIPALE
// ===============================

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Serveur backend Mon Radar en marche",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "development",
    requestId: req.requestId
  });
});

// ===============================
// MODULE DÉMONSTRATION
// ===============================

const demoEnabled = process.env.ENABLE_DEMO_API === "true";

if (demoEnabled) {
  app.use("/api/demo", Demo);
}

// Nettoyage automatique uniquement hors environnement Vercel
if (demoEnabled && !process.env.VERCEL) {
  const cleanupDemoData = () => {
    cleanExpiredDemoStores(db).catch(error => {
      console.error(
        "Nettoyage des données temporaires de démo impossible:",
        {
          code: error.code || error.name
        }
      );
    });
  };

  cleanupDemoData();

  const demoCleanupTimer = setInterval(cleanupDemoData, 60 * 1000);
  demoCleanupTimer.unref();
}

// ===============================
// ROUTES AUTHENTIFICATION
// ===============================

app.use("/api/v1/auth", authLimiter, AuthRoutes);

// ===============================
// ROUTES COMMERCES
// ===============================

app.use(
  "/api/v1/commerces",
  requireAuth,
  CommerceRoutes,
  CommerceDataRoutes,
  OperationsRoutes,
  AnalyticsRoutes
);

// ===============================
// HEALTH CHECK
// ===============================

app.get("/api/health", async (req, res) => {
  try {
    const dbResult = await db.query(
      "SELECT NOW() as current_time"
    );

    res.status(200).json({
      status: "healthy",
      timestamp: new Date().toISOString(),
      version: "1.0.0",
      environment: process.env.NODE_ENV || "development",
      database: "connected",
      databaseTime: dbResult.rows[0].current_time,
      apiVersion: "v1",
      requestId: req.requestId
    });

  } catch (error) {
    const dbError = formatDbError(error);

    console.error(
      "Échec du healthcheck base de données:",
      dbError
    );

    res.status(500).json({
      status: "unhealthy",
      timestamp: new Date().toISOString(),
      database: "disconnected",
      requestId: req.requestId,

      ...(process.env.NODE_ENV !== "production"
        ? { error: dbError }
        : {})
    });
  }
});

// ===============================
// CONFIGURATION PUBLIQUE API
// ===============================

app.get("/api/config", (req, res) => {
  res.json({
    success: true,
    nodeEnv: process.env.NODE_ENV,
    resendConfigured: !!process.env.RESEND_API_KEY,
    cloudinaryConfigured: !!process.env.CLOUDINARY_CLOUD_NAME,
    databaseConfigured: !!process.env.DATABASE_URL,
    supabaseConfigured:
      !!process.env.SUPABASE_URL &&
      !!process.env.SUPABASE_ANON_KEY
  });
});

// ===============================
// ROUTE 404
// ===============================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route introuvable.",
    path: req.originalUrl,
    request_id: req.requestId
  });
});

// ===============================
// GESTION DES ERREURS
// ===============================

app.use((err, req, res, next) => {
  console.error("ERREUR API:", {
    requestId: req.requestId,
    name: err.name,
    code: err.code,
    message: err.message,
    detail: err.detail || err.details
  });

  const status =
    Number.isInteger(err.status) &&
    err.status >= 400 &&
    err.status < 500
      ? err.status
      : 500;

  res.status(status).json({
    success: false,
    message:
      process.env.NODE_ENV === "production" && status === 500
        ? "Erreur interne du serveur."
        : err.message || "Erreur interne du serveur.",

    code: err.code,
    detail:
      process.env.NODE_ENV !== "production"
        ? err.detail
        : undefined,

    request_id: req.requestId
  });
});

// ===============================
// DÉMARRAGE DU SERVEUR
// ===============================

if (!process.env.VERCEL) {
  const PORT = process.env.PORT || 5000;

  app.listen(PORT, () => {
    console.log(`
╔══════════════════════════════════════════════════════════════╗
║       SERVEUR MON RADAR DÉMARRÉ AVEC SUCCÈS                 ║
╚══════════════════════════════════════════════════════════════╝

PORT: ${PORT}
Environnement: ${process.env.NODE_ENV || "development"}

Base de données: ${
  process.env.DATABASE_URL
    ? "CONFIGURÉE"
    : "NON CONFIGURÉE"
}

Supabase Auth: ${
  process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY
    ? "CONFIGURÉ"
    : "NON CONFIGURÉ"
}
`);

    if (!process.env.RESEND_API_KEY) {
      console.warn("RESEND_API_KEY manquante");
    }

    if (!process.env.DATABASE_URL) {
      console.warn("DATABASE_URL manquante");
    } else {
      db.query("SELECT 1")
        .then(() => {
          console.log(
            "Connexion PostgreSQL vérifiée avec succès"
          );
        })
        .catch(error => {
          console.error(
            "Connexion PostgreSQL échouée:",
            formatDbError(error)
          );
        });
    }
  });
}

export default app;
