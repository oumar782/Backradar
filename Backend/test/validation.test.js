import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { mock } from 'node:test';
import db from '../db.js';
import { requireAuth } from '../auth.js';
import { createJwksTestFixture } from '../test-support/jwt-fixture.js';
import CommerceRoutes from '../routes/commerces.js';
import CommerceDataRoutes from '../routes/commerce.js';
import OperationsRoutes from '../routes/operations.js';

const original = {
  url: process.env.SUPABASE_URL,
  secret: process.env.SUPABASE_JWT_SECRET
};
const jwks = await createJwksTestFixture();
process.env.SUPABASE_URL = jwks.url;
process.env.SUPABASE_JWT_SECRET = 'validation-tests-only-signing-secret';

function token() {
  return jwks.token({ sub: '00000000-0000-4000-8000-000000000001', email: 'owner@example.test' });
}

function makeFakeClient(onQuery) {
  const calls = [];
  return {
    calls,
    released: false,
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql === 'BEGIN' || sql === 'SET LOCAL row_security = on' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SAVEPOINT') || sql.startsWith('ROLLBACK TO SAVEPOINT')) return { rows: [] };
      if (sql.includes('FROM pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false }] };
      if (sql.includes('set_config(')) return { rows: [] };
      if (sql.includes('INSERT INTO public.utilisateurs')) return { rows: [{ id: '10', actif: true, email: 'owner@example.test' }] };
      if (sql.includes('FROM public.commerces c')) return { rows: [{ id: '4', role: 'proprietaire' }] };
      if (sql.includes('INSERT INTO public.journal_audit')) return { rows: [] };
      return onQuery(sql, values);
    },
    release() { this.released = true; }
  };
}

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/commerces', requireAuth, CommerceRoutes, CommerceDataRoutes, OperationsRoutes);
  return app;
}

