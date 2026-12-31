import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { synchronizeFinancialHealthAlerts, synchronizePositivePerformanceAlerts } from '../routes/analytics.js';
import { synchronizeSalesDashboardAlerts } from '../routes/sales-alerts.js';

const migration = fs.readFileSync(fileURLToPath(new URL('../migrations/20261202_multitenant_core.sql', import.meta.url)), 'utf8')
  .replace(/^CREATE EXTENSION IF NOT EXISTS [^;]+;\s*$/gm, '')
  .replace(/^CREATE INDEX IF NOT EXISTS (produits_nom_trgm_idx|clients_nom_trgm_idx).*\r?\n/gm, '');
const alertsMigration = fs.readFileSync(fileURLToPath(new URL('../migrations/20261218_dashboard_radar_alerts.sql', import.meta.url)), 'utf8');
const financialAlertsMigration = fs.readFileSync(fileURLToPath(new URL('../migrations/20261222_financial_anomaly_alerts.sql', import.meta.url)), 'utf8');
const analyticsMigration = fs.readFileSync(fileURLToPath(new URL('../migrations/20261219_analytics_snapshots.sql', import.meta.url)), 'utf8');
const analyticsRoute = fs.readFileSync(fileURLToPath(new URL('../routes/analytics.js', import.meta.url)), 'utf8');
const analyticsQuery = analyticsRoute.match(/const result = await client\.query\(`([\s\S]*?)`, \[commerceId, days\]\);/)?.[1];
const operationsRoute = fs.readFileSync(fileURLToPath(new URL('../routes/operations.js', import.meta.url)), 'utf8');
const expenseAlertQuery = operationsRoute.match(/await client\.query\(\s*`(WITH atypiques AS \([\s\S]*?ON CONFLICT DO NOTHING)`, \[commerceId\]\);/)?.[1];

