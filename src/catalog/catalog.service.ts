import { Injectable } from '@nestjs/common';
import { createHmac, randomInt } from 'node:crypto';
import { env, isProd } from '../config/env.js';
import { Db } from '../db/db.service.js';
import type { Blob, Pack, Rarity } from '../generated/prisma/client.js';
import { DEFAULTS, settingsSchema, type SettingKey, type Settings } from './settings.js';

type Etat = { blobs: Blob[]; settings: Settings; packs: Pack[] };
/** Un pack n'est en vente que s'il a un prix et un produit dans les magasins. */
const forSale = (p: Pack) => p.price !== null && p.productId !== null;
export const RARITIES: Rarity[] = ['COMMON', 'RARE', 'EPIC', 'LEGENDARY'];

/** Blobs, chances et réglages, gardés en mémoire. Rechargés seulement quand l'admin les modifie. */
@Injectable()
export class Catalog {
  private etat: Promise<Etat> | null = null;

  constructor(private readonly db: Db) {}

  reload() {
    this.etat = null;
  }

  private get(): Promise<Etat> {
    this.etat ??= this.load().catch((e: unknown) => {
      this.etat = null;
      throw e;
    });
    return this.etat;
  }

  private async load(): Promise<Etat> {
    const [blobs, rows, packs] = await Promise.all([this.db.blob.findMany({ orderBy: { position: 'asc' } }), this.db.setting.findMany(), this.db.pack.findMany({ orderBy: { size: 'asc' } })]);
    const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const settings = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as SettingKey[]) {
      const lu = settingsSchema.shape[key].safeParse({ ...DEFAULTS[key], ...(saved[key] as object) });
      if (lu.success) Object.assign(settings, { [key]: lu.data });
    }
    return { blobs, settings, packs };
  }

  async settings() {
    return (await this.get()).settings;
  }

  async blob(id: string) {
    return (await this.get()).blobs.find((b) => b.id === id);
  }

  async activeBlobs() {
    return (await this.get()).blobs.filter((b) => b.active);
  }

  async packs() {
    return (await this.get()).packs;
  }

  /** Le pack en vente sous ce produit. Rien tant que les achats sont coupés. */
  async packOf(productId: string) {
    const { packs, settings } = await this.get();
    return this.purchasesReady(settings.features.purchases) ? packs.find((p) => forSale(p) && p.productId === productId) : undefined;
  }

  /** Ce que l'app a le droit de savoir. Une fonction sans sa clé reste coupée, même si l'admin l'allume. */
  async publicView() {
    const { settings: s, packs } = await this.get();
    const f = s.features;
    const selling = this.purchasesReady(f.purchases);
    return {
      blobs: (await this.activeBlobs()).map((b) => ({
        id: b.id,
        name: b.name,
        rarity: b.rarity,
        color: b.color,
        swallowed: { fr: b.swallowedFr, en: b.swallowedEn },
        problem: { fr: b.problemFr, en: b.problemEn },
        imageUrl: b.imageUrl,
      })),
      chances: s.chances,
      gains: s.gains,
      limits: { minAge: s.limits.minAge, marketDays: s.limits.marketDays, priceMin: s.limits.priceMin, priceMax: s.limits.priceMax },
      features: {
        market: f.market,
        trades: f.trades,
        auctions: f.auctions,
        purchases: selling,
        google: f.google && env.GOOGLE_CLIENT_IDS.length > 0,
        apple: f.apple && !!env.APPLE_BUNDLE_ID,
        push: f.push && !!env.EXPO_ACCESS_TOKEN,
        emailCode: this.codeReady(f.emailCode),
      },
      packs: packs.map((p) => (selling && forSale(p) ? { size: p.size, productId: p.productId, price: p.price } : { size: p.size, productId: null, price: null })),
    };
  }

  /** En ligne, pas de code sans de quoi envoyer l'e-mail. */
  private codeReady(on: boolean) {
    return on && (!isProd || !!env.RESEND_API_KEY);
  }

  async emailCodeOn() {
    return this.codeReady((await this.settings()).features.emailCode);
  }

  private purchasesReady(on: boolean) {
    return on && (!!env.APPLE_BUNDLE_ID || !!(env.ANDROID_PACKAGE_NAME && env.GOOGLE_SERVICE_ACCOUNT_JSON));
  }

  async purchasesOn() {
    return this.purchasesReady((await this.settings()).features.purchases);
  }

  /**
   * Tirage au sort : générateur cryptographique, côté serveur uniquement.
   * Avec un ticket (joueur, jour, bulle), le résultat est fixé d'avance par un secret du serveur :
   * la Home peut montrer qui dort dans la bulle sans rien écrire en base.
   */
  async drawBlob(ticket?: string): Promise<Blob> {
    const pick = (label: string, max: number) => (ticket ? createHmac('sha256', env.HASH_SECRET).update(`tirage:${ticket}:${label}`).digest().readUIntBE(0, 6) % max : randomInt(max));
    const { settings } = await this.get();
    const blobs = await this.activeBlobs();
    // En dix-millièmes de pour cent près. Une rareté sans blob actif ne peut pas sortir.
    const parts = RARITIES.map((rarity) => ({
      pool: blobs.filter((b) => b.rarity === rarity),
      weight: Math.round(settings.chances[rarity] * 10_000),
    })).filter((p) => p.pool.length > 0 && p.weight > 0);
    let n = pick(
      'rareté',
      parts.reduce((t, p) => t + p.weight, 0),
    );
    for (const p of parts) {
      if (n < p.weight) return p.pool[pick('blob', p.pool.length)];
      n -= p.weight;
    }
    throw new Error('Tirage impossible');
  }
}
