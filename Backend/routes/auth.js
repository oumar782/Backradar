import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseClient } from '../auth.js';
import { requireAuth } from '../auth.js';
import { withAuthenticatedUser } from '../tenant.js';
import { optionalText } from '../validation.js';

const router = Router();
const passwordSchema = z.string().min(12).max(128);
const signupSchema = z.object({
  email: z.string().trim().email().max(255),
  password: passwordSchema,
  prenom: z.string().trim().min(1).max(100),
  nom: z.string().trim().min(1).max(100)
}).strict();
const loginSchema = z.object({ email: z.string().trim().email().max(255), password: z.string().min(1).max(128) }).strict();
const refreshSchema = z.object({ refresh_token: z.string().min(20).max(4096) }).strict();
const recoverySchema = z.object({ email: z.string().trim().email().max(255) }).strict();
const verifySchema = z.union([
  z.object({
    token_hash: z.string().min(20).max(4096),
    type: z.enum(['signup', 'recovery', 'email', 'email_change', 'sms', 'phone_change'])
  }).strict(),
  z.object({ code: z.string().min(1).max(4096) }).strict()
]);
const profileSchema = z.object({
  prenom: optionalText(100, { nullable: false }),
  nom: optionalText(100, { nullable: false }),
  telephone: optionalText(30)
});
const newPasswordSchema = z.object({ password: passwordSchema }).strict();

function parseBody(schema, req, res) {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: 'Données invalides.', fields: parsed.error.issues.map(issue => issue.path.join('.')) });
    return null;
  }
  return parsed.data;
}

function authFailure(res, error, fallback = 'Service d’authentification temporairement indisponible.') {
  const status = error?.status === 429 ? 429
    : error?.status === 400 ? 400
      : error?.status === 401 ? 401
        : error?.code === 'user_already_exists' ? 409
          : error?.status === 503 ? 503
            : 502;
  const emailProviderDisabled = error?.code === 'email_provider_disabled';
  const userAlreadyExists = error?.code === 'user_already_exists';
  console.warn('Opération Supabase Auth échouée:', { status, code: error?.code || error?.name });
  return res.status(status).json({
    success: false,
    ...(emailProviderDisabled ? { code: 'EMAIL_PROVIDER_DISABLED' } : {}),
    ...(userAlreadyExists ? { code: 'USER_ALREADY_EXISTS' } : {}),
    message: emailProviderDisabled ? 'L’inscription par e-mail est désactivée dans Supabase. Activez le fournisseur Email dans Authentication → Sign In / Providers.'
      : userAlreadyExists ? 'Un compte semble déjà associé à cette adresse. Connectez-vous ou utilisez « Mot de passe oublié ».'
        : status === 401 ? 'Identifiants invalides.'
          : status === 503 ? 'Configuration Supabase manquante côté serveur.'
            : fallback
  });
}

router.post('/signup', async (req, res) => {
  const body = parseBody(signupSchema, req, res);
  if (!body) return;
  try {
    const { data, error } = await getSupabaseClient().auth.signUp({
      email: body.email,
      password: body.password,
      options: {
        data: { prenom: body.prenom, nom: body.nom },
        emailRedirectTo: process.env.SUPABASE_EMAIL_CONFIRM_REDIRECT
          || 'http://localhost:5173/verification'
      }
    });
    if (error) return authFailure(res, error, 'Inscription impossible.');
    return res.status(201).json({ success: true, user: { id: data.user?.id, email: data.user?.email }, session: data.session });
  } catch (error) {
    return authFailure(res, error, 'Inscription impossible.');
  }
});

router.post('/login', async (req, res) => {
  const body = parseBody(loginSchema, req, res);
  if (!body) return;
  try {
    const { data, error } = await getSupabaseClient().auth.signInWithPassword(body);
    if (error) return authFailure(res, error, 'Connexion impossible.');
    return res.json({ success: true, user: { id: data.user.id, email: data.user.email }, session: data.session });
  } catch (error) {
    return authFailure(res, error, 'Connexion impossible.');
  }
});

