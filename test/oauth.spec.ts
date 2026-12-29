import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/** De faux Google et Apple, avec de vraies signatures. */
const cle = vi.hoisted(() => ({ jwk: {} }));
vi.mock('jose', async (original) => {
  const vrai = await original<typeof import('jose')>();
  return { ...vrai, createRemoteJWKSet: () => async () => vrai.importJWK(cle.jwk, 'RS256') };
});

const nonce = 'n'.repeat(20);
let oauth: import('../src/accounts/oauth.js').OAuth;
let signe: (p: JWTPayload, o?: { aud?: string; iss?: string; fin?: string; autre?: boolean }) => Promise<string>;

beforeAll(async () => {
  vi.stubEnv('GOOGLE_CLIENT_IDS', 'ios-id,android-id');
  vi.stubEnv('APPLE_BUNDLE_ID', 'app.snouz');
  vi.resetModules();
  const { OAuth } = await import('../src/accounts/oauth.js');
  oauth = new OAuth({ publicView: () => Promise.resolve({ features: { google: true, apple: true } }) } as never);
  const bonne = await generateKeyPair('RS256');
  const autre = await generateKeyPair('RS256');
  cle.jwk = await exportJWK(bonne.publicKey);
  signe = (p, o = {}) =>
    new SignJWT(p)
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(o.iss ?? 'https://accounts.google.com')
      .setAudience(o.aud ?? 'android-id')
      .setExpirationTime(o.fin ?? '5m')
      .sign(o.autre ? autre.privateKey : bonne.privateKey);
});

describe('jetons de Google et d’Apple', () => {
  it('un bon jeton donne la bonne personne', async () => {
    expect(await oauth.identity('google', await signe({ sub: 'g1', nonce }), nonce)).toEqual({ googleSub: 'g1' });
    expect(await oauth.identity('apple', await signe({ sub: 'a1', nonce }, { iss: 'https://appleid.apple.com', aud: 'app.snouz' }), nonce)).toEqual({ appleSub: 'a1' });
  });

  it('refuse un autre nonce, une autre app, un autre émetteur, une fausse signature, un jeton fini', async () => {
    const mauvais = [
      await signe({ sub: 'g1', nonce: 'autre' }),
      await signe({ sub: 'g1' }),
      await signe({ nonce }),
      await signe({ sub: 'g1', nonce }, { aud: 'autre-app' }),
      await signe({ sub: 'g1', nonce }, { iss: 'https://appleid.apple.com' }),
      await signe({ sub: 'g1', nonce }, { autre: true }),
      await signe({ sub: 'g1', nonce }, { fin: '-1m' }),
    ];
    for (const jeton of mauvais) await expect(oauth.identity('google', jeton, nonce)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});
