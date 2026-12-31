import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { mock } from 'node:test';
import db from '../db.js';
import { requireAuth } from '../auth.js';
import OperationsRoutes from '../routes/operations.js';
import { createJwksTestFixture } from '../test-support/jwt-fixture.js';

const originalUrl = process.env.SUPABASE_URL;
const jwks = await createJwksTestFixture();
process.env.SUPABASE_URL = jwks.url;

function clientFor(role, calls) {
  return {
    async query(sql, values = []) {
      calls.push({ sql: String(sql), values });
      if (['BEGIN','COMMIT','ROLLBACK','SET LOCAL row_security = on'].includes(String(sql))) return { rows: [] };
      if (String(sql).includes('FROM pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false }] };
      if (String(sql).includes('set_config(')) return { rows: [] };
      if (String(sql).includes('FROM public.permissions')) return { rows: [{ autorise: true }] };
      if (String(sql).includes('stock_securite')) return { rows: [] };
      if (String(sql).includes('FROM public.permissions')) return { rows: [{ autorise: true }] };
      if (String(sql).includes('INSERT INTO public.utilisateurs')) return { rows: [{ id: '10', actif: true, email: 'user@example.test' }] };
      if (String(sql).includes('FROM public.commerces c')) return { rows: [{ id: '4', role }] };
      if (String(sql).includes('INSERT INTO public.journal_audit')) return { rows: [] };
      const query = String(sql);
      if (query.includes('pg_advisory_xact_lock') || query.startsWith('INSERT INTO public.alertes') || query.startsWith('UPDATE public.alertes')) return { rows: [] };
      if (query.includes('AS evolution_pct')) return { rows: [{ ca_ttc: '0', nombre_ventes: '0', ca_precedent: '0', ventes_precedentes: '0', evolution_pct: null }] };
      if (query.includes('generate_series')) return { rows: [] };
      if (query.includes('SUM(l.marge_ligne)')) return { rows: [{ marge_brute: '0' }] };
      if (query.includes('FROM public.lignes_vente')) return { rows: [] };
      if (query.includes('AS produits_actifs')) return { rows: [{ produits_actifs: '0', produits_critiques: '0', produits_en_rupture: '0', produits_suivis: '0', quantite_totale: '0', produits_expirant_30j: '0' }] };
      if (query.includes('reference_produit,seuil_alerte')) return { rows: [] };
      if (query.includes('FROM public.clients')) return { rows: [{ actifs: '0', nouveaux: '0', vip: '0' }] };
      if (query.includes('FROM public.fournisseurs')) return { rows: [{ actifs: '0', delai_moyen_jours: null }] };
      if (query.includes('FROM public.charges')) return { rows: [{ actives: '0', echeances_7j: '0', montant_echeances_7j: '0' }] };
      if (query.includes('FROM public.campagnes_marketing')) return { rows: [{ actives: '0', depenses: '0', ca_attribue: '0', conversions: '0' }] };
      if (query.includes('FROM public.objectifs')) return { rows: [{ total: '0', echeances_7j: '0' }] };
      if (query.includes('FROM public.alertes')) return { rows: [{ ouvertes: '0', critiques: '0', elevees: '0' }] };
      if (query.includes('date_vente=current_date')) return { rows: [{ ca_ttc: '0', nombre_ventes: '0' }] };
      if (query.includes('WITH atypiques') || query.includes('WITH rendement')) return { rows: [] };
      if (query.includes('FROM public.depenses')) return { rows: [{ montant_periode: '0', nombre_periode: '0', montant_precedent: '0' }] };
      if (query.includes('FROM public.ventes')) return { rows: [{ ca_ttc: '0', nombre_ventes: '0', ca_precedent: '0', ventes_precedentes: '0', evolution_pct: null }] };
      if (query.includes('COUNT(*) OVER() AS total_count')) return { rows: [] };
      throw new Error('Unexpected dashboard/alert SQL: ' + query);
    },
    release() {}
  };
}

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/v1/commerces', requireAuth, OperationsRoutes);
  return instance;
}

test('dashboard uses complete periods and hides role-restricted module data', async t => {
  const calls = [];
  mock.method(db, 'connect', async () => clientFor('responsable_commercial', calls));
  t.after(() => mock.restoreAll());
  const response = await request(app()).get('/api/v1/commerces/4/dashboard?days=7').set('Authorization', 'Bearer ' + jwks.token({ sub: '00000000-0000-4000-8000-000000000001' }));
  assert.equal(response.status, 200);
  assert.equal(response.body.data.period_days, 7);
  assert.equal(response.body.data.ventes.evolution_pct, null);
  assert.equal('depenses' in response.body.data.modules, false);
  assert.equal('charges' in response.body.data.modules, false);
  assert.equal('objectifs' in response.body.data.modules, false);
  assert.ok(calls.filter(call => call.sql.includes('commerce_id=$1')).every(call => call.values[0] === '4'));
  const alertAggregate = calls.find(call => call.sql.includes('FROM public.alertes WHERE commerce_id=$1'));
  assert.ok(alertAggregate.sql.includes("type_alerte<>'echeance_charge'"));
  assert.equal(alertAggregate.values[1], false);
  assert.equal(calls.some(call => call.sql.includes("type_alerte='depense_atypique'")), false);
});

test('finance role synchronizes atypical expense, negative margin and campaign ROAS alerts', async t => {
  const calls = [];
  mock.method(db, 'connect', async () => clientFor('comptable', calls));
  t.after(() => mock.restoreAll());
  const response = await request(app()).get('/api/v1/commerces/4/dashboard?days=30&include_today=true').set('Authorization', 'Bearer ' + jwks.token({ sub: '00000000-0000-4000-8000-000000000001' }));
  assert.equal(response.status, 200);
  assert.equal(response.body.data.period_includes_today, true);
  for (const type of ['depense_atypique','vente_marge_negative','campagne_roas_sous_1']) {
    assert.ok(calls.some(call => call.sql.includes("type_alerte='" + type + "'")), 'expected synchronization SQL for ' + type);
  }
  const expenseRule = calls.find(call => call.sql.includes("type_alerte='depense_atypique'") && call.sql.includes('WITH atypiques'));
  assert.ok(expenseRule.sql.includes('percentile_cont(0.5)'));
  assert.ok(expenseRule.sql.includes('b.observations>=1'));
  assert.ok(expenseRule.sql.includes('d.date_depense<=current_date'));
  assert.ok(expenseRule.sql.includes('h2.id<d.id'), 'same-day expenses are compared in insertion order');
  assert.ok(expenseRule.sql.includes('médiane commerce'));
  const expenseTotals = calls.find(call => call.sql.includes('AS montant_periode'));
  assert.deepEqual(expenseTotals.values, ['4', 30, 1]);
  assert.ok(expenseTotals.sql.includes('date_depense<current_date+$3::int'));
});

test('commercial role cannot resolve or ignore charge alerts', async t => {
  const calls = [];
  mock.method(db, 'connect', async () => clientFor('responsable_commercial', calls));
  t.after(() => mock.restoreAll());
  const response = await request(app()).patch('/api/v1/commerces/4/alertes/99').set('Authorization', 'Bearer ' + jwks.token({ sub: '00000000-0000-4000-8000-000000000001' })).send({ statut: 'resolue' });
  assert.equal(response.status, 403);
  const update = calls.find(call => call.sql.includes("type_alerte <> 'echeance_charge'"));
  assert.equal(update.values[3], false);
});

test('commercial alert list and counts do not expose charge alerts', async t => {
  const calls = [];
  mock.method(db, 'connect', async () => clientFor('responsable_commercial', calls));
  t.after(() => mock.restoreAll());
  const response = await request(app()).get('/api/v1/commerces/4/alertes?statut=ouvertes').set('Authorization', 'Bearer ' + jwks.token({ sub: '00000000-0000-4000-8000-000000000001' }));
  assert.equal(response.status, 200);
  const listQuery = calls.find(call => call.sql.includes('COUNT(*) OVER() AS total_count'));
  assert.ok(listQuery?.sql.includes("type_alerte NOT IN ('echeance_charge','sante_financiere','performance_positive')"));
});

test('alert list binds an exact status filter as a text parameter', async t => {
  const calls = [];
  mock.method(db, 'connect', async () => clientFor('comptable', calls));
  t.after(() => mock.restoreAll());
  const response = await request(app()).get('/api/v1/commerces/4/alertes?statut=nouvelle&type_alerte=performance_positive').set('Authorization', 'Bearer ' + jwks.token({ sub: '00000000-0000-4000-8000-000000000001' }));
  assert.equal(response.status, 200);
  const listQuery = calls.find(call => call.sql.includes('COUNT(*) OVER() AS total_count'));
  assert.ok(listQuery.sql.includes('statut::text=$2'));
  assert.ok(listQuery.sql.includes('type_alerte=$3'));
  assert.equal(listQuery.values[1], 'nouvelle');
  assert.equal(listQuery.values[2], 'performance_positive');
});

test.after(async () => {
  await jwks.close();
  if (originalUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = originalUrl;
});
