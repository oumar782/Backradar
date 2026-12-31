import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { requireAuth } from '../auth.js';
import CommerceRoutes from '../routes/commerces.js';
import CommerceDataRoutes from '../routes/commerce.js';
import OperationsRoutes from '../routes/operations.js';

const app = express();
app.use(express.json());
app.use('/api/v1/commerces', requireAuth, CommerceRoutes, CommerceDataRoutes, OperationsRoutes);

test('commerce APIs reject unauthenticated reads before opening a database connection', async () => {
  const endpoints = [
    '/api/v1/commerces',
    '/api/v1/commerces/1',
    '/api/v1/commerces/1/produits',
    '/api/v1/commerces/1/ventes',
    '/api/v1/commerces/1/fournisseurs',
    '/api/v1/commerces/1/depenses',
    '/api/v1/commerces/1/charges',
    '/api/v1/commerces/1/dashboard',
    '/api/v1/commerces/1/analytics/overview'
  ];
  for (const endpoint of endpoints) {
    const response = await request(app).get(endpoint);
    assert.equal(response.status, 401, endpoint);
    assert.equal(response.body.message, 'Authentification requise.', endpoint);
  }
});

test('commerce APIs reject a malformed bearer token before opening a database connection', async () => {
  const response = await request(app)
    .get('/api/v1/commerces/123/produits')
    .set('Authorization', 'Bearer invalid-token');
  assert.equal(response.status, 401);
  assert.equal(response.body.message, 'Authentification requise.');
});
