// server.js
import "./env.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";

import db, { formatDbError } from "./db.js";
import { cleanExpiredDemoStores } from './demo-store.js';
import { requireAuth } from './auth.js';
import AuthRoutes from './routes/auth.js';
import CommerceRoutes from './routes/commerces.js';
import CommerceDataRoutes from './routes/commerce.js';
import OperationsRoutes from './routes/operations.js';
import AnalyticsRoutes from './routes/analytics.js';
import Demo from './Gestiondemo/demo.js';

const app = express();
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
});
app.use(helmet());

const defaultOrigins = ['http://localhost:5173', 'http://localhost:5174', 'https://mon-radar.vercel.app'];
const configuredOrigins = process.env.CORS_ORIGINS || (process.env.NODE_ENV === 'production' ? '' : defaultOrigins.join(','));
const allowedOrigins = configuredOrigins.split(',').map(origin => origin.trim()).filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Demo-Token"],
    credentials: true,
  })
);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb', parameterLimit: 100 }));

const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 240, standardHeaders: 'draft-8', legacyHeaders: false });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false });
app.use('/api', apiLimiter);

app.get("/", (req, res) => {
  res.json({
    message: "✅ Serveur backend Mon Radar en marche",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "development",
  });
});

const demoEnabled = process.env.ENABLE_DEMO_API === 'true';
if (demoEnabled) app.use('/api/demo', Demo);

if (demoEnabled) {
  const cleanupDemoData = () => cleanExpiredDemoStores(db).catch(error => {
    console.error('Nettoyage des données temporaires de démo impossible:', { code: error.code || error.name });
  });
  cleanupDemoData();
  const demoCleanupTimer = setInterval(cleanupDemoData, 60 * 1000);
  demoCleanupTimer.unref();
}

app.use('/api/v1/auth', authLimiter, AuthRoutes);

// ─── ROUTES COMMERCES ───
app.use('/api/v1/commerces', requireAuth, CommerceRoutes, CommerceDataRoutes, OperationsRoutes, AnalyticsRoutes);

// ─── HEALTH CHECK ───
app.get("/api/health", async (req, res) => {
  try {
    const dbResult = await db.query("SELECT NOW() as current_time");
    res.status(200).json({
      status: "healthy",
      timestamp: new Date().toISOString(),
      version: "1.0.0",
      environment: process.env.NODE_ENV || "development",
      database: "connected",
      databaseTime: dbResult.rows[0].current_time,
      apiVersion: 'v1'
    });
  } catch (error) {
    const dbError = formatDbError(error);
    console.error("Échec du healthcheck base de données:", dbError);
    res.status(500).json({
      status: "unhealthy",
      timestamp: new Date().toISOString(),
      database: "disconnected",
      ...(process.env.NODE_ENV !== 'production' ? { error: dbError } : {})
    });
  }
});

app.get("/api/config", (req, res) => {
  res.json({
    success: true,
    nodeEnv: process.env.NODE_ENV,
    resendConfigured: !!process.env.RESEND_API_KEY,
    cloudinaryConfigured: !!process.env.CLOUDINARY_CLOUD_NAME,
    databaseConfigured: !!process.env.DATABASE_URL,
    supabaseConfigured: !!process.env.SUPABASE_URL && !!process.env.SUPABASE_ANON_KEY,
  });
});

// ─── GESTION DES ERREURS (DÉTAILLÉE) ───
app.use((err, req, res, next) => {
  console.error('🔴 ERREUR API:', {
    requestId: req.requestId,
    name: err.name,
    code: err.code,
    message: err.message,
    detail: err.detail || err.details
  });

  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;

  // 👇 On renvoie les détails exacts pour que le frontend puisse les afficher
  res.status(status).json({
    success: false,
    message: err.message || 'Erreur interne du serveur.',
    code: err.code,
    detail: err.detail,
    request_id: req.requestId,
  });
});

// ─── LANCEMENT ───
if (!process.env.VERCEL) {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`
╔══════════════════════════════════════════════════════════════╗
║     🚀 SERVEUR Mon Radar DÉMARRÉ AVEC SUCCÈS 🚀              ║
╚══════════════════════════════════════════════════════════════╝

📡 PORT: ${PORT}
🌍 Environnement: ${process.env.NODE_ENV || "development"}

🗄️  Base de données: ${process.env.DATABASE_URL ? "✅ CONFIGURÉE" : "❌ NON CONFIGURÉE"}
🔐 Supabase Auth: ${process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY ? "✅ CONFIGURÉ" : "❌ NON CONFIGURÉ"}
`);

    if (!process.env.RESEND_API_KEY) console.warn("⚠️  RESEND_API_KEY manquante");
    if (!process.env.DATABASE_URL) {
      console.warn("⚠️  DATABASE_URL manquante");
    } else {
      db.query("SELECT 1")
        .then(() => console.log("✅ Connexion PostgreSQL vérifiée avec succès"))
        .catch((error) => console.error("❌ Connexion PostgreSQL échouée:", formatDbError(error)));
    }
  });
  if (process.env.DATABASE_URL) {
    console.log("[DB] user =", new URL(process.env.DATABASE_URL).username);
  }
}

export default app;