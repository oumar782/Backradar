import { createClient } from '@supabase/supabase-js';
import { createRemoteJWKSet, jwtVerify } from 'jose';

let supabaseClient;
let remoteJwks;

export function getSupabaseClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
    const error = new Error('SUPABASE_URL and SUPABASE_ANON_KEY are required.');
    error.code = 'SUPABASE_AUTH_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  if (!supabaseClient) {
    supabaseClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
    });
  }
  return supabaseClient;
}

export async function verifySupabaseToken(token) {
  const supabaseUrl = process.env.SUPABASE_URL;
  if (!supabaseUrl) throw new Error('Supabase Auth is not configured.');
  const issuer = `${new URL(supabaseUrl).origin}/auth/v1`;

  // Vérification JWKS (ES256/RS256) — méthode correcte pour les tokens Supabase modernes.
  // La branche HS256 héritée a été supprimée : elle provoquait un 403 systématique
  // car les tokens Supabase sont désormais signés en ES256 (asymétrique).
  if (!remoteJwks) {
    remoteJwks = createRemoteJWKSet(new URL('/auth/v1/.well-known/jwks.json', supabaseUrl));
  }
  const { payload } = await jwtVerify(token, remoteJwks, {
    algorithms: ['ES256', 'RS256'],
    audience: 'authenticated',
    issuer
  });
  return payload;
}

export async function requireAuth(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);
  if (!match) {
    return res.status(401).json({ success: false, message: 'Authentification requise.' });
  }

  try {
    const payload = await verifySupabaseToken(match[1]);
    if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Invalid subject.');
    req.auth = {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      accessToken: match[1],
      userMetadata: payload.user_metadata && typeof payload.user_metadata === 'object' ? payload.user_metadata : {}
    };
    return next();
  } catch (error) {
    console.warn('Authentification refusée:', { ip: req.ip, action: `${req.method} ${req.originalUrl}` });
    return res.status(401).json({ success: false, message: 'Authentification requise.' });
  }
}