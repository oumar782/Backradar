import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import AuthRoutes from '../routes/auth.js';

const app = express();
app.use(express.json());
app.use('/api/v1/auth', AuthRoutes);

test('signup rejects short passwords and unknown fields before calling Supabase', async () => {
  const response = await request(app).post('/api/v1/auth/signup').send({
    email: 'person@example.com', password: 'short', prenom: 'Test', nom: 'User', role: 'proprietaire'
  });
  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
  assert.match(response.body.fields.join(','), /password|role/);
});

test('login rejects malformed email and extra properties', async () => {
  const response = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email', password: 'not-empty', commerce_id: 1 });
  assert.equal(response.status, 400);
  assert.equal(response.body.message, 'Données invalides.');
});

test('password recovery rejects malformed input before any external request', async () => {
  const invalid = await request(app).post('/api/v1/auth/password/forgot').send({ email: 'invalid' });
  assert.equal(invalid.status, 400);
});

test('password recovery reports missing Supabase server configuration explicitly', async () => {
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  try {
    const response = await request(app).post('/api/v1/auth/password/forgot').send({ email: 'person@example.com' });
    assert.equal(response.status, 503);
    assert.equal(response.body.message, 'Configuration Supabase manquante côté serveur.');
  } finally {
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = originalKey;
  }
});

test('protected profile route requires a bearer token', async () => {
  const response = await request(app).get('/api/v1/auth/profile');
  assert.equal(response.status, 401);
  assert.equal(response.body.message, 'Authentification requise.');
});