router.post('/refresh', async (req, res) => {
  const body = parseBody(refreshSchema, req, res);
  if (!body) return;
  try {
    const { data, error } = await getSupabaseClient().auth.refreshSession({ refresh_token: body.refresh_token });
    if (error || !data.session) return authFailure(res, error || new Error('No session.'), 'Session invalide ou expirée.');
    return res.json({ success: true, user: { id: data.user.id, email: data.user.email }, session: data.session });
  } catch (error) {
    return authFailure(res, error, 'Rafraîchissement impossible.');
  }
});

router.post('/password/forgot', async (req, res) => {
  const body = parseBody(recoverySchema, req, res);
  if (!body) return;
  try {
    const redirectTo = process.env.SUPABASE_PASSWORD_RESET_REDIRECT;
    const { error } = await getSupabaseClient().auth.resetPasswordForEmail(body.email, redirectTo ? { redirectTo } : undefined);
    if (error) return authFailure(res, error, 'Demande de réinitialisation impossible.');
    return res.status(202).json({ success: true, message: 'Si ce compte existe, un email de réinitialisation sera envoyé.' });
  } catch (error) {
    return authFailure(res, error, 'Demande de réinitialisation impossible.');
  }
});

router.post('/verify', async (req, res) => {
  const body = parseBody(verifySchema, req, res);
  if (!body) return;
  try {
    const result = body.code
      ? await getSupabaseClient().auth.exchangeCodeForSession(body.code)
      : await getSupabaseClient().auth.verifyOtp(body);
    const { data, error } = result;
    if (error) return authFailure(res, error, 'Vérification impossible.');
    return res.json({ success: true, user: { id: data.user?.id, email: data.user?.email }, session: data.session });
  } catch (error) {
    return authFailure(res, error, 'Vérification impossible.');
  }
});

router.post('/logout', requireAuth, async (req, res) => {
  try {
    const response = await fetch(`${new URL('/auth/v1/logout', process.env.SUPABASE_URL)}?scope=global`, {
      method: 'POST',
      headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${req.auth.accessToken}` }
    });
    if (!response.ok) return res.status(502).json({ success: false, message: 'Déconnexion impossible.' });
    return res.status(204).end();
  } catch {
    return res.status(502).json({ success: false, message: 'Déconnexion impossible.' });
  }
});

router.get('/profile', requireAuth, withAuthenticatedUser(async ({ user }) => ({ body: { success: true, data: user } })));

router.patch('/profile', requireAuth, async (req, res, next) => {
  const body = parseBody(profileSchema, req, res);
  if (!body) return;
  return withAuthenticatedUser(async ({ client, user }) => {
    const updates = [];
    const values = [];
    for (const field of ['prenom', 'nom', 'telephone']) {
      if (Object.hasOwn(body, field)) {
        values.push(body[field]);
        updates.push(`${field}=$${values.length}`);
      }
    }
    if (updates.length) {
      values.push(user.id);
      const result = await client.query(`UPDATE public.utilisateurs SET ${updates.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING id,email,prenom,nom,telephone`, values);
      return { body: { success: true, data: result.rows[0] } };
    }
    return { body: { success: true, data: user } };
  })(req, res, next);
});

router.put('/password', requireAuth, async (req, res) => {
  const body = parseBody(newPasswordSchema, req, res);
  if (!body) return;
  try {
    const url = new URL('/auth/v1/user', process.env.SUPABASE_URL);
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        apikey: process.env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${req.auth.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ password: body.password })
    });
    if (!response.ok) return res.status(response.status === 429 ? 429 : 400).json({ success: false, message: 'Modification du mot de passe impossible.' });
    return res.json({ success: true });
  } catch {
    return res.status(502).json({ success: false, message: 'Modification du mot de passe impossible.' });
  }
});


export default router;
