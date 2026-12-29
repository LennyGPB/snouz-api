import { Injectable, Logger } from '@nestjs/common';
import type { Lang } from '../common/schemas.js';
import { env, isProd } from '../config/env.js';

const TEXTES = {
  fr: {
    sujet: (code: string) => `${code}, ton code Snouz`,
    titre: 'Ton code',
    corps: 'Tape-le dans l’app. Il marche pendant 10 minutes, une seule fois.',
    pied: 'Ce n’était pas toi ? Oublie ce message, il ne se passera rien.',
  },
  en: {
    sujet: (code: string) => `${code}, your Snouz code`,
    titre: 'Your code',
    corps: 'Type it in the app. It works for 10 minutes, one time only.',
    pied: 'Wasn’t you? Ignore this message, nothing will happen.',
  },
};

@Injectable()
export class Mail {
  private readonly logger = new Logger('E-mail');
  /** Derniers codes envoyés, lus par les tests seulement. */
  static readonly codes = new Map<string, string>();

  sendCode(email: string, code: string, lang: Lang) {
    if (env.NODE_ENV === 'test') Mail.codes.set(email, code);
    if (!env.RESEND_API_KEY) {
      if (env.NODE_ENV === 'development') this.logger.log(`Code de connexion : ${code} (développement seulement)`);
      return;
    }
    const t = TEXTES[lang];
    const html = `<div style="font-family:sans-serif;max-width:420px;margin:auto;padding:32px;text-align:center;color:#000">
<h1 style="font-size:26px">${t.titre}</h1><p style="font-size:44px;font-weight:700;letter-spacing:8px;margin:20px 0">${code}</p>
<p style="font-size:16px">${t.corps}</p><p style="font-size:13px;color:#636363">${t.pied}</p></div>`;
    // Sans attendre : la réponse de l'API met le même temps, que l'adresse existe ou non.
    void fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [email], subject: t.sujet(code), html, text: `${t.titre} : ${code}\n\n${t.corps}\n${t.pied}` }),
      signal: AbortSignal.timeout(10_000),
    })
      .then((r) => {
        if (!r.ok) this.logger.error(`Envoi refusé (${r.status})`);
      })
      .catch(() => this.logger.error(`Envoi impossible${isProd ? '' : ', réseau ?'}`));
  }
}
