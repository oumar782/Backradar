import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';

const migration = fs.readFileSync(fileURLToPath(new URL('../migrations/20261202_multitenant_core.sql', import.meta.url)), 'utf8');
const apiSpecText = fs.readFileSync(fileURLToPath(new URL('../openapi.yaml', import.meta.url)), 'utf8');
const apiSpecDocument = parseDocument(apiSpecText, { uniqueKeys: true });

const tenantTables = [
  'fournisseurs', 'produits', 'clients', 'ventes', 'lignes_vente', 'depenses', 'charges',
  'paiements_charges', 'mouvements_stock', 'retours_stock', 'campagnes_marketing',
  'performances_campagnes', 'alertes', 'recommandations', 'actions', 'objectifs',
  'scores_commerce', 'anomalies', 'previsions', 'imports', 'lignes_import', 'erreurs_import',
  'rapports', 'preferences_notifications', 'messages_whatsapp', 'journal_audit'
];

test('all required business tables include commerce_id and are in the forced-RLS set', () => {
  const rlsTableSet = migration.match(/tables text\[\]:=ARRAY\[(.*?)\];/s)?.[1];
  assert.ok(rlsTableSet, 'RLS table list must be declared');

  for (const table of tenantTables) {
    const escaped = table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const block = migration.match(new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${escaped} \\(([\\s\\S]*?)\\n\\);`))?.[1];
    assert.ok(block, `missing table definition: ${table}`);
    assert.match(block, /\bcommerce_id\b/, `${table} lacks commerce_id`);
    assert.ok(rlsTableSet.includes(`'${table}'`), `${table} is not in the RLS table list`);
  }

  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /FOR SELECT/);
  assert.match(migration, /FOR INSERT/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /FOR DELETE/);
});

test('business RPCs enforce database-side stock and sale invariants', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.ajouter_mouvement_stock[\s\S]*?FOR UPDATE/);
  assert.match(migration, /q_apres<0/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.creer_vente/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.annuler_vente/);
  assert.match(migration, /SECURITY DEFINER SET search_path = public, pg_temp/);
  assert.match(migration, /NOBYPASSRLS/);
});

test('OpenAPI parses with unique keys and documents only implemented route families', () => {
  assert.deepEqual(apiSpecDocument.errors, []);
  const spec = apiSpecDocument.toJS();
  assert.ok(spec.paths['/api/v1/auth/login']);
  assert.ok(spec.paths['/api/v1/commerces/{commerceId}/produits']);
  assert.ok(spec.paths['/api/v1/commerces/{commerceId}/ventes']);
  assert.equal(spec.paths['/api/v1/rapports'], undefined);
});
