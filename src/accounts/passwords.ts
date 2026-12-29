import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, COST, (e, key) => (e ? no(e) : ok(key))));

/** Le mot de passe n'est jamais gardé : seulement un sel et une empreinte lente à calculer. */
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `s1.${salt.toString('base64url')}.${(await derive(password, salt)).toString('base64url')}`;
}

const NOBODY = `s1.${'A'.repeat(22)}.${'A'.repeat(43)}`;

/** Sans compte, on calcule quand même : le temps de réponse ne dit pas si l'adresse existe. */
export async function checkPassword(password: string, saved: string | null | undefined) {
  const [, salt, key] = (saved ?? NOBODY).split('.');
  const good = timingSafeEqual(await derive(password, Buffer.from(salt, 'base64url')), Buffer.from(key, 'base64url'));
  return good && !!saved;
}
