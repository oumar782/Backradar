import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withTenant } from '../tenant.js';
import {
  booleanField,
  dateField,
  enumField,
  idField,
  numberField,
  optionalEmail,
  optionalText,
  parseBody,
  stripEmpty,
  stringArrayField
} from '../validation.js';

const router = Router();
const rolesCommerciales = ['proprietaire', 'gerant', 'responsable_commercial'];
const rolesFinances = ['proprietaire', 'gerant', 'comptable'];
const rolesGestion = ['proprietaire', 'gerant'];
const pageSchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50), search: z.string().trim().max(100).optional() });

const resources = {
  fournisseurs: {
    table: 'fournisseurs', search: ['nom', 'personne_contact', 'email'], roles: rolesGestion, readRoles: ['proprietaire', 'gerant', 'responsable_commercial'],
    fields: {
      nom: optionalText(255, { nullable: false }), personne_contact: optionalText(255),
      telephone: optionalText(30), email: optionalEmail(255),
      adresse: optionalText(4000), delai_livraison_jours: numberField({ integer: true, min: 0, max: 3650, nullable: true }), actif: booleanField()
    }, required: ['nom']
  },
  clients: {
    table: 'clients', search: ['prenom', 'nom', 'email', 'telephone'], roles: rolesCommerciales, readRoles: rolesCommerciales,
    fields: {
      prenom: optionalText(100), nom: optionalText(100),
      email: optionalEmail(255), telephone: optionalText(30),
      adresse: optionalText(4000), ville: optionalText(100),
      segment: enumField(['nouveau', 'regulier', 'fidele', 'inactif', 'vip']), consentement_whatsapp: booleanField(),
      consentement_sms: booleanField(), consentement_email: booleanField(), actif: booleanField()
    }, required: []
  },
  depenses: {
    table: 'depenses', search: ['reference_depense', 'libelle', 'categorie'], roles: rolesFinances, readRoles: rolesFinances,
    fields: {
      reference_depense: optionalText(50, { nullable: false }), libelle: optionalText(255, { nullable: false }), categorie: optionalText(100),
      montant: numberField({ positive: true, max: 999999999999 }), type: enumField(['fixe', 'variable']), date_depense: dateField(),
      statut: enumField(['en_attente', 'normal', 'annulee']), fournisseur_id: idField({ nullable: true }), commentaire: optionalText(4000)
    },
    defaults: { type: 'variable', statut: 'normal' },
    autoDateField: 'date_depense',
    autoReference: { field: 'reference_depense', prefix: 'DEP' },
    required: ['libelle', 'montant']
  },
  charges: {
    table: 'charges', search: ['reference_charge', 'libelle', 'categorie'], roles: rolesFinances, readRoles: rolesFinances,
    fields: {
      reference_charge: optionalText(50, { nullable: false }), libelle: optionalText(255, { nullable: false }), categorie: optionalText(100),
      montant: numberField({ positive: true, max: 999999999999 }), type: enumField(['fixe', 'variable']),
      frequence: enumField(['hebdomadaire', 'mensuel', 'trimestriel', 'annuel']), date_debut: dateField(),
      prochaine_echeance: dateField({ nullable: true }), statut: enumField(['active', 'suspendue', 'terminee'])
    },
    defaults: { type: 'fixe', frequence: 'mensuel', statut: 'active' },
    autoDateField: 'date_debut',
    autoReference: { field: 'reference_charge', prefix: 'CHG' },
    required: ['libelle', 'montant']
  },
  campagnes: {
    table: 'campagnes_marketing', search: ['nom', 'objectif'], roles: rolesCommerciales, readRoles: rolesCommerciales,
    fields: {
      nom: optionalText(255, { nullable: false }), canal: enumField(['facebook', 'instagram', 'tiktok', 'google', 'email', 'sms', 'autre']),
      budget: numberField({ min: 0, max: 999999999999 }), date_debut: dateField({ nullable: true }), date_fin: dateField({ nullable: true }),
      objectif: optionalText(100), produits_cibles: stringArrayField(500, 100),
      segments_cibles: stringArrayField(100, 100), statut: enumField(['brouillon', 'active', 'terminee', 'archivee'])
    },
    defaults: { canal: 'facebook', budget: 0, statut: 'brouillon' },
    required: ['nom']
  },
  objectifs: {
    table: 'objectifs', search: ['titre', 'type_objectif'], roles: rolesGestion, readRoles: rolesGestion,
    fields: {
      titre: optionalText(255, { nullable: false }), type_objectif: optionalText(50, { nullable: false }),
      valeur_cible: numberField({ min: 0, max: 999999999999 }), date_debut: dateField(), date_fin: dateField(),
      statut: optionalText(30, { nullable: false })
    },
    defaults: { valeur_cible: 0, statut: 'en_cours' },
    required: ['titre', 'type_objectif', 'date_debut', 'date_fin']
  }
};

function normalizeFrequence(value) {
  const cleaned = stripEmpty(value);
  if (typeof cleaned !== 'string') return cleaned;
  const map = {
    hebdomadaire: 'hebdomadaire',
    mensuel: 'mensuel',
    mensuelle: 'mensuel',
    trimestriel: 'trimestriel',
    trimestrielle: 'trimestriel',
    annuel: 'annuel',
    annuelle: 'annuel'
  };
  return map[cleaned.trim().toLowerCase()] || cleaned;
}

function normalizeResourceInput(path, rawBody) {
  const body = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody) ? { ...rawBody } : {};
  if (path === 'fournisseurs') {
    body.personne_contact ??= body.contact;
    body.telephone ??= body.tel ?? body.phone;
  } else if (path === 'clients') {
    body.telephone ??= body.tel ?? body.phone;
  } else if (path === 'depenses') {
    body.libelle ??= body.nom ?? body.titre ?? body.description;
    body.fournisseur_id ??= body.fournisseurId;
    body.commentaire ??= body.motif ?? body.note;
  } else if (path === 'charges') {
    body.libelle ??= body.nom ?? body.titre ?? body.description;
    if (body.frequence !== undefined) body.frequence = normalizeFrequence(body.frequence);
  } else if (path === 'campagnes') {
    body.nom ??= body.titre;
  } else if (path === 'objectifs') {
    body.titre ??= body.nom ?? body.libelle;
    body.type_objectif ??= body.type;
  }
  return body;
}

