import { compactVerify, importPKCS8, SignJWT } from 'jose';
import { createHash, X509Certificate } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../common/errors.js';
import { env } from '../config/env.js';

export type Receipt = { transactionId: string };

/** Empreinte publique du certificat racine « Apple Root CA - G3 ». */
const APPLE_ROOT = '63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79';
// Marques d'Apple dans les certificats des reçus : 1.2.840.113635.100.6.11.1 et .6.2.1
const OID_LEAF = Buffer.from('060a2a864886f7636406' + '0b01', 'hex');
const OID_INTER = Buffer.from('060a2a864886f7636406' + '0201', 'hex');

const applePayload = z.object({
  bundleId: z.string(),
  productId: z.string(),
  transactionId: z.string().min(1).max(100),
  environment: z.string(),
  appAccountToken: z.string().optional(),
  revocationDate: z.number().optional(),
  quantity: z.number().optional(),
});

/** Vérifie la transaction signée par Apple, jusqu'à son certificat racine. */
export async function checkApple(jws: string, productId: string, playerId: string, now: Date): Promise<Receipt> {
  const [entete] = jws.split('.');
  const { x5c, alg } = z.object({ x5c: z.array(z.string()).length(3), alg: z.literal('ES256') }).parse(JSON.parse(Buffer.from(entete, 'base64url').toString()));
  const [leaf, inter, root] = x5c.map((c) => new X509Certificate(Buffer.from(c, 'base64')));
  const valable = [leaf, inter, root].every((c) => new Date(c.validFrom) <= now && now <= new Date(c.validTo));
  const chaine =
    root.fingerprint256 === APPLE_ROOT &&
    inter.checkIssued(root) &&
    inter.verify(root.publicKey) &&
    leaf.checkIssued(inter) &&
    leaf.verify(inter.publicKey) &&
    leaf.raw.includes(OID_LEAF) &&
    inter.raw.includes(OID_INTER);
  if (!valable || !chaine) throw new AppError('RECEIPT_REFUSED');
  const { payload } = await compactVerify(jws, leaf.publicKey, { algorithms: [alg] });
  const t = applePayload.parse(JSON.parse(Buffer.from(payload).toString()));
  const bon = t.bundleId === env.APPLE_BUNDLE_ID && t.productId === productId && t.environment === env.APPLE_ENVIRONMENT && t.appAccountToken?.toLowerCase() === playerId && !t.revocationDate && (t.quantity ?? 1) === 1;
  if (!bon) throw new AppError('RECEIPT_REFUSED');
  return { transactionId: t.transactionId };
}

const compte = z.object({ client_email: z.string(), private_key: z.string() });
const googlePurchase = z.object({ purchaseState: z.number(), obfuscatedExternalAccountId: z.string().optional(), quantity: z.number().optional() });

/** Demande à Google Play si le jeton d'achat est vrai, payé, et bien à ce joueur. */
export async function checkGoogle(token: string, productId: string, playerId: string): Promise<Receipt> {
  const cle = compte.parse(JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON ?? '{}'));
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/androidpublisher' })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(cle.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(await importPKCS8(cle.private_key, 'RS256'));
  const signal = AbortSignal.timeout(10_000);
  const acces = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal,
  });
  const { access_token } = z.object({ access_token: z.string() }).parse(await acces.json());
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(env.ANDROID_PACKAGE_NAME ?? '')}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${access_token}` }, signal });
  if (!res.ok) throw new AppError('RECEIPT_REFUSED');
  const p = googlePurchase.parse(await res.json());
  if (p.purchaseState !== 0 || p.obfuscatedExternalAccountId !== playerId || (p.quantity ?? 1) !== 1) throw new AppError('RECEIPT_REFUSED');
  return { transactionId: createHash('sha256').update(token).digest('hex') };
}
