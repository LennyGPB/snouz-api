import { randomInt } from 'node:crypto';
import { AppError } from '../common/errors.js';

/** Mots refusés partout dans un nom, en français et en anglais, écrits sans accent. */
const PARTOUT = (
  'connard connasse salope salaud encule enkule putain pute batard niker ntm fdp pedophil pedofil ' +
  'negro negre nigger nigga bougnoul bicot youpin youtre chinetoque tapette tarlouze tafiole gouine pouffiasse petasse ' +
  'branleur branlette bander couille chatte bite zizi foutre sperme sodomie partouze suceuse ' +
  'hitler nazi himmler goebbels daesh terroris suicid ' +
  'fuck shit bitch cunt whore slut faggot dickhead asshole bastard wank jizz blowjob dildo penis vagina porn ' +
  'rapist retard tranny kike chink pussy cumshot hentai molest'
).split(' ');

/** Mots refusés seulement s'ils sont seuls : ils existent aussi à l'intérieur de vrais noms. */
const SEULS = new Set(
  'con conne cul nique spic kkk pd pede viol violeur violer sexe sex cum cock dick tits anal anus fag rape xxx merde caca prout admin administrateur moderateur moderator support snouz officiel official'.split(' '),
);

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };

const plat = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function nameIsOk(name: string): boolean {
  const base = plat(name);
  const mots = base.split(/[^a-z0-9]+/).filter(Boolean);
  for (const texte of [base, base.replace(/\d/g, (c) => LEET[c] ?? c)]) {
    const colle = texte.replace(/[^a-z]/g, '');
    // « fuuuck » et « fuck » se valent.
    const court = colle.replace(/(.)\1+/g, '$1');
    if (PARTOUT.some((m) => colle.includes(m) || court.includes(m.replace(/(.)\1+/g, '$1')))) return false;
    if (SEULS.has(colle) || SEULS.has(court)) return false;
  }
  return !mots.some((m) => SEULS.has(m) || SEULS.has(m.replace(/\d/g, (c) => LEET[c] ?? c)));
}

/** Nettoie et vérifie un nom : 2 à 12 lettres ou chiffres, espaces, tirets et apostrophes simples. */
export function cleanName(raw: string): string {
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  const forme = /^[\p{Script=Latin}\d](?:[\p{Script=Latin}\d]|[ '’-](?=[\p{Script=Latin}\d]))*$/u;
  if ([...name].length < 2 || [...name].length > 12 || !forme.test(name) || !/\p{L}/u.test(name) || !nameIsOk(name)) {
    throw new AppError('NAME_REFUSED');
  }
  return name;
}

// Sans 0, O, 1, I, L : on se les dicte à voix haute.
const SIGNES = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Code ami : le nom, puis 4 signes au hasard. Deux chiffres se devineraient trop vite. */
export function friendCode(name: string | null): string {
  const debut = name
    ? plat(name)
        .replace(/[^a-z0-9]/g, '')
        .toUpperCase()
        .slice(0, 8)
    : '';
  const suite = Array.from({ length: 4 }, () => SIGNES[randomInt(SIGNES.length)]).join('');
  return `${debut || 'BLOB'}-${suite}`;
}
