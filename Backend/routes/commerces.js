import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { withAuthenticatedUser, withTenant } from '../tenant.js';
import { optionalText, parseBody, stripEmpty } from '../validation.js';

const router = Router();

/**
 * Génère un slug URL-safe à partir d'un nom :
 * - minuscules
 * - suppression des accents
 * - remplacement des caractères non alphanumériques par des tirets
 * - suppression des tirets en début/fin
 * - troncature à 255 caractères
 */
function slugify(input) {
  return String(input)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // retire les accents
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 255);
}

/**
 * Schéma de création d'un commerce.
 *
 * ⚠️ `.strict()` a été retiré volontairement : le formulaire d'onboarding
 * envoie des champs supplémentaires (adresse, date_ouverture, nombre_employes,
 * horaires_ouverture, objectif) qui ne sont pas encore stockés en base.
 * Sans `.strict()`, ces champs sont simplement ignorés au lieu de rejeter la requête.
 *
 * ⚠️ `slug` est `.optional()` : s'il n'est pas fourni par le frontend,
 * il est généré automatiquement à partir du nom via `slugify()`.
 */
const commerceFields = {
  nom: z.string().trim().min(1).max(255),
  slug: z.preprocess(stripEmpty, z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(255).optional()),
  secteur: optionalText(100),
  type_commerce: optionalText(50),
  ville: optionalText(100),
  pays: optionalText(100, { nullable: false }),
  devise: z.preprocess(stripEmpty, z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional()),
  fuseau_horaire: optionalText(64, { nullable: false })
};

const createSchema = z.object(commerceFields);
const updateSchema = z.object({
  ...commerceFields,
  nom: optionalText(255, { nullable: false })
}).omit({ slug: true });

// ─── GET / : liste des commerces de l'utilisateur ───
router.get('/', requireAuth, withAuthenticatedUser(async ({ client, user }) => {
  const result = await client.query(
    `SELECT DISTINCT c.id,c.nom,c.slug,c.secteur,c.type_commerce,c.ville,c.pays,c.devise,c.fuseau_horaire,c.actif,
       CASE WHEN c.proprietaire_id=$1 THEN 'proprietaire'::public.role_utilisateur ELSE m.role END AS role
     FROM public.commerces c LEFT JOIN public.membres_commerce m
       ON m.commerce_id=c.id AND m.utilisateur_id=$1 AND m.statut='actif'
     WHERE c.proprietaire_id=$1 OR m.id IS NOT NULL ORDER BY c.nom,c.id`,
    [user.id]
  );
  return { body: { success: true, data: result.rows } };
}));

// ─── POST / : création d'un commerce ───
router.post('/', requireAuth, async (req, res, next) => {
  const parsed = parseBody(createSchema, req.body, 'COMMERCES');
  if (!parsed.ok) return res.status(400).json(parsed.error.body);

  // Génère le slug à partir du nom s'il n'est pas fourni
  const body = {
    ...parsed.data,
    pays: parsed.data.pays || 'Maroc',
    devise: parsed.data.devise || 'MAD',
    fuseau_horaire: parsed.data.fuseau_horaire || 'Africa/Casablanca'
  };
  const slug = (body.slug && body.slug.trim()) || slugify(body.nom);
  if (!slug) {
    return res.status(400).json({
      success: false,
      message: 'Impossible de générer un identifiant URL à partir du nom fourni.'
    });
  }

  async function insertCommerce(client, userId, targetSlug) {
    const result = await client.query(
      `INSERT INTO public.commerces(proprietaire_id,nom,slug,secteur,type_commerce,ville,pays,devise,fuseau_horaire)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id,nom,slug,secteur,type_commerce,ville,pays,devise,fuseau_horaire,actif`,
      [userId, body.nom, targetSlug, body.secteur ?? null, body.type_commerce ?? null, body.ville ?? null, body.pays, body.devise, body.fuseau_horaire]
    );
    await client.query(
      `INSERT INTO public.membres_commerce(commerce_id,utilisateur_id,role,statut,date_acceptation)
       VALUES($1,$2,'proprietaire','actif',now())`,
      [result.rows[0].id, userId]
    );
    return { status: 201, body: { success: true, data: { ...result.rows[0], role: 'proprietaire' } } };
  }

  return withAuthenticatedUser(async ({ client, user }) => {
    await client.query('SAVEPOINT commerce_insert');
    try {
      return await insertCommerce(client, user.id, slug);
    } catch (error) {
      // Gestion de la collision sur le slug (contrainte UNIQUE)
      if (error?.code === '23505' && String(error?.constraint || '').includes('slug')) {
        await client.query('ROLLBACK TO SAVEPOINT commerce_insert');
        const uniqueSlug = `${slug.slice(0, 240)}-${Math.random().toString(36).slice(2, 7)}`;
        return await insertCommerce(client, user.id, uniqueSlug);
      }
      throw error;
    }
  })(req, res, next);
});

// ─── GET /:commerceId : détail d'un commerce ───
router.get('/:commerceId', requireAuth, withTenant(['proprietaire', 'gerant', 'responsable_commercial', 'comptable'], async ({ client, commerceId, role }) => {
  const result = await client.query(
    `SELECT id,nom,slug,secteur,type_commerce,adresse,ville,pays,date_creation,nombre_employes,horaires_ouverture,devise,fuseau_horaire,objectif_principal,actif
     FROM public.commerces WHERE id=$1`,
    [commerceId]
  );
  if (!result.rows[0]) {
    return { status: 404, body: { success: false, message: 'Commerce introuvable.' } };
  }
  return { body: { success: true, data: { ...result.rows[0], role } } };
}));

// ─── PATCH /:commerceId : mise à jour d'un commerce ───
const updateCommerceHandler = withTenant(['proprietaire'], async ({ client, commerceId }, req) => {
  const parsed = parseBody(updateSchema, req.body, 'PATCH commerces');
  if (!parsed.ok) return parsed.error;
  const allowedFields = ['nom', 'secteur', 'type_commerce', 'ville', 'pays', 'devise', 'fuseau_horaire'];
  const entries = Object.entries(parsed.data).filter(([field, value]) => allowedFields.includes(field) && value !== undefined);
  if (!entries.length) return { status: 400, body: { success: false, message: 'Aucun champ à modifier.' } };
  const setters = entries.map(([field], index) => `${field}=$${index + 1}`);
  const values = entries.map(([, value]) => value ?? null);
  values.push(commerceId);
  const result = await client.query(
    `UPDATE public.commerces SET ${setters.join(',')},updated_at=now() WHERE id=$${values.length}
     RETURNING id,nom,slug,secteur,type_commerce,ville,pays,devise,fuseau_horaire,actif`,
    values
  );
  return { body: { success: true, data: result.rows[0] } };
});

router.route('/:commerceId')
  .patch(requireAuth, updateCommerceHandler)
  .put(requireAuth, updateCommerceHandler);

export default router;