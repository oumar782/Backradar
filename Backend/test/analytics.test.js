import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createJwksTestFixture } from '../test-support/jwt-fixture.js';
import { mock } from 'node:test';
import db from '../db.js';
import { requireAuth } from '../auth.js';
import AnalyticsRoutes from '../routes/analytics.js';
import {
  buildComparison,
  buildCustomerAnalytics,
  buildPeriodComparisons,
  buildProductInsights,
  buildSmartSuggestions,
  buildTimePerformance,
  formatTrendSeries
} from '../analytics-insights.js';

const original = { url: process.env.SUPABASE_URL };
const jwks = await createJwksTestFixture();
process.env.SUPABASE_URL = jwks.url;

function token() {
  return jwks.token({ sub: '00000000-0000-4000-8000-000000000001', email: 'owner@example.test' });
}

test('buildComparison detects growth, decline, stability, and inverted cost direction', () => {
  const revUp = buildComparison(1200, 1000);
  assert.equal(revUp.statut, 'croissance');
  assert.equal(revUp.delta, 200);
  assert.equal(revUp.evolution_pct, 20);

  const costUp = buildComparison(600, 400, { inverse: true });
  assert.equal(costUp.statut, 'baisse');
  assert.equal(costUp.tendance, 'hausse');

  const stable = buildComparison(1004, 1000);
  assert.equal(stable.statut, 'stable');
});

test('formatTrendSeries and buildPeriodComparisons compute net profit and week-over-week metrics', () => {
  const series = formatTrendSeries([
    { mois: '2026-11', ca: 1000, cogs: 400, depenses: 150, charges: 200, transactions: 10 },
    { mois: '2026-12', ca: 1500, cogs: 600, depenses: 100, charges: 200, transactions: 15 }
  ], 'mois');
  assert.equal(series.items[0].benefice_brut, 600);
  assert.equal(series.items[0].benefice_net, 250);
  assert.equal(series.items[1].benefice_net, 600);
  assert.equal(series.items[1].panier_moyen, 100);
  assert.equal(series.resumes.ca.statut, 'croissance');
  assert.equal(series.resumes.depenses.statut, 'croissance');

  const comps = buildPeriodComparisons({
    mois_actuel_ca: 2000, mois_precedent_ca: 2500,
    mois_actuel_ventes: 20, mois_precedent_ventes: 25,
    mois_actuel_cogs: 800, mois_precedent_cogs: 1000,
    mois_actuel_depenses: 200, mois_precedent_depenses: 200,
    mois_actuel_charges: 400, mois_precedent_charges: 400,
    semaine_actuelle_ca: 700, semaine_precedente_ca: 500,
    semaine_actuelle_ventes: 7, semaine_precedente_ventes: 5,
    semaine_actuelle_cogs: 250, semaine_precedente_cogs: 200,
    semaine_actuelle_depenses: 50, semaine_precedente_depenses: 80,
    semaine_actuelle_charges: 100, semaine_precedente_charges: 100
  });
  assert.equal(comps.mois.statut_croissance_ca, 'baisse');
  assert.equal(comps.semaine.ca.statut, 'croissance');
  assert.equal(comps.semaine.depenses.statut, 'croissance');
  assert.equal(comps.semaine.benefice_net.actuel, 300);
});

