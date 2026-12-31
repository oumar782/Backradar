import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withTenant } from '../tenant.js';
import {
  booleanField,
  dateField,
  enumField,
  idField,
  normalizeEnumToken,
  numberField,
  optionalText,
  parseBody,
  stripEmpty
} from '../validation.js';

const router = Router();
const rolesCommerciales = ['proprietaire', 'gerant', 'responsable_commercial'];
const rolesGestion = ['proprietaire', 'gerant'];
const idSchema = z.string().regex(/^[1-9]\d{0,18}$/);

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(100).optional()
});

const productFields = {
  nom: z.string().trim().min(1).max(255),
  reference_produit: optionalText(100, { nullable: false }),
  code_barres: optionalText(100),
  categorie: optionalText(100),
  fournisseur_id: idField({ nullable: true }),
  quantite_stock: numberField({ integer: true, min: 0, max: 1000000000 }),
  seuil_alerte: numberField({ integer: true, min: 0, max: 1000000000 }),
  stock_securite: numberField({ integer: true, min: 0, max: 1000000000 }),
  prix_vente: numberField({ min: 0, max: 999999999999 }),
  prix_achat: numberField({ min: 0, max: 999999999999 }),
  taux_tva: numberField({ min: 0, max: 100 }),
  date_expiration: dateField({ nullable: true }),
  emplacement: optionalText(100),
  type_produit: enumField(['produit', 'service']),
  suit_stock: booleanField(),
  statut: enumField(['actif', 'inactif', 'rupture', 'archive'])
};

const productCreateSchema = z.object(productFields);
const productUpdateSchema = z.object({
  ...productFields,
  nom: optionalText(255, { nullable: false })
});

const movementSchema = z.object({
  produit_id: idField({ required: true }),
  type_mouvement: z.preprocess(normalizeEnumToken, z.enum(['entree', 'sortie', 'ajustement', 'retour'])),
  quantite: numberField({ integer: true, min: -1000000000, max: 1000000000, required: true }).refine(value => value !== 0),
  motif: optionalText(1000, { nullable: false }),
  vente_id: idField({ nullable: true })
});

const saleSchema = z.object({
  client_id: idField({ nullable: true }),
  reference_vente: optionalText(50, { nullable: false }),
  canal: enumField(['boutique', 'site_web', 'marketplace', 'telephone', 'autre']),
  statut: enumField(['en_attente', 'confirmee', 'payee']),
  remise: numberField({ min: 0, max: 999999999999 }),
  frais_livraison: numberField({ min: 0, max: 999999999999 }),
  lignes: z.array(z.object({
    produit_id: idField({ required: true }),
    quantite: numberField({ integer: true, positive: true, max: 1000000, required: true }),
    remise_ligne: numberField({ min: 0, max: 999999999999 })
  })).min(1).max(200)
});