test('POST /produits coerces form inputs, auto-generates reference_produit, strips unknown keys, and preserves suit_stock=false', async t => {
  let inserted = null;
  const client = makeFakeClient((sql, values) => {
    if (sql.startsWith('INSERT INTO public.produits')) {
      inserted = { sql, values };
      return { rows: [{ id: '101', commerce_id: '4', nom: 'Café Arabica', reference_produit: values[values.length - 1] }] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  mock.method(db, 'connect', async () => client);
  t.after(() => mock.restoreAll());

  const response = await request(createApp())
    .post('/api/v1/commerces/4/produits')
    .set('Authorization', `Bearer ${token()}`)
    .send({
      commerce_id: 999,
      nom: 'Café Arabica',
      reference_produit: '',
      code_barres: '',
      categorie: 'Boissons',
      fournisseur_id: '',
      prix_vente: '45,50',
      prix_achat: '25',
      taux_tva: '20',
      quantite_stock: '12',
      seuil_alerte: '',
      date_expiration: '',
      suit_stock: false,
      extra_ui_field: 'ignored'
    });

  assert.equal(response.status, 201);
  assert.ok(inserted);
  assert.equal(inserted.sql.includes('extra_ui_field'), false);
  assert.match(inserted.sql, /^INSERT INTO public\.produits \(commerce_id,/);
  assert.equal(inserted.values[0], '4');
  assert.ok(inserted.values.includes(45.5));
  assert.ok(inserted.values.includes(false));
  assert.ok(inserted.values.some(v => typeof v === 'string' && v.startsWith('PRD-')));
});

test('POST /fournisseurs and /depenses accept blank optional fields and string numbers', async t => {
  const queries = [];
  const client = makeFakeClient((sql, values) => {
    queries.push({ sql, values });
    return { rows: [{ id: '55', commerce_id: '4' }] };
  });
  mock.method(db, 'connect', async () => client);
  t.after(() => mock.restoreAll());

  const supplierRes = await request(createApp())
    .post('/api/v1/commerces/4/fournisseurs')
    .set('Authorization', `Bearer ${token()}`)
    .send({ nom: 'Atlas Distribution', email: '', telephone: '', delai_livraison_jours: '3', commerce_id: 4 });

  assert.equal(supplierRes.status, 201);

  const expenseRes = await request(createApp())
    .post('/api/v1/commerces/4/depenses')
    .set('Authorization', `Bearer ${token()}`)
    .send({ libelle: 'Facture électricité', montant: '320,75', fournisseur_id: '', date_depense: '2026-12-14T10:00:00.000Z', reference_depense: '' });

  assert.equal(expenseRes.status, 201);
  const expenseInsert = queries.find(q => q.sql.startsWith('INSERT INTO public.depenses'));
  assert.ok(expenseInsert);
  assert.ok(expenseInsert.values.includes(320.75));
  assert.ok(expenseInsert.values.includes('2026-12-14'));
  assert.ok(expenseInsert.values.some(v => typeof v === 'string' && v.startsWith('DEP-')));
  assert.ok(queries.some(q => q.sql.includes("type_alerte='depense_atypique'") && q.sql.includes('WITH atypiques')), 'expense creation should immediately synchronize financial anomaly alerts');

  const clientRes = await request(createApp())
    .post('/api/v1/commerces/4/clients')
    .set('Authorization', `Bearer ${token()}`)
    .send({ nom: 'El Amrani', email: '', telephone: '0612345678', segment: '', actif: 'true' });
  assert.equal(clientRes.status, 201);

  const chargeRes = await request(createApp())
    .post('/api/v1/commerces/4/charges')
    .set('Authorization', `Bearer ${token()}`)
    .send({ libelle: 'Loyer', montant: '4500', reference_charge: '', prochaine_echeance: '' });
  assert.equal(chargeRes.status, 201);

  const campaignRes = await request(createApp())
    .post('/api/v1/commerces/4/campagnes')
    .set('Authorization', `Bearer ${token()}`)
    .send({ nom: 'Promo Été', budget: '', produits_cibles: 'Café, Thé', date_debut: '' });
  assert.equal(campaignRes.status, 201);

  const goalRes = await request(createApp())
    .post('/api/v1/commerces/4/objectifs')
    .set('Authorization', `Bearer ${token()}`)
    .send({ titre: 'CA Q1', type_objectif: 'chiffre_affaires', valeur_cible: '50000', date_debut: '2026-01-01', date_fin: '2026-03-31' });
  assert.equal(goalRes.status, 201);
});

test('POST /mouvements-stock, POST /ventes, and PUT /produits accept numeric IDs and blank optional fields', async t => {
  const movementCalls = [];
  const client = makeFakeClient((sql, values) => {
    if (sql.includes('ajouter_mouvement_stock')) {
      movementCalls.push(values);
      return { rows: [{ id: '90' }] };
    }
    if (sql.includes('creer_vente')) return { rows: [{ id: '77' }] };
    if (sql.startsWith('SELECT id,commerce_id,client_id')) return { rows: [{ id: '77', commerce_id: '4', reference_vente: 'VNT-1' }] };
    if (sql.startsWith('UPDATE public.produits')) return { rows: [{ id: '12', commerce_id: '4', nom: 'Café' }] };
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  mock.method(db, 'connect', async () => client);
  t.after(() => mock.restoreAll());

  const stockRes = await request(createApp())
    .post('/api/v1/commerces/4/mouvements-stock')
    .set('Authorization', `Bearer ${token()}`)
    .send({ produit_id: 12, type_mouvement: 'entree', quantite: '5', motif: 'Réassort', vente_id: '' });
  assert.equal(stockRes.status, 201);

  const sortieRes = await request(createApp())
    .post('/api/v1/commerces/4/mouvements-stock')
    .set('Authorization', `Bearer ${token()}`)
    .send({ produit_id: 12, type: 'Sortie', quantite: '20', commentaire: 'pour la vente' });
  assert.equal(sortieRes.status, 201);
  assert.equal(movementCalls[1][2], 'sortie');
  assert.equal(movementCalls[1][3], -20);
  assert.equal(movementCalls[1][4], 'pour la vente');

  const saleRes = await request(createApp())
    .post('/api/v1/commerces/4/ventes')
    .set('Authorization', `Bearer ${token()}`)
    .send({
      client_id: '',
      reference_vente: '',
      remise: '',
      frais_livraison: '',
      lignes: [{ produit_id: 12, quantite: '2', remise_ligne: '' }]
    });
  assert.equal(saleRes.status, 201);

  const putRes = await request(createApp())
    .put('/api/v1/commerces/4/produits/12')
    .set('Authorization', `Bearer ${token()}`)
    .send({ id: 12, commerce_id: 4, nom: 'Café', prix_vente: '50,00', fournisseur_id: '' });
  assert.equal(putRes.status, 200);
});

test('PATCH /campagnes does not overwrite omitted fields with POST defaults', async t => {
  let updateCall = null;
  const client = makeFakeClient((sql, values) => {
    if (sql.includes('FROM public.campagnes_marketing WHERE id=$1')) return { rows: [{ id: '8', nom: 'Old' }] };
    if (sql.startsWith('UPDATE public.campagnes_marketing')) {
      updateCall = { sql, values };
      return { rows: [{ id: '8', nom: 'Promo Hiver' }] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  mock.method(db, 'connect', async () => client);
  t.after(() => mock.restoreAll());

  const response = await request(createApp())
    .patch('/api/v1/commerces/4/campagnes/8')
    .set('Authorization', `Bearer ${token()}`)
    .send({ nom: 'Promo Hiver', id: 8, commerce_id: 4 });

  assert.equal(response.status, 200);
  assert.ok(updateCall);
  assert.equal(updateCall.sql.includes('budget='), false);
  assert.equal(updateCall.sql.includes('statut='), false);
  assert.equal(updateCall.sql.includes('canal='), false);
});

test.after(async () => {
  await jwks.close();
  if (original.url === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = original.url;
  if (original.secret === undefined) delete process.env.SUPABASE_JWT_SECRET;
  else process.env.SUPABASE_JWT_SECRET = original.secret;
});