test('buildProductInsights, buildTimePerformance, and buildCustomerAnalytics compute top 5, hourly peaks, RFM, and cohorts', () => {
  const products = buildProductInsights([
    { produit_id: 1, nom: 'P1', categorie: 'A', quantite_stock: 10, quantite_vendue: 30, ventes: 10, ca: 3000, marge: 900 },
    { produit_id: 2, nom: 'P2', categorie: 'B', quantite_stock: 40, quantite_vendue: 10, ventes: 5, ca: 1000, marge: 500 },
    { produit_id: 3, nom: 'P3', categorie: 'A', quantite_stock: 20, quantite_vendue: 0, ventes: 0, ca: 0, marge: 0 }
  ], 4000, 30);
  assert.equal(products.top_5_produits.par_ca.length, 2);
  assert.equal(products.taux_vente_produits.length, 3);
  assert.equal(products.taux_vente_produits[0].taux_vente_jour, 1);
  assert.equal(products.taux_vente_produits[0].taux_ecoulement_pct, 75);

  const time = buildTimePerformance(
    [{ heure: 18, transactions: 12, ca: 2400 }, { heure: 10, transactions: 4, ca: 1600 }],
    [{ jour_index: 6, transactions: 10, ca: 2500 }],
    [{ canal: 'boutique', transactions: 16, ca: 4000 }],
    4000
  );
  assert.equal(time.par_heure.length, 24);
  assert.equal(time.heure_pic.heure, 18);
  assert.equal(time.par_jour_semaine[5].jour, 'Samedi');

  const customers = buildCustomerAnalytics(
    [
      { id: 1, nom_complet: 'Sara', segment: 'vip', jours_inscription: 120, nb_achats: 5, total_depense: 5000, premier_achat: '2026-09-01', dernier_achat: '2026-12-18', jours_inactivite: 3 },
      { id: 2, nom_complet: 'Amine', segment: 'regulier', jours_inscription: 90, nb_achats: 2, total_depense: 800, premier_achat: '2026-09-10', dernier_achat: '2026-10-15', jours_inactivite: 67 },
      { id: 3, nom_complet: 'Lina', segment: 'nouveau', jours_inscription: 10, nb_achats: 1, total_depense: 400, premier_achat: '2026-12-15', dernier_achat: '2026-12-15', jours_inactivite: 6 }
    ],
    [{ cohorte: '2026-09', taille_cohorte: 2 }],
    [{ cohorte: '2026-09', mois_index: 0, clients_actifs: 2, ca: 1000 }, { cohorte: '2026-09', mois_index: 1, clients_actifs: 1, ca: 500 }]
  );
  assert.equal(customers.resume.clients_champions, 1);
  assert.equal(customers.resume.clients_a_risque, 1);
  assert.equal(customers.resume.clients_potentiel, 1);
  assert.equal(customers.cohortes.items[0].retention[0].retention_pct, 100);
  assert.equal(customers.cohortes.items[0].retention[1].retention_pct, 50);

  const suggestions = buildSmartSuggestions({
    comparaisons: { mois: { ca: { statut: 'baisse', evolution_pct: -12 } }, semaine: { depenses: { statut: 'baisse', evolution_pct: 15 } } },
    productInsights: products,
    timePerformance: time,
    clientele: customers,
    finance: { marge_nette_pct: 8 }
  });
  assert.ok(suggestions.length >= 4);
});

