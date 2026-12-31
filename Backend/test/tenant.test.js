import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { mock } from 'node:test';
import db from '../db.js';
import { requireAuth } from '../auth.js';
import { createJwksTestFixture } from '../test-support/jwt-fixture.js';
import { withTenant } from '../tenant.js';
import CommerceDataRoutes from '../routes/commerce.js';

const original = {
  url: process.env.SUPABASE_URL,
  secret: process.env.SUPABASE_JWT_SECRET
};
const jwks = await createJwksTestFixture();
process.env.SUPABASE_URL = jwks.url;
process.env.SUPABASE_JWT_SECRET = 'tenant-tests-only-signing-secret';

function token() {
  return jwks.token({ sub: '00000000-0000-4000-8000-000000000001', email: 'user-a@example.test' });
}

function fakeClient(roleRow) {
  const calls = [];
  return {
    calls,
    released: false,
    async query(sql) {
      calls.push(sql);
      if (sql === 'BEGIN' || sql === 'SET LOCAL row_security = on' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FROM pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false }] };
      if (sql.includes('set_config(')) return { rows: [] };
      if (sql.includes('INSERT INTO public.utilisateurs')) return { rows: [{ id: '10', actif: true, email: 'user-a@example.test' }] };
      if (sql.includes('FROM public.permissions')) return { rows: [] };
      if (sql.includes('FROM public.commerces c')) return { rows: roleRow ? [{ id: '1', role: roleRow }] : [] };
      throw new Error(`Unexpected SQL in test double: ${sql}`);
    },
    release() { this.released = true; }
  };
}

function appFor(roleRow) {
  const app = express();
  const client = fakeClient(roleRow);
  mock.method(db, 'connect', async () => client);
  app.get('/commerces/:commerceId/test', requireAuth, withTenant(['proprietaire', 'gerant'], async ({ commerceId }) => ({ body: { success: true, commerce_id: commerceId } })));
  return { app, client };
}

test('authenticated user cannot select a commerce with no real membership', async t => {
  const { app, client } = appFor(null);
  t.after(() => mock.restoreAll());
  const response = await request(app).get('/commerces/2/test').set('Authorization', `Bearer ${token()}`);
  assert.equal(response.status, 403);
  assert.equal(response.body.message, 'Accès non autorisé à cette ressource.');
  assert.ok(client.calls.includes('ROLLBACK'));
  assert.equal(client.released, true);
});

test('commerce context comes from a verified membership and is committed', async t => {
  const { app, client } = appFor('gerant');
  t.after(() => mock.restoreAll());
  const response = await request(app).get('/commerces/1/test').set('Authorization', `Bearer ${token()}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.commerce_id, '1');
  assert.ok(client.calls.includes('COMMIT'));
  assert.equal(client.released, true);
});

test('a real but insufficient commerce role is denied generically', async t => {
  const { app, client } = appFor('comptable');
  t.after(() => mock.restoreAll());
  const response = await request(app).get('/commerces/1/test').set('Authorization', `Bearer ${token()}`);
  assert.equal(response.status, 403);
  assert.equal(response.body.message, 'Accès non autorisé à cette ressource.');
  assert.equal(client.released, true);
});

test('tenant middleware rejects malformed commerce identifiers before database access', async t => {
  let calls = 0;
  mock.method(db, 'connect', async () => { calls += 1; throw new Error('must not connect'); });
  const app = express();
  app.get('/commerces/:commerceId/test', requireAuth, withTenant(['gerant'], async () => ({ body: { success: true } })));
  t.after(() => mock.restoreAll());
  const response = await request(app).get('/commerces/1e4/test').set('Authorization', `Bearer ${token()}`);
  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});

test('invalid commerce request body returns one 400 response after tenant authorization', async t => {
  const client = fakeClient('gerant');
  mock.method(db, 'connect', async () => client);
  const app = express();
  app.use(express.json());
  app.use('/commerces', requireAuth, CommerceDataRoutes);
  t.after(() => mock.restoreAll());

  const response = await request(app)
    .post('/commerces/1/produits')
    .set('Authorization', `Bearer ${token()}`)
    .send({ commerce_id: 2, nom: '', reference_produit: 'x' });

  assert.equal(response.status, 400);
  assert.equal(response.body.message, 'Données invalides.');
  assert.ok(client.calls.includes('COMMIT'));
});

test.after(async () => {
  await jwks.close();
  if (original.url === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = original.url;
  if (original.secret === undefined) delete process.env.SUPABASE_JWT_SECRET;
  else process.env.SUPABASE_JWT_SECRET = original.secret;
});
