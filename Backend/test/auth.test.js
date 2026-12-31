import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySupabaseToken } from '../auth.js';
import { createJwksTestFixture } from '../test-support/jwt-fixture.js';

const original = { url: process.env.SUPABASE_URL };
const jwks = await createJwksTestFixture();

function configureAuth() {
  process.env.SUPABASE_URL = jwks.url;
}

function restoreAuth() {
  if (original.url === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = original.url;
}

test('Supabase JWT verifier accepts a correctly signed, scoped, unexpired token', async () => {
  configureAuth();
  try {
    const token = jwks.token({ sub: '00000000-0000-4000-8000-000000000001' });
    const payload = await verifySupabaseToken(token);
    assert.equal(payload.sub, '00000000-0000-4000-8000-000000000001');
  } finally {
    restoreAuth();
  }
});

test('Supabase JWT verifier rejects expired tokens', async () => {
  configureAuth();
  try {
    const token = jwks.token({ sub: '00000000-0000-4000-8000-000000000001' }, { expiresIn: -1 });
    await assert.rejects(verifySupabaseToken(token));
  } finally {
    restoreAuth();
  }
});

test('Supabase JWT verifier rejects tokens with an untrusted signature', async () => {
  configureAuth();
  try {
    const token = jwks.token({ sub: '00000000-0000-4000-8000-000000000001' }, { untrusted: true });
    await assert.rejects(verifySupabaseToken(token));
  } finally {
    restoreAuth();
  }
});

test.after(async () => { restoreAuth(); await jwks.close(); });