function schemaFor(config) {
  return z.object(config.fields);
}

async function audit(client, { commerceId, userId, req, action, table, recordId, before, after }) {
  const redact = row => row && Object.fromEntries(Object.entries(row).map(([field, value]) => [
    field,
    ['email', 'telephone', 'adresse', 'numero_destinataire'].includes(field) && value ? '[REDACTED]' : value
  ]));
  await client.query('SAVEPOINT audit_log');
  try {
    await client.query(
      `INSERT INTO public.journal_audit(commerce_id,utilisateur_id,action,table_concernee,enregistrement_id,donnees_avant,donnees_apres,adresse_ip,user_agent)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9)`,
      [commerceId, userId, action, table, recordId, before ? JSON.stringify(redact(before)) : null, after ? JSON.stringify(redact(after)) : null, req.ip, (req.get('user-agent') || '').slice(0, 500) || null]
    );
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT audit_log').catch(() => {});
    console.warn('[AUDIT IGNORED]', { table, action, code: error.code, message: error.message });
  }
}

for (const [path, config] of Object.entries(resources)) {
  const selectFields = Object.keys(config.fields).join(',');
  router.get(`/:commerceId/${path}`, withTenant(config.readRoles, async ({ client, commerceId }, req) => {
    const parsed = parseBody(pageSchema, req.query, `GET ${path}`);
    if (!parsed.ok) return { status: 400, body: { success: false, message: 'Paramètres invalides.' } };
    const query = parsed.data;
    const values = [commerceId];
    let whereSearch = '';
    if (query.search) {
      values.push(`%${query.search}%`);
      const marker = `$${values.length}`;
      whereSearch = ` AND (${config.search.map(field => `COALESCE(${field}::text,'') ILIKE ${marker}`).join(' OR ')})`;
    }
    values.push(query.limit, (query.page - 1) * query.limit);
    const result = await client.query(
      `SELECT id,commerce_id,${selectFields},created_at,updated_at FROM public.${config.table}
       WHERE commerce_id=$1${whereSearch} ORDER BY id DESC LIMIT $${values.length-1} OFFSET $${values.length}`,
      values
    );
    return { body: { success: true, data: result.rows, pagination: { page: query.page, limit: query.limit } } };
  }));

  router.post(`/:commerceId/${path}`, withTenant(config.roles, async ({ client, commerceId, user }, req) => {
    const normalizedInput = normalizeResourceInput(path, req.body);
    const parsed = parseBody(schemaFor(config), normalizedInput, `POST ${path}`);
    if (!parsed.ok) return parsed.error;

    const body = { ...parsed.data };
    for (const [field, defaultValue] of Object.entries(config.defaults || {})) {
      body[field] ??= defaultValue;
    }
    if (config.autoReference) {
      body[config.autoReference.field] ??= `${config.autoReference.prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
    }
    if (config.autoDateField) {
      body[config.autoDateField] ??= new Date().toISOString().slice(0, 10);
    }

    const missingFields = config.required.filter(field => body[field] === undefined || body[field] === null);
    if (missingFields.length) {
      return { status: 400, body: { success: false, message: 'Données invalides.', fields: missingFields } };
    }
    if (path === 'clients' && !body.prenom && !body.nom && !body.email && !body.telephone) {
      return { status: 400, body: { success: false, message: 'Un nom, un email ou un téléphone est requis.' } };
    }

    const entries = Object.entries(body).filter(([, value]) => value !== undefined && value !== null);
    const names = ['commerce_id', ...entries.map(([field]) => field)];
    const values = [commerceId, ...entries.map(([, value]) => value)];
    const placeholders = values.map((_, index) => `$${index + 1}`);
    const result = await client.query(
      `INSERT INTO public.${config.table}(${names.join(',')}) VALUES(${placeholders.join(',')}) RETURNING id,commerce_id,${selectFields}`,
      values
    );
    if (path === 'depenses') await synchronizeOperationalAlerts(client, commerceId, { financeAllowed: true });
    await audit(client, { commerceId, userId: user.id, req, action: 'create', table: config.table, recordId: result.rows[0].id, after: result.rows[0] });
    return { status: 201, body: { success: true, data: result.rows[0] } };
  }));

  router.get(`/:commerceId/${path}/:recordId`, withTenant(config.readRoles, async ({ client, commerceId }, req) => {
    if (!/^[1-9]\d{0,18}$/.test(req.params.recordId)) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
    const result = await client.query(
      `SELECT id,commerce_id,${selectFields},created_at,updated_at FROM public.${config.table} WHERE id=$1 AND commerce_id=$2`,
      [req.params.recordId, commerceId]
    );
    if (!result.rows[0]) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
    return { body: { success: true, data: result.rows[0] } };
  }));

  const updateHandler = withTenant(config.roles, async ({ client, commerceId, user }, req) => {
    if (!/^[1-9]\d{0,18}$/.test(req.params.recordId)) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
    const normalizedInput = normalizeResourceInput(path, req.body);
    const parsed = parseBody(schemaFor(config), normalizedInput, `PATCH ${path}`);
    if (!parsed.ok) return parsed.error;
    const entries = Object.entries(parsed.data).filter(([, value]) => value !== undefined);
    if (!entries.length) return { status: 400, body: { success: false, message: 'Aucun champ à modifier.' } };
    const before = await client.query(`SELECT id,commerce_id,${selectFields} FROM public.${config.table} WHERE id=$1 AND commerce_id=$2 FOR UPDATE`, [req.params.recordId, commerceId]);
    if (!before.rows[0]) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
    const setters = entries.map(([field], index) => `${field}=$${index + 1}`);
    const values = entries.map(([, value]) => value ?? null);
    values.push(req.params.recordId, commerceId);
    const result = await client.query(
      `UPDATE public.${config.table} SET ${setters.join(',')},updated_at=now() WHERE id=$${values.length-1} AND commerce_id=$${values.length} RETURNING id,commerce_id,${selectFields}`,
      values
    );
    if (path === 'depenses') await synchronizeOperationalAlerts(client, commerceId, { financeAllowed: true });
    await audit(client, { commerceId, userId: user.id, req, action: 'update', table: config.table, recordId: result.rows[0].id, before: before.rows[0], after: result.rows[0] });
    return { body: { success: true, data: result.rows[0] } };
  });

  const deleteHandler = withTenant(config.roles, async ({ client, commerceId, user }, req) => {
    if (!/^[1-9]\d{0,18}$/.test(req.params.recordId)) return { status: 403, body: { success: false, message: "Accès non autorisé à cette ressource." } };
    await client.query("SAVEPOINT delete_resource");
    let before;
    try {
      before = await client.query("SELECT id,commerce_id," + selectFields + " FROM public." + config.table + " WHERE id=$1 AND commerce_id=$2", [req.params.recordId, commerceId]);
      if (!before.rows[0]) { await client.query("ROLLBACK TO SAVEPOINT delete_resource"); return { status: 403, body: { success: false, message: "Accès non autorisé à cette ressource." } }; }
      await client.query("DELETE FROM public." + config.table + " WHERE id=$1 AND commerce_id=$2", [req.params.recordId, commerceId]);
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT delete_resource").catch(() => {});
      if (error.code === "23503") return { status: 409, body: { success: false, message: "Suppression impossible : cet enregistrement est encore lié à d’autres données." } };
      throw error;
    }
    await audit(client, { commerceId, userId: user.id, req, action: "delete", table: config.table, recordId: req.params.recordId, before: before.rows[0] });
    return { body: { success: true } };
  });

  router.route(`/:commerceId/${path}/:recordId`)
    .patch(updateHandler)
    .put(updateHandler)
    .delete(deleteHandler);
}

export async function synchronizeOperationalAlerts(client, commerceId, { financeAllowed = true } = {}) {
  await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [commerceId]);
  await client.query(
    `INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation)
     SELECT p.commerce_id,'stock_bas',CASE WHEN p.quantite_stock=0 THEN 'critique'::public.niveau_alerte ELSE 'eleve'::public.niveau_alerte END,
       CASE WHEN p.quantite_stock=0 THEN 'Rupture de stock : '||p.nom ELSE 'Seuil de stock atteint : '||p.nom END,
       'Stock actuel : '||p.quantite_stock||' · seuil configuré : '||p.seuil_alerte,
       jsonb_build_object('produit_id',p.id,'quantite_stock',p.quantite_stock,'seuil_alerte',p.seuil_alerte),
       'Vérifier les ventes récentes et planifier un réapprovisionnement.'
     FROM public.produits p WHERE p.commerce_id=$1 AND p.statut='actif' AND p.suit_stock AND p.quantite_stock<=p.seuil_alerte
       AND NOT EXISTS(SELECT 1 FROM public.alertes a WHERE a.commerce_id=p.commerce_id AND a.type_alerte='stock_bas' AND a.donnees_contexte->>'produit_id'=p.id::text AND (a.statut IN ('nouvelle','vue','en_cours') OR (a.statut IN ('resolue','ignoree') AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false')))
     ON CONFLICT DO NOTHING`, [commerceId]);
  await client.query(
    `UPDATE public.alertes a SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='stock_bas' AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT EXISTS(SELECT 1 FROM public.produits p WHERE p.id::text=a.donnees_contexte->>'produit_id' AND p.commerce_id=a.commerce_id
         AND p.statut='actif' AND p.suit_stock AND p.quantite_stock<=p.seuil_alerte)`, [commerceId]);
  await client.query(
    `INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation)
     SELECT p.commerce_id,'expiration_produit',CASE WHEN p.date_expiration<current_date THEN 'critique'::public.niveau_alerte WHEN p.date_expiration<=current_date+7 THEN 'eleve'::public.niveau_alerte ELSE 'moyen'::public.niveau_alerte END,
       CASE WHEN p.date_expiration<current_date THEN 'Produit expiré : '||p.nom ELSE 'Expiration proche : '||p.nom END,
       'Date d’expiration enregistrée : '||to_char(p.date_expiration,'DD/MM/YYYY'),
       jsonb_build_object('produit_id',p.id,'date_expiration',p.date_expiration),
       'Contrôler le lot et décider de sa mise en vente, de son retrait ou de sa destruction.'
     FROM public.produits p WHERE p.commerce_id=$1 AND p.statut='actif' AND p.date_expiration IS NOT NULL AND p.date_expiration<=current_date+30
       AND NOT EXISTS(SELECT 1 FROM public.alertes a WHERE a.commerce_id=p.commerce_id AND a.type_alerte='expiration_produit' AND a.donnees_contexte->>'produit_id'=p.id::text AND (a.statut IN ('nouvelle','vue','en_cours') OR (a.statut IN ('resolue','ignoree') AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false')))
     ON CONFLICT DO NOTHING`, [commerceId]);
  await client.query(
    `UPDATE public.alertes a SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='expiration_produit' AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT EXISTS(SELECT 1 FROM public.produits p WHERE p.id::text=a.donnees_contexte->>'produit_id' AND p.commerce_id=a.commerce_id
         AND p.statut='actif' AND p.date_expiration IS NOT NULL AND p.date_expiration<=current_date+30)`, [commerceId]);
  await client.query(
    `INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation)
     SELECT c.commerce_id,'echeance_charge',CASE WHEN c.prochaine_echeance<current_date THEN 'critique'::public.niveau_alerte WHEN c.prochaine_echeance<=current_date+3 THEN 'eleve'::public.niveau_alerte ELSE 'moyen'::public.niveau_alerte END,
       CASE WHEN c.prochaine_echeance<current_date THEN 'Charge en retard : '||c.libelle ELSE 'Échéance de charge proche : '||c.libelle END,
       'Montant : '||to_char(c.montant,'FM999G999G990D00')||' · échéance : '||to_char(c.prochaine_echeance,'DD/MM/YYYY'),
       jsonb_build_object('charge_id',c.id,'date_echeance',c.prochaine_echeance,'montant',c.montant),
       'Vérifier le paiement et enregistrer la période concernée.'
     FROM public.charges c WHERE c.commerce_id=$1 AND c.statut='active' AND c.prochaine_echeance IS NOT NULL AND c.prochaine_echeance<=current_date+7
       AND NOT EXISTS(SELECT 1 FROM public.alertes a WHERE a.commerce_id=c.commerce_id AND a.type_alerte='echeance_charge' AND a.donnees_contexte->>'charge_id'=c.id::text AND (a.statut IN ('nouvelle','vue','en_cours') OR (a.statut IN ('resolue','ignoree') AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false')))
     ON CONFLICT DO NOTHING`, [commerceId]);
  await client.query(
    `UPDATE public.alertes a SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='echeance_charge' AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT EXISTS(SELECT 1 FROM public.charges c WHERE c.id::text=a.donnees_contexte->>'charge_id' AND c.commerce_id=a.commerce_id
         AND c.statut='active' AND c.prochaine_echeance IS NOT NULL AND c.prochaine_echeance<=current_date+7)`, [commerceId]);
  await client.query(
    `INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation)
     SELECT c.commerce_id,'fin_campagne','moyen','Fin de campagne proche : '||c.nom,
       'La campagne se termine le '||to_char(c.date_fin,'DD/MM/YYYY'),jsonb_build_object('campagne_id',c.id,'date_fin',c.date_fin),
       'Vérifier les performances et décider de clôturer ou prolonger la campagne.'
     FROM public.campagnes_marketing c WHERE c.commerce_id=$1 AND c.statut='active' AND c.date_fin IS NOT NULL AND c.date_fin<=current_date+7
       AND NOT EXISTS(SELECT 1 FROM public.alertes a WHERE a.commerce_id=c.commerce_id AND a.type_alerte='fin_campagne' AND a.donnees_contexte->>'campagne_id'=c.id::text AND (a.statut IN ('nouvelle','vue','en_cours') OR (a.statut IN ('resolue','ignoree') AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false')))
     ON CONFLICT DO NOTHING`, [commerceId]);
  await client.query(
    `UPDATE public.alertes a SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='fin_campagne' AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT EXISTS(SELECT 1 FROM public.campagnes_marketing c WHERE c.id::text=a.donnees_contexte->>'campagne_id' AND c.commerce_id=a.commerce_id
         AND c.statut='active' AND c.date_fin IS NOT NULL AND c.date_fin<=current_date+7)`, [commerceId]);

  if (!financeAllowed) return;

  // Dépense atypique: médiane + 3 écarts-types robustes (1,4826 × MAD)
  // des dépenses antérieures du commerce, avec comparaison intra-journée par ID.
  await client.query(
    `WITH atypiques AS (
       SELECT d.id,d.commerce_id,d.libelle,d.categorie,d.montant,d.date_depense,b.observations,b.mediane,b.mad
       FROM public.depenses d
       JOIN LATERAL (
         SELECT s.observations,s.mediane,
           (SELECT percentile_cont(0.5) WITHIN GROUP(ORDER BY abs(h2.montant-s.mediane))
            FROM public.depenses h2 WHERE h2.commerce_id=d.commerce_id AND h2.statut='normal'
              AND h2.date_depense>=d.date_depense-120
              AND (h2.date_depense<d.date_depense OR (h2.date_depense=d.date_depense AND h2.id<d.id))) AS mad
         FROM (
           SELECT COUNT(*) AS observations,percentile_cont(0.5) WITHIN GROUP(ORDER BY h.montant) AS mediane
           FROM public.depenses h WHERE h.commerce_id=d.commerce_id AND h.statut='normal'
             AND h.date_depense>=d.date_depense-120
             AND (h.date_depense<d.date_depense OR (h.date_depense=d.date_depense AND h.id<d.id))
         ) s
       ) b ON b.observations>=1
       WHERE d.commerce_id=$1 AND d.statut='normal' AND d.date_depense>=current_date-30 AND d.date_depense<=current_date
         AND d.montant > CASE WHEN b.mad=0 THEN b.mediane*3 ELSE b.mediane+3*1.4826*b.mad END
     )
     INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,impact_marge,recommandation)
     SELECT a.commerce_id,'depense_atypique','eleve'::public.niveau_alerte,'Dépense atypique : '||a.libelle,
       'Montant '||to_char(a.montant,'FM999G999G990D00')||' · médiane commerce '||to_char(a.mediane,'FM999G999G990D00')||' · '||a.observations||' dépenses antérieures comparables · date '||to_char(a.date_depense,'DD/MM/YYYY'),
       jsonb_build_object('depense_id',a.id,'categorie',a.categorie,'montant',a.montant,'mediane_historique',a.mediane,'mad_historique',a.mad,'observations_historiques',a.observations,'fenetre_historique_jours',120,'fenetre_detection_jours',30),
       a.montant-a.mediane,'Vérifier la pièce justificative, la catégorie et le montant avant clôture comptable.'
     FROM atypiques a
     WHERE NOT EXISTS(SELECT 1 FROM public.alertes x WHERE x.commerce_id=a.commerce_id AND x.type_alerte='depense_atypique' AND x.donnees_contexte->>'depense_id'=a.id::text
       AND (x.statut IN ('nouvelle','vue','en_cours') OR (x.statut IN ('resolue','ignoree') AND COALESCE(x.donnees_contexte->>'condition_active','true')<>'false')))
     ON CONFLICT DO NOTHING`, [commerceId]);
  await client.query(
    `UPDATE public.alertes a SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,
       date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,
       donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='depense_atypique' AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT EXISTS(
         SELECT 1 FROM public.depenses d
         JOIN LATERAL (
           SELECT s.observations,s.mediane,
             (SELECT percentile_cont(0.5) WITHIN GROUP(ORDER BY abs(h2.montant-s.mediane))
              FROM public.depenses h2 WHERE h2.commerce_id=d.commerce_id AND h2.statut='normal'
                AND h2.date_depense>=d.date_depense-120
                AND (h2.date_depense<d.date_depense OR (h2.date_depense=d.date_depense AND h2.id<d.id))) AS mad
           FROM (
             SELECT COUNT(*) AS observations,percentile_cont(0.5) WITHIN GROUP(ORDER BY h.montant) AS mediane
             FROM public.depenses h WHERE h.commerce_id=d.commerce_id AND h.statut='normal'
               AND h.date_depense>=d.date_depense-120
               AND (h.date_depense<d.date_depense OR (h.date_depense=d.date_depense AND h.id<d.id))
           ) s
         ) b ON b.observations>=1
         WHERE d.id::text=a.donnees_contexte->>'depense_id' AND d.commerce_id=a.commerce_id AND d.statut='normal'
           AND d.date_depense>=current_date-30 AND d.date_depense<=current_date
           AND d.montant>CASE WHEN b.mad=0 THEN b.mediane*3 ELSE b.mediane+3*1.4826*b.mad END
       )`, [commerceId]);

  // Une vente avec une marge de ligne totale négative est un fait comptable vérifiable.
  await client.query(
    `INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,impact_marge,recommandation)
     SELECT v.commerce_id,'vente_marge_negative','eleve'::public.niveau_alerte,'Vente à marge brute négative : '||v.reference_vente,
       'La somme des marges de ligne est négative : '||to_char(SUM(l.marge_ligne),'FM999G999G990D00')||'.',
       jsonb_build_object('vente_id',v.id,'reference_vente',v.reference_vente,'date_vente',v.date_vente,'marge_brute_lignes',SUM(l.marge_ligne)),
       -SUM(l.marge_ligne),'Vérifier prix de vente, prix d’achat, remises et données des lignes de vente.'
     FROM public.ventes v JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
     WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=current_date-30 AND v.date_vente<current_date
     GROUP BY v.id,v.commerce_id,v.reference_vente,v.date_vente
     HAVING SUM(l.marge_ligne)<0
       AND NOT EXISTS(SELECT 1 FROM public.alertes x WHERE x.commerce_id=v.commerce_id AND x.type_alerte='vente_marge_negative' AND x.donnees_contexte->>'vente_id'=v.id::text
         AND (x.statut IN ('nouvelle','vue','en_cours') OR (x.statut IN ('resolue','ignoree') AND COALESCE(x.donnees_contexte->>'condition_active','true')<>'false')))
     ON CONFLICT DO NOTHING`, [commerceId]);
  await client.query(
    `UPDATE public.alertes a SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,
       date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,
       donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='vente_marge_negative' AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT EXISTS(SELECT 1 FROM public.ventes v JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
         WHERE v.id::text=a.donnees_contexte->>'vente_id' AND v.commerce_id=a.commerce_id AND v.statut IN ('confirmee','payee')
           AND v.date_vente>=current_date-30 AND v.date_vente<current_date GROUP BY v.id HAVING SUM(l.marge_ligne)<0)`, [commerceId]);

  // ROAS inférieur à 1: dépenses de campagne supérieures au CA attribué saisi.
  await client.query(
    `WITH rendement AS (
       SELECT c.id,c.commerce_id,c.nom,COALESCE(SUM(pc.depense),0) AS depenses,COALESCE(SUM(pc.chiffre_affaires_attribue),0) AS ca_attribue
       FROM public.campagnes_marketing c JOIN public.performances_campagnes pc ON pc.campagne_id=c.id AND pc.commerce_id=c.commerce_id
         AND pc.date_performance>=current_date-30 AND pc.date_performance<current_date
       WHERE c.commerce_id=$1 GROUP BY c.id,c.commerce_id,c.nom
     )
     INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,impact_chiffre_affaires,recommandation)
     SELECT r.commerce_id,'campagne_roas_sous_1','moyen'::public.niveau_alerte,'Dépenses supérieures au CA attribué : '||r.nom,
       'Période 30 jours · dépenses saisies '||to_char(r.depenses,'FM999G999G990D00')||' · CA attribué saisi '||to_char(r.ca_attribue,'FM999G999G990D00')||' · ROAS < 1.',
       jsonb_build_object('campagne_id',r.id,'depenses_30j',r.depenses,'ca_attribue_30j',r.ca_attribue,'roas',CASE WHEN r.depenses>0 THEN r.ca_attribue/r.depenses END,'fenetre_jours',30),
       r.depenses-r.ca_attribue,'Vérifier l’attribution des ventes et les dépenses de campagne avant de réallouer le budget.'
     FROM rendement r WHERE r.depenses>0 AND r.ca_attribue<r.depenses
       AND NOT EXISTS(SELECT 1 FROM public.alertes x WHERE x.commerce_id=r.commerce_id AND x.type_alerte='campagne_roas_sous_1' AND x.donnees_contexte->>'campagne_id'=r.id::text
         AND (x.statut IN ('nouvelle','vue','en_cours') OR (x.statut IN ('resolue','ignoree') AND COALESCE(x.donnees_contexte->>'condition_active','true')<>'false')))
     ON CONFLICT DO NOTHING`, [commerceId]);
  await client.query(
    `UPDATE public.alertes a SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,
       date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,
       donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='campagne_roas_sous_1' AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT EXISTS(SELECT 1 FROM public.performances_campagnes pc
         WHERE pc.campagne_id::text=a.donnees_contexte->>'campagne_id' AND pc.commerce_id=a.commerce_id
           AND pc.date_performance>=current_date-30 AND pc.date_performance<current_date
         GROUP BY pc.campagne_id HAVING SUM(pc.depense)>0 AND SUM(pc.chiffre_affaires_attribue)<SUM(pc.depense))`, [commerceId]);

}


router.get('/:commerceId/alertes', withTenant(['proprietaire', 'gerant', 'responsable_commercial', 'comptable'], async ({ client, commerceId, role }, req) => {
  const parsed = parseBody(pageSchema, req.query, 'GET alertes');
  const statusParsed = req.query.statut === 'ouvertes' ? { success: true, data: 'ouvertes' } : req.query.statut ? z.enum(['nouvelle','vue','en_cours','resolue','ignoree']).safeParse(req.query.statut) : { success: true, data: undefined };
  const typeParsed = req.query.type_alerte ? z.string().trim().min(1).max(100).safeParse(req.query.type_alerte) : { success: true, data: undefined };
  if (!parsed.ok || !statusParsed.success || !typeParsed.success) return { status: 400, body: { success: false, message: 'Paramètres d’alerte invalides.' } };
  await synchronizeOperationalAlerts(client, commerceId, { financeAllowed: role !== 'responsable_commercial' });
  const query = parsed.data;
  const values = [commerceId];
  let whereStatus = role === 'responsable_commercial' ? " AND type_alerte NOT IN ('echeance_charge','sante_financiere','performance_positive')" : '';
  if (statusParsed.data === 'ouvertes') whereStatus += " AND statut::text IN ('nouvelle','vue','en_cours')";
  else if (statusParsed.data) { values.push(statusParsed.data); whereStatus += ` AND statut::text=$${values.length}`; }
  if (typeParsed.data) { values.push(typeParsed.data); whereStatus += ` AND type_alerte=$${values.length}`; }
  values.push(query.limit, (query.page - 1) * query.limit);
  const limitIndex = values.length - 1;
  const offsetIndex = values.length;
  const result = await client.query(
    `SELECT id,commerce_id,type_alerte,niveau,titre,description,donnees_contexte,impact_chiffre_affaires,impact_marge,niveau_confiance,recommandation,url_action,statut,date_detection,date_resolution,created_at,updated_at,
       COUNT(*) OVER() AS total_count
     FROM public.alertes WHERE commerce_id=$1${whereStatus}
     ORDER BY CASE niveau WHEN 'critique' THEN 0 WHEN 'eleve' THEN 1 WHEN 'moyen' THEN 2 WHEN 'faible' THEN 3 ELSE 4 END,date_detection DESC
     LIMIT $${limitIndex} OFFSET $${offsetIndex}`, values
  );
  const total = Number(result.rows[0]?.total_count || 0);
  const items = result.rows.map(({ total_count, ...row }) => row);
  return { body: { success: true, data: items, pagination: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) } } };
}));

const updateAlertHandler = withTenant(['proprietaire', 'gerant', 'responsable_commercial', 'comptable'], async ({ client, commerceId, user, role }, req) => {
  const parsed = z.object({ statut: z.enum(['vue', 'en_cours', 'resolue', 'ignoree']) }).safeParse(req.body);
  if (!parsed.success || !/^[1-9]\d{0,18}$/.test(req.params.alertId)) return { status: 400, body: { success: false, message: 'Données invalides.' } };
  const result = await client.query(
    `UPDATE public.alertes SET statut=$1,date_resolution=CASE WHEN $1='resolue' THEN now() ELSE date_resolution END,updated_at=now()
     WHERE id=$2 AND commerce_id=$3 AND ($4::boolean OR type_alerte <> 'echeance_charge') RETURNING id,commerce_id,statut,date_resolution`,
    [parsed.data.statut, req.params.alertId, commerceId, role !== 'responsable_commercial']
  );
  if (!result.rows[0]) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
  await audit(client, { commerceId, userId: user.id, req, action: 'update_status', table: 'alertes', recordId: result.rows[0].id, after: result.rows[0] });
  return { body: { success: true, data: result.rows[0] } };
});

router.route('/:commerceId/alertes/:alertId')
  .patch(updateAlertHandler)
  .put(updateAlertHandler);

router.post('/:commerceId/charges/:chargeId/paiements', withTenant(rolesFinances, async ({ client, commerceId, user }, req) => {
  const rawPeriode = typeof req.body?.periode === 'string' && /^\d{4}-\d{2}$/.test(req.body.periode.trim())
    ? `${req.body.periode.trim()}-01`
    : req.body?.periode;
  const body = z.object({ periode: dateField({ required: true }), date_paiement: dateField() }).safeParse({
    ...req.body,
    periode: rawPeriode
  });
  if (!body.success || !/^[1-9]\d{0,18}$/.test(req.params.chargeId)) return { status: 400, body: { success: false, message: 'Données invalides.' } };
  const charge = await client.query(
    `SELECT id,libelle,categorie,montant,type,frequence,prochaine_echeance,statut FROM public.charges WHERE id=$1 AND commerce_id=$2 FOR UPDATE`,
    [req.params.chargeId, commerceId]
  );
  if (!charge.rows[0]) return { status: 403, body: { success: false, message: 'Accès non autorisé à cette ressource.' } };
  if (charge.rows[0].statut !== 'active') return { status: 422, body: { success: false, message: 'Cette charge ne peut pas être payée.' } };
  const reference = `CH-${commerceId}-${body.data.periode.replaceAll('-', '')}-${randomUUID().slice(0, 8)}`;
  const expense = await client.query(
    `INSERT INTO public.depenses(commerce_id,reference_depense,libelle,categorie,montant,type,date_depense,statut,commentaire)
     VALUES($1,$2,$3,$4,$5,$6,$7,'normal',$8) RETURNING id`,
    [commerceId, reference, charge.rows[0].libelle, charge.rows[0].categorie, charge.rows[0].montant, charge.rows[0].type,
      body.data.date_paiement || new Date().toISOString().slice(0, 10), `Paiement de charge ${req.params.chargeId} pour ${body.data.periode}`]
  );
  const payment = await client.query(
    `INSERT INTO public.paiements_charges(commerce_id,charge_id,depense_id,periode,montant,date_paiement,statut)
     VALUES($1,$2,$3,$4,$5,COALESCE($6::date,current_date),'normal') RETURNING id,commerce_id,charge_id,depense_id,periode,montant,date_paiement,statut`,
    [commerceId, req.params.chargeId, expense.rows[0].id, body.data.periode, charge.rows[0].montant, body.data.date_paiement || null]
  );
  await client.query(
    `UPDATE public.charges SET prochaine_echeance=CASE frequence
       WHEN 'hebdomadaire' THEN (GREATEST(COALESCE(prochaine_echeance,$2::date),$2::date)+interval '1 week')::date
       WHEN 'mensuel' THEN (GREATEST(COALESCE(prochaine_echeance,$2::date),$2::date)+interval '1 month')::date
       WHEN 'trimestriel' THEN (GREATEST(COALESCE(prochaine_echeance,$2::date),$2::date)+interval '3 months')::date
       WHEN 'annuel' THEN (GREATEST(COALESCE(prochaine_echeance,$2::date),$2::date)+interval '1 year')::date
       ELSE prochaine_echeance END,updated_at=now() WHERE id=$1 AND commerce_id=$3`,
    [req.params.chargeId, body.data.periode, commerceId]
  );
  await audit(client, { commerceId, userId: user.id, req, action: 'pay_charge', table: 'paiements_charges', recordId: payment.rows[0].id, after: payment.rows[0] });
  return { status: 201, body: { success: true, data: payment.rows[0] } };
}));

const dashboardQuerySchema = z.object({
  days: z.coerce.number().int().refine(value => [7, 30, 90].includes(value), 'Période invalide.').default(30),
  include_today: z.enum(['true','false']).default('false').transform(value => value === 'true')
});

router.get('/:commerceId/dashboard', withTenant(['proprietaire', 'gerant', 'responsable_commercial', 'comptable'], async ({ client, commerceId, role }, req) => {
  const parsed = dashboardQuerySchema.safeParse(req.query);
  if (!parsed.success) return { status: 400, body: { success: false, message: 'Période invalide. Choisissez 7, 30 ou 90 jours.' } };
  const days = parsed.data.days;
  const includeToday = parsed.data.include_today;
  const periodShift = includeToday ? 1 : 0;
  const financeAllowed = ['proprietaire', 'gerant', 'comptable'].includes(role);
  await synchronizeOperationalAlerts(client, commerceId, { financeAllowed });

  const [sales, series, topProducts, stock, criticalProducts, clients, suppliers, charges, campaigns, objectives, alerts, todaySales] = await Promise.all([
    client.query(
      `SELECT
         COALESCE(SUM(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente >= current_date-$2::int+$3::int AND date_vente < current_date+$3::int AND statut IN ('confirmee','payee')),0) AS ca_ttc,
         COUNT(*) FILTER(WHERE date_vente >= current_date-$2::int+$3::int AND date_vente < current_date+$3::int AND statut IN ('confirmee','payee')) AS nombre_ventes,
         COALESCE(SUM(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente >= current_date-($2::int*2)+$3::int AND date_vente < current_date-$2::int+$3::int AND statut IN ('confirmee','payee')),0) AS ca_precedent,
         COUNT(*) FILTER(WHERE date_vente >= current_date-($2::int*2)+$3::int AND date_vente < current_date-$2::int+$3::int AND statut IN ('confirmee','payee')) AS ventes_precedentes,
         CASE WHEN COALESCE(SUM(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente >= current_date-($2::int*2)+$3::int AND date_vente < current_date-$2::int+$3::int AND statut IN ('confirmee','payee')),0)=0 THEN NULL
           ELSE ROUND((COALESCE(SUM(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente >= current_date-$2::int+$3::int AND date_vente < current_date+$3::int AND statut IN ('confirmee','payee')),0)-
                       SUM(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente >= current_date-($2::int*2)+$3::int AND date_vente < current_date-$2::int+$3::int AND statut IN ('confirmee','payee')))*100/
                       NULLIF(SUM(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente >= current_date-($2::int*2)+$3::int AND date_vente < current_date-$2::int+$3::int AND statut IN ('confirmee','payee')),0),1) END AS evolution_pct
       FROM public.ventes WHERE commerce_id=$1`, [commerceId, days, periodShift]),
    client.query(
      `SELECT to_char(d.jour::date,'YYYY-MM-DD') AS date,
         COALESCE(SUM(v.montant_total_ttc-v.montant_rembourse) FILTER(WHERE v.statut IN ('confirmee','payee')),0) AS ca_ttc,
         COUNT(v.id) FILTER(WHERE v.statut IN ('confirmee','payee')) AS nombre_ventes
       FROM generate_series(current_date-$2::int+$3::int,current_date-1+$3::int,interval '1 day') AS d(jour)
       LEFT JOIN public.ventes v ON v.commerce_id=$1 AND v.date_vente=d.jour::date
       GROUP BY d.jour ORDER BY d.jour`, [commerceId, days, periodShift]),
    client.query(
      `SELECT p.id,p.nom,COALESCE(SUM(l.quantite),0)::int AS quantite,
         COALESCE(SUM(l.montant_total_ligne),0) AS ca_ttc
       FROM public.lignes_vente l
       JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id
       JOIN public.produits p ON p.id=l.produit_id AND p.commerce_id=l.commerce_id
       WHERE l.commerce_id=$1 AND v.date_vente>=current_date-$2::int+$3::int AND v.date_vente<current_date+$3::int AND v.statut IN ('confirmee','payee')
       GROUP BY p.id,p.nom ORDER BY SUM(l.montant_total_ligne) DESC,p.nom LIMIT 5`, [commerceId, days, periodShift]),
    client.query(
      `SELECT COUNT(*) FILTER(WHERE statut='actif') AS produits_actifs,
         COUNT(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock<=seuil_alerte) AS produits_critiques,
         COUNT(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock=0) AS produits_en_rupture,
         COUNT(*) FILTER(WHERE statut='actif' AND suit_stock) AS produits_suivis,
         COALESCE(SUM(quantite_stock) FILTER(WHERE statut='actif' AND suit_stock),0) AS quantite_totale,
         COUNT(*) FILTER(WHERE statut='actif' AND date_expiration BETWEEN current_date AND current_date+30) AS produits_expirant_30j
         ${financeAllowed ? ',COALESCE(SUM(quantite_stock*prix_achat) FILTER(WHERE statut=\'actif\' AND suit_stock),0) AS valeur_stock' : ''}
       FROM public.produits WHERE commerce_id=$1`, [commerceId]),
    client.query(
      `SELECT id,nom,reference_produit,quantite_stock,seuil_alerte,stock_securite,date_expiration
       FROM public.produits WHERE commerce_id=$1 AND statut='actif' AND suit_stock AND quantite_stock<=seuil_alerte
       ORDER BY (quantite_stock=0) DESC,(seuil_alerte-quantite_stock) DESC,nom LIMIT 8`, [commerceId]),
    client.query(
      `SELECT COUNT(*) FILTER(WHERE actif) AS actifs,
          COUNT(*) FILTER(WHERE created_at>=current_date-$2::int+$3::int AND created_at<current_date+$3::int AND actif) AS nouveaux,
         COUNT(*) FILTER(WHERE segment='vip' AND actif) AS vip
       FROM public.clients WHERE commerce_id=$1`, [commerceId, days, periodShift]),
    client.query(
      `SELECT COUNT(*) FILTER(WHERE actif) AS actifs,
         ROUND(AVG(delai_livraison_jours) FILTER(WHERE actif AND delai_livraison_jours IS NOT NULL),1) AS delai_moyen_jours
       FROM public.fournisseurs WHERE commerce_id=$1`, [commerceId]),
    client.query(
      `SELECT COUNT(*) FILTER(WHERE statut='active') AS actives,
         COUNT(*) FILTER(WHERE statut='active' AND prochaine_echeance<=current_date+7) AS echeances_7j,
         COALESCE(SUM(montant) FILTER(WHERE statut='active' AND prochaine_echeance<=current_date+7),0) AS montant_echeances_7j
       FROM public.charges WHERE commerce_id=$1`, [commerceId]),
    client.query(
      `SELECT COUNT(DISTINCT c.id) FILTER(WHERE c.statut='active') AS actives,
         COALESCE(SUM(pc.depense),0) AS depenses,
         COALESCE(SUM(pc.chiffre_affaires_attribue),0) AS ca_attribue,
         COALESCE(SUM(pc.conversions),0)::int AS conversions
       FROM public.campagnes_marketing c
       LEFT JOIN public.performances_campagnes pc ON pc.campagne_id=c.id AND pc.commerce_id=c.commerce_id
         AND pc.date_performance>=current_date-$2::int+$3::int AND pc.date_performance<current_date+$3::int
       WHERE c.commerce_id=$1`, [commerceId, days, periodShift]),
    client.query(
      `SELECT COUNT(*) AS total,
         COUNT(*) FILTER(WHERE date_fin BETWEEN current_date AND current_date+7) AS echeances_7j
       FROM public.objectifs WHERE commerce_id=$1`, [commerceId]),
    client.query(
      `SELECT COUNT(*) FILTER(WHERE statut IN ('nouvelle','vue','en_cours')) AS ouvertes,
         COUNT(*) FILTER(WHERE niveau='critique' AND statut IN ('nouvelle','vue','en_cours')) AS critiques,
         COUNT(*) FILTER(WHERE niveau='eleve' AND statut IN ('nouvelle','vue','en_cours')) AS elevees
       FROM public.alertes WHERE commerce_id=$1 AND ($2::boolean OR type_alerte<>'echeance_charge')`, [commerceId, financeAllowed]),
    client.query(
      `SELECT COALESCE(SUM(montant_total_ttc-montant_rembourse),0) AS ca_ttc,COUNT(*) AS nombre_ventes
       FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente=current_date`, [commerceId])
  ]);

  const salesData = sales.rows[0];
  const stockData = stock.rows[0];
  salesData.panier_moyen = Number(salesData.nombre_ventes) ? Number(salesData.ca_ttc) / Number(salesData.nombre_ventes) : 0;
  const campaignData = campaigns.rows[0];
  campaignData.roas = Number(campaignData.depenses) > 0 ? Number(campaignData.ca_attribue) / Number(campaignData.depenses) : null;
  const modules = {
    produits: { actifs: stockData.produits_actifs, critiques: stockData.produits_critiques, expirant_30j: stockData.produits_expirant_30j },
    stock: { critiques: stockData.produits_critiques, ruptures: stockData.produits_en_rupture, quantite: stockData.quantite_totale },
    ventes: { ca_ttc: salesData.ca_ttc, nombre: salesData.nombre_ventes, panier_moyen: salesData.panier_moyen, evolution_pct: salesData.evolution_pct },
    alertes: alerts.rows[0]
  };
  if (['proprietaire','gerant','responsable_commercial'].includes(role)) {
    modules.clients = clients.rows[0];
    modules.fournisseurs = suppliers.rows[0];
    modules.campagnes = campaignData;
  }
  if (['proprietaire','gerant'].includes(role)) modules.objectifs = objectives.rows[0];
  if (financeAllowed) modules.charges = charges.rows[0];
  if (financeAllowed) {
    const [finance, margin] = await Promise.all([
      client.query(
        `SELECT COALESCE(SUM(montant) FILTER(WHERE statut='normal' AND date_depense>=current_date-$2::int+$3::int AND date_depense<current_date+$3::int),0) AS montant_periode,
            COUNT(*) FILTER(WHERE statut='normal' AND date_depense>=current_date-$2::int+$3::int AND date_depense<current_date+$3::int) AS nombre_periode,
            COALESCE(SUM(montant) FILTER(WHERE statut='normal' AND date_depense>=current_date-($2::int*2)+$3::int AND date_depense<current_date-$2::int+$3::int),0) AS montant_precedent
          FROM public.depenses WHERE commerce_id=$1`, [commerceId, days, periodShift]),
      client.query(
        `SELECT COALESCE(SUM(l.marge_ligne),0) AS marge_brute
         FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id
         WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=current_date-$2::int+$3::int AND v.date_vente<current_date+$3::int`, [commerceId, days, periodShift])
    ]);
    modules.depenses = finance.rows[0];
    salesData.marge_brute = margin.rows[0].marge_brute;
    if (Number(finance.rows[0].montant_precedent) > 0) modules.depenses.evolution_pct = (Number(finance.rows[0].montant_periode) - Number(finance.rows[0].montant_precedent)) * 100 / Number(finance.rows[0].montant_precedent);
  }
  return { body: { success: true, data: {
    period_days: days,
    period_includes_today: includeToday,
    generated_at: new Date().toISOString(),
    ventes: salesData,
    ventes_jour: todaySales.rows[0],
    stock: stockData,
    finances: modules.depenses,
    series: series.rows,
    top_products: topProducts.rows,
    produits_critiques: criticalProducts.rows,
    alertes: alerts.rows[0],
    modules
  } } };
}));
export default router;