function validId(value) {
  const parsed = idSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ─── PRODUITS ───

router.get('/:commerceId/produits', withTenant(['proprietaire', 'gerant', 'responsable_commercial', 'comptable'], async ({ client, commerceId, role }, req) => {
  const parsed = parseBody(paginationSchema, req.query, 'GET produits');
  if (!parsed.ok) return { status: 400, body: { success: false, message: 'Paramètres invalides.' } };
  const query = parsed.data;
  const offset = (query.page - 1) * query.limit;
  const params = [commerceId];
  let search = '';
  if (query.search) {
    params.push(`%${query.search}%`);
    search = ` AND (nom ILIKE $${params.length} OR reference_produit ILIKE $${params.length} OR code_barres ILIKE $${params.length})`;
  }
  params.push(query.limit, offset);
  const costColumn = ['proprietaire', 'gerant', 'comptable'].includes(role) ? ',prix_achat' : '';
  const result = await client.query(
    `SELECT id,commerce_id,fournisseur_id,nom,reference_produit,code_barres,categorie,quantite_stock,seuil_alerte,stock_securite,
            prix_vente${costColumn},taux_tva,date_expiration,emplacement,statut,type_produit,suit_stock,created_at,updated_at
     FROM public.produits WHERE commerce_id=$1${search} ORDER BY nom,id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return { body: { success: true, data: result.rows, pagination: { page: query.page, limit: query.limit } } };
}));

router.post('/:commerceId/produits', withTenant(rolesGestion, async ({ client, commerceId }, req) => {
  const parsed = parseBody(productCreateSchema, req.body, 'POST produits');
  if (!parsed.ok) return parsed.error;

  const insertData = { ...parsed.data };
  insertData.type_produit ??= 'produit';
  insertData.suit_stock ??= insertData.type_produit !== 'service';
  insertData.reference_produit ??= `PRD-${randomUUID().slice(0, 8).toUpperCase()}`;

  const entries = Object.entries(insertData).filter(([, value]) => value !== undefined && value !== null);
  const columns = ['commerce_id', ...entries.map(([key]) => key)];
  const values = [commerceId, ...entries.map(([, value]) => value)];
  const placeholders = values.map((_, index) => `$${index + 1}`);

  const result = await client.query(
    `INSERT INTO public.produits (${columns.join(',')}) VALUES (${placeholders.join(',')})
     RETURNING id,commerce_id,fournisseur_id,nom,reference_produit,categorie,quantite_stock,seuil_alerte,prix_vente,prix_achat,statut`,
    values
  );
  return { status: 201, body: { success: true, data: result.rows[0] } };
}));

router.get('/:commerceId/produits/:productId', withTenant(['proprietaire', 'gerant', 'responsable_commercial', 'comptable'], async ({ client, commerceId, role }, req) => {
  const productId = validId(req.params.productId);
  if (!productId) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
  const result = await client.query(
    `SELECT id,commerce_id,fournisseur_id,nom,reference_produit,code_barres,categorie,quantite_stock,seuil_alerte,stock_securite,
            prix_vente${['proprietaire', 'gerant', 'comptable'].includes(role) ? ',prix_achat' : ''},taux_tva,date_expiration,emplacement,statut,type_produit,suit_stock
     FROM public.produits WHERE id=$1 AND commerce_id=$2`,
    [productId, commerceId]
  );
  if (!result.rows[0]) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
  return { body: { success: true, data: result.rows[0] } };
}));

const updateProductHandler = withTenant(rolesGestion, async ({ client, commerceId }, req) => {
  const productId = validId(req.params.productId);
  if (!productId) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };

  const parsed = parseBody(productUpdateSchema, req.body, 'PATCH produits');
  if (!parsed.ok) return parsed.error;

  const body = { ...parsed.data };
  if (body.type_produit === 'service' && body.suit_stock === undefined) body.suit_stock = false;

  const entries = Object.entries(body).filter(([, val]) => val !== undefined);
  if (!entries.length) return { status: 400, body: { success: false, message: 'Aucun champ à modifier.' } };

  const setters = entries.map(([column], index) => `${column}=$${index + 1}`);
  const values = entries.map(([, value]) => value ?? null);
  values.push(productId, commerceId);

  const result = await client.query(
    `UPDATE public.produits SET ${setters.join(',')},updated_at=now() WHERE id=$${values.length - 1} AND commerce_id=$${values.length}
     RETURNING id,commerce_id,nom,reference_produit,quantite_stock,prix_vente,prix_achat,statut`,
    values
  );
  if (!result.rows[0]) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
  return { body: { success: true, data: result.rows[0] } };
});

const deleteProductHandler = withTenant(rolesGestion, async ({ client, commerceId }, req) => {
  const productId = validId(req.params.productId);
  if (!productId) return { status: 403, body: { success: false, message: "Accès non autorisé à cette ressource." } };
  await client.query("SAVEPOINT delete_product");
  let before;
  try {
    before = await client.query("SELECT id,commerce_id,nom,reference_produit,statut FROM public.produits WHERE id=$1 AND commerce_id=$2", [productId, commerceId]);
    if (!before.rows[0]) { await client.query("ROLLBACK TO SAVEPOINT delete_product"); return { status: 403, body: { success: false, message: "Accès non autorisé à cette ressource." } }; }
    await client.query("DELETE FROM public.produits WHERE id=$1 AND commerce_id=$2", [productId, commerceId]);
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT delete_product").catch(() => {});
    if (error.code === "23503") return { status: 409, body: { success: false, message: "Suppression impossible : le produit est utilisé dans des ventes ou des mouvements de stock." } };
    throw error;
  }
  return { body: { success: true } };
});

router.route('/:commerceId/produits/:productId')
  .patch(updateProductHandler)
  .put(updateProductHandler)
  .delete(deleteProductHandler);

// ─── MOUVEMENTS DE STOCK ───

router.get('/:commerceId/mouvements-stock', withTenant(['proprietaire', 'gerant', 'responsable_commercial', 'comptable'], async ({ client, commerceId }, req) => {
  const parsed = parseBody(paginationSchema, req.query, 'GET mouvements-stock');
  if (!parsed.ok) return { status: 400, body: { success: false, message: 'Paramètres invalides.' } };
  const query = parsed.data;
  const result = await client.query(
    `SELECT m.id,m.commerce_id,m.produit_id,p.nom AS produit_nom,m.vente_id,m.type_mouvement,m.quantite,m.quantite_avant,m.quantite_apres,m.motif,m.created_at
     FROM public.mouvements_stock m JOIN public.produits p ON p.id=m.produit_id AND p.commerce_id=m.commerce_id
     WHERE m.commerce_id=$1 ORDER BY m.created_at DESC,m.id DESC LIMIT $2 OFFSET $3`,
    [commerceId, query.limit, (query.page - 1) * query.limit]
  );
  return { body: { success: true, data: result.rows, pagination: { page: query.page, limit: query.limit } } };
}));

router.post('/:commerceId/mouvements-stock', withTenant(rolesGestion, async ({ client, commerceId, user }, req) => {
  const rawBody = req.body && typeof req.body === 'object' ? req.body : {};
  const normalizedInput = {
    ...rawBody,
    produit_id: rawBody.produit_id ?? rawBody.produitId,
    type_mouvement: rawBody.type_mouvement ?? rawBody.type,
    motif: stripEmpty(rawBody.motif)
      ?? stripEmpty(rawBody.commentaire)
      ?? stripEmpty(rawBody.raison)
      ?? stripEmpty(rawBody.observation)
      ?? stripEmpty(rawBody.note)
      ?? stripEmpty(rawBody.description),
    vente_id: rawBody.vente_id ?? rawBody.venteId
  };
  console.log('[POST mouvements-stock] Reçu:', {
    keys: Object.keys(rawBody),
    type: normalizedInput.type_mouvement,
    quantite: rawBody.quantite,
    hasMotif: Boolean(normalizedInput.motif)
  });

  const parsed = parseBody(movementSchema, normalizedInput, 'POST mouvements-stock');
  if (!parsed.ok) return parsed.error;

  const body = { ...parsed.data };
  if (body.type_mouvement === 'sortie') body.quantite = -Math.abs(body.quantite);
  if (['entree', 'retour'].includes(body.type_mouvement)) body.quantite = Math.abs(body.quantite);
  body.motif ??= `Mouvement (${body.type_mouvement})`;

  const initialArgs = [commerceId, body.produit_id, body.type_mouvement, body.quantite, body.motif, body.vente_id ?? null, user.id];

  await client.query('SAVEPOINT movement_insert');
  try {
    const result = await client.query(
      `SELECT public.ajouter_mouvement_stock($1,$2,$3,$4,$5,$6,$7) AS id`,
      initialArgs
    );
    return { status: 201, body: { success: true, data: { id: result.rows[0].id } } };
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT movement_insert');
    const sig = await client.query(
      `SELECT pg_get_function_arguments(p.oid) AS args, p.proargnames
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'ajouter_mouvement_stock'`
    ).catch(() => ({ rows: [] }));

    const argMap = [
      ['commerce', commerceId],
      ['produit', body.produit_id],
      ['type', body.type_mouvement],
      ['quantite', body.quantite],
      ['qte', body.quantite],
      ['motif', body.motif],
      ['comment', body.motif],
      ['raison', body.motif],
      ['note', body.motif],
      ['remarque', body.motif],
      ['description', body.motif],
      ['libelle', body.motif],
      ['obs', body.motif],
      ['vente', body.vente_id ?? null],
      ['utilisateur', user.id],
      ['user', user.id],
      ['auteur', user.id],
      ['effectue', user.id],
      ['cree_par', user.id]
    ];

    for (const row of sig.rows) {
      const argNames = row?.proargnames;
      if (!Array.isArray(argNames) || !argNames.length) continue;
      console.error('[POST mouvements-stock] Signature SQL ajouter_mouvement_stock:', row);

      const namedArgs = [];
      for (const rawName of argNames) {
        const name = String(rawName);
        if (!/^[a-z_][a-z0-9_]*$/i.test(name)) continue;
        const lower = name.toLowerCase();
        const match = argMap.find(([key]) => lower.includes(key));
        if (match) namedArgs.push({ name, value: match[1] });
      }

      if (namedArgs.length === argNames.length) {
        const mapped = namedArgs.map(item => item.value);
        if (JSON.stringify(mapped) !== JSON.stringify(initialArgs)) {
          await client.query('SAVEPOINT movement_retry');
          try {
            const placeholders = mapped.map((_, index) => `$${index + 1}`).join(',');
            const retry = await client.query(
              `SELECT public.ajouter_mouvement_stock(${placeholders}) AS id`,
              mapped
            );
            return { status: 201, body: { success: true, data: { id: retry.rows[0].id } } };
          } catch {
            await client.query('ROLLBACK TO SAVEPOINT movement_retry');
          }
        }
      } else if (namedArgs.length >= 4) {
        await client.query('SAVEPOINT movement_retry_named');
        try {
          const namedPlaceholders = namedArgs.map((item, index) => `${item.name} => $${index + 1}`).join(',');
          const retry = await client.query(
            `SELECT public.ajouter_mouvement_stock(${namedPlaceholders}) AS id`,
            namedArgs.map(item => item.value)
          );
          return { status: 201, body: { success: true, data: { id: retry.rows[0].id } } };
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT movement_retry_named');
        }
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      const sigSummary = sig.rows.map(r => r.args).join(' | ') || 'none';
      error.message = `${error.message} [backend-diag: keys=${Object.keys(rawBody).join(',')}; motif=${JSON.stringify(body.motif)}; sig=${sigSummary}]`;
    }
    throw error;
  }
}));

// ─── VENTES ───

router.get('/:commerceId/ventes', withTenant(rolesCommerciales.concat('comptable'), async ({ client, commerceId, role }, req) => {
  const parsed = parseBody(paginationSchema, req.query, 'GET ventes');
  if (!parsed.ok) return { status: 400, body: { success: false, message: 'Paramètres invalides.' } };
  const query = parsed.data;
  const purchasePriceField = ['proprietaire', 'gerant', 'comptable'].includes(role) ? "'prix_unitaire_achat',l.prix_unitaire_achat," : '';
  const result = await client.query(
    `SELECT v.id,v.commerce_id,v.client_id,v.reference_vente,v.date_vente,v.heure_vente,v.canal,v.statut,v.montant_total_ht,v.montant_tva,
            v.montant_total_ttc,v.montant_remise,v.frais_livraison,v.montant_encaisse,v.montant_rembourse,
            COALESCE(jsonb_agg(jsonb_build_object('produit_id',l.produit_id,'quantite',l.quantite,'prix_unitaire_vente',l.prix_unitaire_vente,
              ${purchasePriceField}'montant_total_ligne',l.montant_total_ligne) ORDER BY l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::jsonb) AS lignes
     FROM public.ventes v LEFT JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
     WHERE v.commerce_id=$1 GROUP BY v.id ORDER BY v.heure_vente DESC,v.id DESC LIMIT $2 OFFSET $3`,
    [commerceId, query.limit, (query.page - 1) * query.limit]
  );
  return { body: { success: true, data: result.rows, pagination: { page: query.page, limit: query.limit } } };
}));

router.post('/:commerceId/ventes', withTenant(rolesCommerciales, async ({ client, commerceId, user }, req) => {
  const rawBody = req.body && typeof req.body === 'object' ? req.body : {};
  const rawLines = Array.isArray(rawBody.lignes) ? rawBody.lignes : (Array.isArray(rawBody.items) ? rawBody.items : rawBody.lignes);
  const normalizedSale = {
    ...rawBody,
    client_id: rawBody.client_id ?? rawBody.clientId,
    lignes: Array.isArray(rawLines)
      ? rawLines.map(line => (line && typeof line === 'object' ? {
          ...line,
          produit_id: line.produit_id ?? line.produitId,
          quantite: line.quantite ?? line.quantity ?? line.qte,
          remise_ligne: line.remise_ligne ?? line.remise
        } : line))
      : rawLines
  };
  const parsed = parseBody(saleSchema, normalizedSale, 'POST ventes');
  if (!parsed.ok) return parsed.error;

  const body = parsed.data;
  body.reference_vente ??= `VNT-${randomUUID().slice(0, 8).toUpperCase()}`;
  body.canal ??= 'boutique';
  body.statut ??= 'en_attente';
  body.remise ??= 0;
  body.frais_livraison ??= 0;
  const lignes = body.lignes.map(line => ({ ...line, remise_ligne: line.remise_ligne ?? 0 }));

  const created = await client.query(
    `SELECT public.creer_vente($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) AS id`,
    [commerceId, body.client_id ?? null, body.reference_vente, body.canal, body.statut, body.remise, body.frais_livraison, JSON.stringify(lignes), user.id]
  );
  const sale = await client.query(
    `SELECT id,commerce_id,client_id,reference_vente,date_vente,heure_vente,canal,statut,montant_total_ht,montant_tva,montant_total_ttc,montant_remise,frais_livraison,montant_encaisse
     FROM public.ventes WHERE id=$1 AND commerce_id=$2`,
    [created.rows[0].id, commerceId]
  );
  return { status: 201, body: { success: true, data: sale.rows[0] } };
}));

router.post('/:commerceId/ventes/:saleId/annuler', withTenant(rolesGestion, async ({ client, commerceId, user }, req) => {
  const saleId = validId(req.params.saleId);
  if (!saleId) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
  await client.query('SELECT public.annuler_vente($1,$2,$3)', [commerceId, saleId, user.id]);
  return { body: { success: true } };
}));

export default router;