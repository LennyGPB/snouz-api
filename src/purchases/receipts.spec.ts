import { SignJWT } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { checkApple } from './receipts.js';

it('un reçu Apple signé par quelqu’un d’autre est refusé', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jws = await new SignJWT({ bundleId: 'x', productId: 'p' }).setProtectedHeader({ alg: 'ES256', x5c: ['AAAA', 'AAAA', 'AAAA'] }).sign(privateKey);
  await expect(checkApple(jws, 'p', 'joueur', new Date())).rejects.toThrow();
  await expect(checkApple('nimporte.quoi.ici', 'p', 'joueur', new Date())).rejects.toThrow();
});