test('GET /analytics/sante-finance and /overview handle missing snapshot permissions via SAVEPOINT', async t => {
  const calls = [];
  const fakeRow = {
    sales: { ca: 5000, encaissements: 5000, transactions: 25, en_attente: 0, total_ventes: 25, clients_uniques: 15 },
    finance_cogs: { cogs: 2000 },
    prior: { ca: 4000 },
    repeat_clients: { total: 15, recurrents: 5 },
    top_customer: { part: 0.2 },
    detail_data: {
      channels: [{ canal: 'boutique', ca: 5000, transactions: 25 }],
      segments: [],
      daily: [],
      top_products: [],
      charge_categories: [],
      campaigns: [],
      objectives: [],
      product_categories: [{ categorie: 'Boissons', nombre_produits: 3, unites_en_stock: 50, valeur_stock: 500, chiffre_affaires: 5000, nombre_ventes: 25 }],
      product_types: [],
      expiration_buckets: [],
      movement_types: [],
      movement_daily: [],
      movement_daily_totals: [],
      sales_by_product: []
    },
    period_growth: { mois_actuel: 5000, mois_precedent: 4000, semaine_actuelle: 1500, semaine_precedente: 1200 },
    returns: { nombre: 0, montant: 0 },
    stock: { suivis: 5, ruptures: 0, sous_seuil: 1, surstocks: 0, expires: 0, expirant_30j: 0, dormants: 0, valeur_stock: 1000, valeur_surstock: 0, stock_securite_respecte: 4, jours_couverture: 20, produits_expires: [], produits_expirant: [] },
    marketing: { depense: 200, ca_attribue: 1000, nouveaux_clients: 5, campagnes_actives: 1, campagnes_roi_negatif: 0 },
    expenses: { variables: 500, previous: 400, non_categorisees: 0, non_categorisees_pct_count: 0, en_attente: 0 },
    fixed: { mensuel: 600 },
    suppliers: { actifs: 2, total: 2 },
    period_comparison: {
      mois_actuel_ca: 5000, mois_precedent_ca: 4000, mois_actuel_ventes: 25, mois_precedent_ventes: 20,
      mois_actuel_cogs: 2000, mois_precedent_cogs: 1600, mois_actuel_depenses: 500, mois_precedent_depenses: 400,
      mois_actuel_charges: 600, mois_precedent_charges: 600,
      semaine_actuelle_ca: 1500, semaine_precedente_ca: 1200, semaine_actuelle_ventes: 8, semaine_precedente_ventes: 6,
      semaine_actuelle_cogs: 600, semaine_precedente_cogs: 500, semaine_actuelle_depenses: 120, semaine_precedente_depenses: 100,
      semaine_actuelle_charges: 140, semaine_precedente_charges: 140
    },
    sante_finance_raw: {
      daily_series: [], weekly_series: [], monthly_series: [],
      hourly_sales: [{ heure: 14, transactions: 10, ca: 2200 }],
      weekday_sales: [{ jour_index: 5, transactions: 12, ca: 2600 }],
      all_products_sales: [{ produit_id: 1, nom: 'Espresso', categorie: 'Boissons', quantite_stock: 20, quantite_vendue: 40, ventes: 20, ca: 5000, marge: 3000 }],
      client_rfm: [{ id: 1, nom_complet: 'Nadia', segment: 'fidele', jours_inscription: 40, nb_achats: 3, total_depense: 2000, premier_achat: '2026-11-10', dernier_achat: '2026-12-20', jours_inactivite: 1 }],
      cohort_sizes: [{ cohorte: '2026-11', taille_cohorte: 1 }],
      cohort_activity: [{ cohorte: '2026-11', mois_index: 0, clients_actifs: 1, ca: 1000 }]
    }
  };

  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql === 'BEGIN' || sql === 'SET LOCAL row_security = on' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SAVEPOINT') || sql.startsWith('ROLLBACK TO SAVEPOINT')) return { rows: [] };
      if (sql.includes('FROM pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false }] };
      if (sql.includes('set_config(')) return { rows: [] };
      if (sql.includes('pg_advisory_xact_lock') || sql.startsWith('INSERT INTO public.alertes') || sql.startsWith('UPDATE public.alertes') || sql.includes('WITH atypiques') || sql.includes('WITH rendement') || sql.includes('WITH signaux')) return { rows: [] };
      if (sql.includes('percentile_cont(0.5)')) return { rows: [{ ventes: 25, sans_client: 0, quantite_max: 5, quantite_mediane: 2 }] };
      if (sql.includes('WITH mois AS')) return { rows: [
        { debut: '2026-06-01', volume: 20 }, { debut: '2026-07-01', volume: 20 }, { debut: '2026-08-01', volume: 20 },
        { debut: '2026-09-01', volume: 20 }, { debut: '2026-10-01', volume: 20 }, { debut: '2026-11-01', volume: 20 },
      ] };
      if (sql.includes('SELECT p.id AS produit_id,p.nom')) return { rows: [] };
      if (sql.includes('INSERT INTO public.utilisateurs')) return { rows: [{ id: '10', actif: true, email: 'owner@example.test' }] };
      if (sql.includes('FROM public.commerces c')) return { rows: [{ id: '4', role: 'proprietaire' }] };
      if (sql.includes('INSERT INTO public.analytics_snapshots')) throw Object.assign(new Error('permission denied'), { code: '42501' });
      if (sql.includes('WITH params AS')) return { rows: [fakeRow] };
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    release() {}
  };

  mock.method(db, 'connect', async () => client);
  t.after(() => mock.restoreAll());

  const app = express();
  app.use('/api/v1/commerces', requireAuth, AnalyticsRoutes);

  const sfRes = await request(app).get('/api/v1/commerces/4/analytics/sante-finance?days=30').set('Authorization', `Bearer ${token()}`);
  assert.equal(sfRes.status, 200);
  assert.equal(sfRes.body.data.comparaisons.mois.statut_croissance_ca, 'croissance');
  assert.equal(sfRes.body.data.performances_horaires.heure_pic.heure, 14);
  assert.equal(sfRes.body.data.clientele.resume.clients_champions, 1);
  assert.ok(sfRes.body.data.alerts.some(alert => alert.metric_name === 'Marge nette / CA' && alert.metric_value < 50));
  assert.ok(calls.some(sql => sql.includes("'sante_financiere'") && sql.includes('jsonb_to_recordset')));

  const ovRes = await request(app).get('/api/v1/commerces/4/analytics/overview?days=30').set('Authorization', `Bearer ${token()}`);
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.body.data.history_available, false);
  assert.ok(calls.includes('ROLLBACK TO SAVEPOINT analytics_snapshot'));
});

test.after(async () => {
  await jwks.close();
  if (original.url === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = original.url;
});
