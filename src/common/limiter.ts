import { Injectable } from '@nestjs/common';
import { AppError } from './errors.js';

type Fenetre = { count: number; until: number };

/** Limites de débit en mémoire : une seule instance d'API, aucune requête à la base. */
@Injectable()
export class Limiter {
  private readonly fenetres = new Map<string, Fenetre>();

  hit(key: string, max: number, windowMs: number) {
    const now = Date.now();
    if (this.fenetres.size > 20_000) this.sweep(now);
    const f = this.fenetres.get(key);
    if (!f || f.until <= now) {
      this.fenetres.set(key, { count: 1, until: now + windowMs });
      return;
    }
    f.count++;
    if (f.count > max) throw new AppError('TOO_MANY', { retryIn: Math.ceil((f.until - now) / 1000) });
  }

  private sweep(now: number) {
    for (const [k, f] of this.fenetres) if (f.until <= now) this.fenetres.delete(k);
    // Sous une attaque répartie, on oublie les plus anciennes plutôt que de remplir la mémoire.
    for (const k of this.fenetres.keys()) {
      if (this.fenetres.size <= 15_000) break;
      this.fenetres.delete(k);
    }
  }
}
