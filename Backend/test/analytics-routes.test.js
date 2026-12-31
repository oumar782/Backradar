import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { mock } from 'node:test';
import db from '../db.js';
import { requireAuth } from '../auth.js';
import AnalyticsRoutes from '../routes/analytics.js';
import { createJwksTestFixture } from '../test-support/jwt-fixture.js';

const jwks = await createJwksTestFixture();
process.env.SUPABASE_URL = jwks.url;

test('analytics overview is tenant scoped, calculates six scores and degrades cleanly when snapshot grants are missing', async t => {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const text = String(sql);
      calls.push({ sql: text, values });
      if (['BEGIN','COMMIT','ROLLBACK','SAVEPOINT analytics_snapshot','ROLLBACK TO SAVEPOINT analytics_snapshot','RELEASE SAVEPOINT analytics_snapshot','SAVEPOINT analytics_history','ROLLBACK TO SAVEPOINT analytics_history','RELEASE SAVEPOINT analytics_history','SET LOCAL row_security = on'].includes(text)) return { rows: [] };
      if (text.includes('FROM pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false }] };
      if (text.includes('set_config(')) return { rows: [] };
      if (text.includes('pg_advisory_xact_lock') || text.startsWith('INSERT INTO public.alertes') || text.startsWith('UPDATE public.alertes') || text.includes('WITH atypiques') || text.includes('WITH rendement') || text.includes('WITH signaux')) return { rows: [] };
      if (text.includes('percentile_cont(0.5)')) return { rows: [{ ventes: 0, sans_client: 0, quantite_max: 0, quantite_mediane: null }] };
      if (text.includes('WITH mois AS')) return { rows: [
        { debut: '2026-06-01', volume: 0 }, { debut: '2026-07-01', volume: 0 }, { debut: '2026-08-01', volume: 0 },
        { debut: '2026-09-01', volume: 0 }, { debut: '2026-10-01', volume: 0 }, { debut: '2026-11-01', volume: 0 },
      ] };
      if (text.includes('SELECT p.id AS produit_id,p.nom')) return { rows: [] };
      if (text.includes('INSERT INTO public.utilisateurs')) return { rows: [{ id: '10', actif: true, email: 'user@example.test' }] };
      if (text.includes('FROM public.commerces c')) return { rows: [{ id: '4', role: 'gerant' }] };
      if (text.includes('WITH params AS')) return { rows: [{
        sales: { ca: '1000', encaissements: '1000', transactions: 10, en_attente: 0, total_ventes: 10, clients_uniques: 4 },
        finance_cogs: { cogs: '300' }, prior: { ca: '800' },
        period_growth: { mois_actuel: '1000', mois_precedent: '800', semaine_actuelle: '250', semaine_precedente: '200' }, returns: { nombre: 1, montant: '20' },
        detail_data: { channels: [], segments: [], daily: [], top_products: [], charge_categories: [], campaigns: [], objectives: [], product_categories: [], product_types: [], expiration_buckets: [], movement_types: [], movement_daily: [], movement_daily_totals: [], sales_by_product: [] },
        repeat_clients: { total: 4, recurrents: 2 }, top_customer: { part: .4 },
        stock: { suivis: 5, ruptures: 0, sous_seuil: 1, surstocks: 0, expires: 0, expirant_30j: 0, dormants: 1, valeur_stock: '500', valeur_surstock: '0', stock_securite_respecte: 4, jours_couverture: 12, produits_expires: [], produits_expirant: [] },
        marketing: { depense: '100', ca_attribue: '250', nouveaux_clients: 2, campagnes_actives: 1, campagnes_roi_negatif: 0 },
        expenses: { variables: '100', previous: '80', non_categorisees: 0, non_categorisees_pct_count: 0, en_attente: 0 },
        fixed: { mensuel: '100' }, suppliers: { actifs: 1, total: 1 },
      }] };
      if (text.includes('INSERT INTO public.analytics_snapshots')) throw Object.assign(new Error('permission denied for table analytics_snapshots'), { code: '42501' });
      if (text.includes('FROM public.analytics_snapshots WHERE commerce_id')) throw Object.assign(new Error('permission denied for table analytics_snapshots'), { code: '42501' });
      throw new Error(`Unexpected analytics query: ${text}`);
    },
    release() {},
  };
  mock.method(db, 'connect', async () => client);
  t.after(async () => { mock.restoreAll(); await jwks.close(); });
  const app = express();
  app.use('/api/v1/commerces', requireAuth, AnalyticsRoutes);
  const response = await request(app)
    .get('/api/v1/commerces/4/analytics/overview?days=30')
    .set('Authorization', `Bearer ${jwks.token({ sub: '00000000-0000-4000-8000-000000000001' })}`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.data.kpis.finance.benefice_brut, 700);
  assert.equal(response.body.data.kpis.finance.benefice_net, 500);
  assert.equal(response.body.data.scores.finance.max, 25);
  assert.equal(response.body.data.scores.ventes.max, 20);
  assert.equal(response.body.data.scores.stocks.max, 20);
  assert.equal(response.body.data.scores.marketing.max, 15);
  assert.equal(response.body.data.scores.fournisseurs.max, 10);
  assert.equal(response.body.data.scores.charges.max, 10);
  assert.ok(response.body.data.missing_data.includes('historique des commandes, achats et réceptions fournisseurs'));
  for (const key of ['par_categorie','par_type','par_expiration','par_mouvement','ventes_par_produit']) {
    assert.ok(Array.isArray(response.body.data.kpis.exploration[key]), `exploration includes ${key}`);
  }
  const snapshot = calls.find(call => call.sql.includes('INSERT INTO public.analytics_snapshots'));
  assert.ok(snapshot, 'overview attempts the once-per-day commerce snapshot');
  assert.equal(response.body.data.history_available, false, 'missing snapshot privileges do not fail the health overview');
  assert.ok(response.body.data.missing_data.includes('droits de lecture et d’écriture de l’historique analytique'));
  assert.equal(calls.some(call => call.sql.includes('FROM public.permissions')), false, 'analytics relies on tenant membership and allowed role, not an unrelated permission override');
  assert.ok(calls.filter(call => call.sql.includes('commerce_id=$1')).every(call => call.values[0] === '4'));

  const historyResponse = await request(app)
    .get('/api/v1/commerces/4/analytics/history?days=30')
    .set('Authorization', `Bearer ${jwks.token({ sub: '00000000-0000-4000-8000-000000000001' })}`);
  assert.equal(historyResponse.status, 200);
  assert.equal(historyResponse.body.data.history_available, false);
  assert.deepEqual(historyResponse.body.data.items, []);
});
