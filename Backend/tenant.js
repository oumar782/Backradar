import db from './db.js';

const denied = res => res.status(403).json({
  success: false,
  message: 'Accès non autorisé à cette ressource.'
});

function boundedText(value, fallback, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  return (text || fallback).slice(0, maxLength);
}

function permissionForRequest(req) {
  const segments = (req.route?.path || '').split('/').filter(Boolean);
  const resource = segments[1];
  // Analytics is a read-only view covered by the membership role check below.
  // It has no dedicated per-user override in the current permissions model.
  if (resource === 'analytics') return null;
  const resourceNames = {
    'mouvements-stock': 'stock',
    campagnes: 'campagnes_marketing',
    dashboard: 'dashboard'
  };
  const name = resourceNames[resource] || resource;
  if (!name) return null;
  if (segments.includes('annuler')) return `${name}.cancel`;
  if (segments.includes('paiements')) return `${name}.pay`;
  const actions = { GET: 'read', POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete' };
  return actions[req.method] ? `${name}.${actions[req.method]}` : null;
}

async function resolveUser(client, auth) {
  const result = await client.query(
    `INSERT INTO public.utilisateurs (auth_user_id,email,prenom,nom)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (auth_user_id) DO UPDATE SET email=EXCLUDED.email, updated_at=now()
     RETURNING id,email,prenom,nom,actif`,
    [
      auth.sub,
      auth.email || `${auth.sub}@invalid.local`,
      boundedText(auth.userMetadata?.prenom ?? auth.userMetadata?.first_name, 'Utilisateur', 100),
      boundedText(auth.userMetadata?.nom ?? auth.userMetadata?.last_name, 'Mon Radar', 100)
    ]
  );
  if (!result.rows[0]?.actif) throw Object.assign(new Error('User disabled.'), { status: 403 });
  return result.rows[0];
}

async function beginRequest(auth) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL row_security = on');
    const roleResult = await client.query(
      `SELECT r.rolsuper,r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user`
    );
    if (!roleResult.rows[0] || roleResult.rows[0].rolsuper || roleResult.rows[0].rolbypassrls) {
      throw new Error('Database connection must use a non-superuser role without BYPASSRLS.');
    }
    await client.query(
      `SELECT set_config('request.jwt.claim.sub',$1,true),
              set_config('request.jwt.claims',$2,true)`,
      [auth.sub, JSON.stringify({ sub: auth.sub, role: 'authenticated' })]
    );
    const user = await resolveUser(client, auth);
    return { client, user };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { });
    client.release();
    throw error;
  }
}

export function withTenant(roles, handler) {
  return async (req, res, next) => {
    const rawCommerceId = req.params.commerceId;
    if (!/^[1-9]\d{0,18}$/.test(rawCommerceId || '') || BigInt(rawCommerceId) > 9223372036854775807n) {
      return denied(res);
    }

    let client;
    try {
      const context = await beginRequest(req.auth);
      client = context.client;
      const commerceId = rawCommerceId;
      const membershipResult = await client.query(
        `SELECT c.id,
                CASE WHEN c.proprietaire_id=$2 THEN 'proprietaire'::public.role_utilisateur ELSE m.role END AS role
         FROM public.commerces c
         LEFT JOIN public.membres_commerce m
           ON m.commerce_id=c.id AND m.utilisateur_id=$2 AND m.statut='actif'
         WHERE c.id=$1 AND (c.proprietaire_id=$2 OR m.id IS NOT NULL)`,
        [commerceId, context.user.id]
      );
      const membership = membershipResult.rows[0];
      let permitted = Boolean(membership && (!roles?.length || roles.includes(membership.role)));
      if (membership && membership.role !== 'proprietaire') {
        const permission = permissionForRequest(req);
        if (permission) {
          const permissionResult = await client.query(
            `SELECT autorise FROM public.permissions WHERE commerce_id=$1 AND utilisateur_id=$2 AND permission=$3`,
            [commerceId, context.user.id, permission]
          );
          if (permissionResult.rows[0]) permitted = permissionResult.rows[0].autorise === true;
        }
      }
      if (!membership || !permitted) {
        console.warn('Accès commerce refusé:', {
          utilisateur_id: context.user.id,
          commerce_demande: commerceId,
          ip: req.ip,
          action: `${req.method} ${req.originalUrl}`
        });
        await client.query('ROLLBACK');
        client.release();
        return denied(res);
      }

      const result = await handler({
        client,
        user: context.user,
        commerceId,
        role: membership.role
      }, req, res);
      await client.query('COMMIT');
      client.release();
      return res.status(result?.status || 200).json(result?.body ?? result);
    } catch (error) {
      if (client) {
        await client.query('ROLLBACK').catch(() => { });
        client.release();
      }

      // ─── LOG DÉTAILLÉ DANS LE TERMINAL ───
      console.error("[TENANT ERROR]", {
        code: error.code,
        message: error.message,
        detail: error.detail,
        constraint: error.constraint,
        table: error.table,
        column: error.column
      });

      // ─── RÉPONSES SPÉCIFIQUES ───
      if (error.code === '42501' || error.code === '23503' || error.status === 403) {
        return denied(res);
      }
      if (error.code === '23505') {
        return res.status(409).json({ success: false, message: 'Cette ressource existe déjà.' });
      }
      if (error.code === '23514' || error.code === '22023') {
        return res.status(422).json({
          success: false,
          message: process.env.NODE_ENV !== 'production' && error.message ? error.message : 'Les données fournies sont invalides.',
          ...(process.env.NODE_ENV !== 'production' ? { code: error.code, detail: error.detail, constraint: error.constraint } : {})
        });
      }

      // ✅ NOUVEAU : Pour les erreurs NOT NULL (23502) ou autres,
      // on renvoie le VRAI message PostgreSQL au frontend
      if (res && !res.headersSent) {
        return res.status(error.status || (error.code ? 400 : 500)).json({
          success: false,
          message: error.message || 'Erreur lors de l\'opération.',
          code: error.code,
          detail: error.detail,
          column: error.column,
          table: error.table,
          constraint: error.constraint
        });
      }

      return next(error);
    }
  };
}

export function withAuthenticatedUser(handler) {
  return async (req, res, next) => {
    let client;
    try {
      const context = await beginRequest(req.auth);
      client = context.client;
      const result = await handler({ client, user: context.user });
      await client.query('COMMIT');
      client.release();
      return res.status(result?.status || 200).json(result?.body ?? result);
    } catch (error) {
      if (client) {
        await client.query('ROLLBACK').catch(() => { });
        client.release();
      }

      console.error("[AUTH TENANT ERROR]", {
        code: error.code,
        message: error.message,
        detail: error.detail
      });

      if (error.code === '42501' || error.code === '23503' || error.status === 403) {
        return denied(res);
      }
      if (error.code === '23505') {
        return res.status(409).json({ success: false, message: 'Cette ressource existe déjà.' });
      }

      if (res && !res.headersSent) {
        return res.status(error.status || (error.code ? 400 : 500)).json({
          success: false,
          message: error.message || 'Erreur lors de l\'opération.',
          code: error.code,
          detail: error.detail
        });
      }

      return next(error);
    }
  };
}