test('migration applies and RLS isolates two commerce tenants in PostgreSQL', async () => {
  const database = new PGlite();
  try {
    await database.exec('CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY);');
    await database.exec(migration);
    await database.exec(alertsMigration);
    await database.exec(financialAlertsMigration);
    await database.exec(analyticsMigration);
    const snapshotTable = await database.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='public.analytics_snapshots'::regclass");
    assert.equal(snapshotTable.rows[0].relrowsecurity, true);
    assert.equal(snapshotTable.rows[0].relforcerowsecurity, true);

    const authIds = [
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002'
    ];
    await database.query('INSERT INTO auth.users(id) VALUES ($1),($2)', authIds);
    const users = await database.query(
      `INSERT INTO public.utilisateurs(auth_user_id,email,prenom,nom)
       VALUES($1,'a@example.test','A','Owner'),($2,'b@example.test','B','Owner') RETURNING id`, authIds
    );
    const commerces = await database.query(
      `INSERT INTO public.commerces(proprietaire_id,nom,slug)
       VALUES($1,'Commerce A','commerce-a'),($2,'Commerce B','commerce-b') RETURNING id`,
      [users.rows[0].id, users.rows[1].id]
    );
    await database.query(
      `INSERT INTO public.produits(commerce_id,nom,reference_produit,quantite_stock,prix_vente,prix_achat)
       VALUES($1,'Produit A','A-1',3,10,4),($2,'Produit B','B-1',5,20,8)`,
      [commerces.rows[0].id, commerces.rows[1].id]
    );
    const products = await database.query('SELECT id,nom FROM public.produits WHERE commerce_id=$1 ORDER BY id', [commerces.rows[0].id]);
    for (const [prefix, productId, pending, cancelled] of [
      ['SA', products.rows[0].id, 8, 1],
    ]) {
      await database.query(
        `INSERT INTO public.ventes(commerce_id,reference_vente,canal,statut,date_vente)
         SELECT $1,$2||'-'||i,'boutique',
           CASE WHEN i<=$3 THEN 'en_attente'::public.statut_vente WHEN i<=$3+$4 THEN 'annulee'::public.statut_vente ELSE 'confirmee'::public.statut_vente END,
           current_date-1
         FROM generate_series(1,10) AS i`,
        [commerces.rows[0].id, prefix, pending, cancelled]
      );
      await database.query(
        `INSERT INTO public.lignes_vente(commerce_id,vente_id,produit_id,quantite,prix_unitaire_vente,prix_unitaire_achat,montant_total_ligne,marge_ligne)
         SELECT $1,v.id,$2,CASE WHEN v.reference_vente=$3||'-10' THEN 200 ELSE 2 END,10,8,20,
           CASE WHEN $3='SA' AND v.reference_vente=$3||'-10' THEN -5 ELSE 0 END
         FROM public.ventes v WHERE v.commerce_id=$1 AND v.reference_vente LIKE $3||'-%'`,
        [commerces.rows[0].id, productId, prefix]
      );
    }
    const salesAlerts = await synchronizeSalesDashboardAlerts(database, commerces.rows[0].id, { financeAllowed: true });
    assert.ok(salesAlerts.anomalies >= 3);
    const activeSalesAlerts = await database.query(
      `SELECT type_alerte,donnees_contexte FROM public.alertes
       WHERE commerce_id=$1 AND donnees_contexte->>'source'='sales_dashboard' AND statut IN ('nouvelle','vue','en_cours')`,
      [commerces.rows[0].id]
    );
    assert.ok(activeSalesAlerts.rows.some(row => row.donnees_contexte.alert_key === `produit:${products.rows[0].id}:attente`));
    assert.ok(activeSalesAlerts.rows.some(row => row.type_alerte === 'sante_financiere' && row.donnees_contexte.alert_key === `produit:${products.rows[0].id}:marge_negative`));
    await synchronizeSalesDashboardAlerts(database, commerces.rows[0].id, { financeAllowed: true });
    const duplicateCount = await database.query(
      `SELECT COUNT(*)::int AS total FROM public.alertes
       WHERE commerce_id=$1 AND donnees_contexte->>'source'='sales_dashboard' AND statut IN ('nouvelle','vue','en_cours')`,
      [commerces.rows[0].id]
    );
    assert.equal(duplicateCount.rows[0].total, activeSalesAlerts.rows.length, 'repeated synchronization does not duplicate active signals');

    assert.ok(expenseAlertQuery, 'financial expense alert query can be extracted from the service');
    await database.query(
      `INSERT INTO public.depenses(commerce_id,reference_depense,libelle,categorie,montant,date_depense,statut)
       VALUES($1,'D-1','Charge 1','Divers',100,current_date-5,'normal'),
         ($1,'D-2','Charge 2','Divers',110,current_date-4,'normal'),
         ($1,'D-3','Charge 3','Divers',120,current_date-3,'normal'),
         ($1,'D-4','Charge 4','Divers',130,current_date-2,'normal'),
         ($1,'D-5','Charge 5','Divers',140,current_date-1,'normal'),
         ($1,'D-6','Dépense atypique','Autre',2000,current_date,'normal')`,
      [commerces.rows[0].id]
    );
    await database.query(expenseAlertQuery, [commerces.rows[0].id]);
    const expenseAlert = await database.query(
      "SELECT donnees_contexte FROM public.alertes WHERE commerce_id=$1 AND type_alerte='depense_atypique' AND statut IN ('nouvelle','vue','en_cours')",
      [commerces.rows[0].id]
    );
    assert.equal(expenseAlert.rows.length, 1, 'today expense is detected against recent normal expenses across categories');
    assert.equal(expenseAlert.rows[0].donnees_contexte.observations_historiques, 5);

    const healthAnalysis = { period_days: 30, alerts: [
      { metric_name: 'Bénéfice net', metric_value: -500, message: 'Le commerce perd de l’argent.', action: 'Réduire les coûts.' },
      { metric_name: 'Marge nette / CA', metric_value: 25, message: 'La marge nette est sous l’objectif.', action: 'Analyser les coûts.' },
    ] };
    await synchronizeFinancialHealthAlerts(database, commerces.rows[0].id, healthAnalysis);
    await synchronizeFinancialHealthAlerts(database, commerces.rows[0].id, healthAnalysis);
    let healthAlerts = await database.query("SELECT statut,donnees_contexte,url_action FROM public.alertes WHERE commerce_id=$1 AND type_alerte='sante_financiere' AND COALESCE(donnees_contexte->>'source','')<>'sales_dashboard'", [commerces.rows[0].id]);
    assert.equal(healthAlerts.rows.length, 2, 'financial health alerts are deduplicated');
    assert.equal(healthAlerts.rows[0].url_action, `/app/${commerces.rows[0].id}/sante/finance`);
    await synchronizeFinancialHealthAlerts(database, commerces.rows[0].id, { period_days: 30, alerts: [] });
    healthAlerts = await database.query("SELECT statut,donnees_contexte FROM public.alertes WHERE commerce_id=$1 AND type_alerte='sante_financiere' AND COALESCE(donnees_contexte->>'source','')<>'sales_dashboard'", [commerces.rows[0].id]);
    assert.equal(healthAlerts.rows[0].statut, 'resolue', 'financial health alert resolves when the condition disappears');
    assert.equal(healthAlerts.rows[0].donnees_contexte.condition_active, false);

    const positivePerformance = {
      period_days: 30,
      alerts: [],
      kpis: {
        finance: { benefice_net: 1000, marge_nette_pct: 55 },
        ventes: { croissance_ca: 0.25 },
        marketing: { roas: 4, depense: 100 },
      },
    };
    await synchronizePositivePerformanceAlerts(database, commerces.rows[0].id, positivePerformance);
    await synchronizePositivePerformanceAlerts(database, commerces.rows[0].id, positivePerformance);
    let positiveAlerts = await database.query("SELECT donnees_contexte,url_action FROM public.alertes WHERE commerce_id=$1 AND type_alerte='performance_positive' AND statut='nouvelle'", [commerces.rows[0].id]);
    assert.equal(positiveAlerts.rows.length, 3, 'strong positive indicators create separate, deduplicated performance alerts');
    assert.ok(positiveAlerts.rows.some(row => row.donnees_contexte.indicateur === 'croissance_ca' && row.url_action.endsWith('/ventes')));
    await synchronizePositivePerformanceAlerts(database, commerces.rows[0].id, {
      period_days: 30, alerts: [],
      kpis: { finance: { benefice_net: 100, marge_nette_pct: 40 }, ventes: { croissance_ca: 0.05 }, marketing: { roas: 2, depense: 100 } },
    });
    positiveAlerts = await database.query("SELECT statut,donnees_contexte FROM public.alertes WHERE commerce_id=$1 AND type_alerte='performance_positive'", [commerces.rows[0].id]);
    assert.ok(positiveAlerts.rows.every(row => row.statut === 'resolue' && row.donnees_contexte.condition_active === false));

    assert.ok(analyticsQuery, 'analytics aggregate query can be extracted from the service');
    const analyticsResult = await database.query(analyticsQuery, [commerces.rows[0].id, 30]);
    assert.equal(analyticsResult.rows.length, 1, 'the analytics aggregate executes against the real commerce schema');

    const productA = await database.query("SELECT id FROM public.produits WHERE commerce_id=$1 AND reference_produit='A-1'", [commerces.rows[0].id]);
    const initialAlert = await database.query("SELECT id FROM public.alertes WHERE commerce_id=$1 AND type_alerte='stock_bas' AND statut IN ('nouvelle','vue','en_cours')", [commerces.rows[0].id]);
    assert.equal(initialAlert.rows.length, 1, 'inserting a product below its stock threshold creates one alert');

    await database.query('UPDATE public.produits SET quantite_stock=11 WHERE id=$1', [productA.rows[0].id]);
    let openAlert = await database.query("SELECT id,donnees_contexte FROM public.alertes WHERE commerce_id=$1 AND type_alerte='stock_bas' AND statut IN ('nouvelle','vue','en_cours')", [commerces.rows[0].id]);
    assert.equal(openAlert.rows.length, 0, 'restocking above the threshold resolves the alert');

    await database.query('UPDATE public.produits SET quantite_stock=3 WHERE id=$1', [productA.rows[0].id]);
    openAlert = await database.query("SELECT id FROM public.alertes WHERE commerce_id=$1 AND type_alerte='stock_bas' AND statut IN ('nouvelle','vue','en_cours')", [commerces.rows[0].id]);
    assert.equal(openAlert.rows.length, 1, 'a new threshold crossing creates a new alert');

    await database.query("UPDATE public.alertes SET statut='resolue',date_resolution=now() WHERE id=$1", [openAlert.rows[0].id]);
    await database.query('UPDATE public.produits SET quantite_stock=2 WHERE id=$1', [productA.rows[0].id]);
    openAlert = await database.query("SELECT id FROM public.alertes WHERE commerce_id=$1 AND type_alerte='stock_bas' AND statut IN ('nouvelle','vue','en_cours')", [commerces.rows[0].id]);
    assert.equal(openAlert.rows.length, 0, 'manually resolving an alert does not reopen it while the condition persists');

    await database.query('UPDATE public.produits SET quantite_stock=11 WHERE id=$1', [productA.rows[0].id]);
    await database.query('UPDATE public.produits SET quantite_stock=3 WHERE id=$1', [productA.rows[0].id]);
    openAlert = await database.query("SELECT id FROM public.alertes WHERE commerce_id=$1 AND type_alerte='stock_bas' AND statut IN ('nouvelle','vue','en_cours')", [commerces.rows[0].id]);
    assert.equal(openAlert.rows.length, 1, 'the alert can be raised again after the stock condition clears and returns');
    await database.query('UPDATE public.produits SET quantite_stock=3 WHERE id=$1', [productA.rows[0].id]);
    await database.query(
      `INSERT INTO public.clients(commerce_id,nom) VALUES($1,'Client B')`,
      [commerces.rows[1].id]
    );
    const foreignClient = await database.query('SELECT id FROM public.clients WHERE commerce_id=$1', [commerces.rows[1].id]);
    const foreignProduct = await database.query('SELECT id FROM public.produits WHERE commerce_id=$1', [commerces.rows[1].id]);

    await database.exec('BEGIN');
    await database.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [authIds[0]]);
    await database.exec('SET LOCAL ROLE monradar_api');

    const visibleProducts = await database.query('SELECT id,commerce_id FROM public.produits ORDER BY id');
    assert.equal(visibleProducts.rows.length, 1);
    assert.equal(visibleProducts.rows[0].commerce_id, commerces.rows[0].id);
    const visibleStockAnalytics = await database.query('SELECT commerce_id FROM public.vue_indicateurs_stock');
    assert.deepEqual(visibleStockAnalytics.rows.map(row => row.commerce_id), [commerces.rows[0].id]);

    const crossTenantUpdate = await database.query(
      'UPDATE public.produits SET nom=$1 WHERE commerce_id=$2',
      ['Compromis', commerces.rows[1].id]
    );
    assert.equal(crossTenantUpdate.rowCount, 0);

    await database.exec('SAVEPOINT denied_insert');
    await assert.rejects(
      database.query('INSERT INTO public.produits(commerce_id,nom,reference_produit) VALUES($1,$2,$3)', [commerces.rows[1].id, 'Intrus', 'X-1']),
      error => error.code === '42501'
    );
    await database.exec('ROLLBACK TO SAVEPOINT denied_insert');

    await database.exec('SAVEPOINT denied_delete');
    await assert.rejects(
      database.query('DELETE FROM public.produits WHERE commerce_id=$1', [commerces.rows[1].id]),
      error => error.code === '42501'
    );
    await database.exec('ROLLBACK TO SAVEPOINT denied_delete');

    await database.exec('SAVEPOINT denied_policy_change');
    await assert.rejects(database.exec('ALTER POLICY produits_select ON public.produits USING (true)'));
    await database.exec('ROLLBACK TO SAVEPOINT denied_policy_change');

    await database.exec('SAVEPOINT denied_negative_stock');
    await assert.rejects(
      database.query(
        `SELECT public.ajouter_mouvement_stock($1,$2,'sortie',-99,'test',NULL,$3)`,
        [commerces.rows[0].id, visibleProducts.rows[0].id, users.rows[0].id]
      ),
      error => error.code === '23514'
    );
    await database.exec('ROLLBACK TO SAVEPOINT denied_negative_stock');

    await database.exec('SAVEPOINT denied_foreign_product_sale');
    await assert.rejects(
      database.query(
        `SELECT public.creer_vente($1,NULL,'FOREIGN-PRODUCT','boutique','en_attente',0,0,$2::jsonb,$3)`,
        [commerces.rows[0].id, JSON.stringify([{ produit_id: foreignProduct.rows[0].id, quantite: 1 }]), users.rows[0].id]
      ),
      error => error.code === '42501'
    );
    await database.exec('ROLLBACK TO SAVEPOINT denied_foreign_product_sale');

    await database.exec('SAVEPOINT denied_foreign_client_sale');
    await assert.rejects(
      database.query(
        `SELECT public.creer_vente($1,$2,'FOREIGN-CLIENT','boutique','en_attente',0,0,$3::jsonb,$4)`,
        [commerces.rows[0].id, foreignClient.rows[0].id, JSON.stringify([{ produit_id: visibleProducts.rows[0].id, quantite: 1 }]), users.rows[0].id]
      ),
      error => error.code === '42501'
    );
    await database.exec('ROLLBACK TO SAVEPOINT denied_foreign_client_sale');

    const sale = await database.query(
      `SELECT public.creer_vente($1,NULL,'TEST-1','boutique','payee',0,0,$2::jsonb,$3) AS id`,
      [commerces.rows[0].id, JSON.stringify([{ produit_id: visibleProducts.rows[0].id, quantite: 1 }]), users.rows[0].id]
    );
    assert.ok(sale.rows[0].id);
    const updatedProduct = await database.query('SELECT quantite_stock FROM public.produits WHERE id=$1', [visibleProducts.rows[0].id]);
    assert.equal(updatedProduct.rows[0].quantite_stock, 2);

    await database.exec('ROLLBACK');
  } finally {
    await database.close();
  }
});
