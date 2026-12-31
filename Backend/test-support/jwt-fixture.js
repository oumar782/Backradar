import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';

export async function createJwksTestFixture() {
  const trusted = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const untrusted = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const keyId = 'monradar-test-es256';
  const jwk = { ...trusted.publicKey.export({ format: 'jwk' }), use: 'sig', alg: 'ES256', kid: keyId };
  const server = createServer((req, res) => {
    if (req.url !== '/auth/v1/.well-known/jwks.json') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;
  const issuer = `${url}/auth/v1`;
  const privateKey = trusted.privateKey.export({ format: 'pem', type: 'pkcs8' });
  const untrustedPrivateKey = untrusted.privateKey.export({ format: 'pem', type: 'pkcs8' });
  return {
    url,
    issuer,
    token(payload, { expiresIn = '2m', untrusted: useUntrustedKey = false } = {}) {
      return jwt.sign(payload, useUntrustedKey ? untrustedPrivateKey : privateKey, {
        algorithm: 'ES256', issuer, audience: 'authenticated', expiresIn, keyid: keyId
      });
    },
    close() {
      return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  };
}
