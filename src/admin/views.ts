import type { Blob, Pack } from '../generated/prisma/client.js';
import type { Settings } from '../catalog/settings.js';
import { toParis } from '../common/clock.js';
import type { Admin } from './admin.service.js';
import { html, type Safe } from './html.js';

type Rows<K extends keyof Admin> = Admin[K] extends (...a: never[]) => Promise<infer R> ? R : never;
type Ctx = { csrf: string; notice?: string };

const LIENS = [
  ['encheres', 'Enchères'],
  ['signalements', 'Signalements'],
  ['reglages', 'Réglages'],
  ['journal', 'Journal'],
];
const date = (d: Date) => toParis(d).replace('T', ' ');

export function layout(title: string, body: Safe, on?: string, ctx?: Ctx) {
  return `<!doctype html>${
    html`<html lang="fr">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width" />
        <title>${title}</title>
        <link rel="stylesheet" href="/admin/style.css" />
      </head>
      <body>
        <main>
          ${ctx && html`<nav>${LIENS.map(([k, t]) => html`<a href="/admin/${k}" class="${k === on ? 'on' : ''}">${t}</a>`)}${post(ctx, '/admin/logout', 'Sortir')}</nav>`}
          <h1>${title}</h1>
          ${ctx?.notice && html`<section class="avis">${ctx.notice}</section>`}${body}
        </main>
      </body>
    </html>`.text
  }`;
}

const cache = (ctx: Ctx) => html`<input type="hidden" name="csrf" value="${ctx.csrf}" />`;
const post = (ctx: Ctx, action: string, label: string, kind = '') => html`<form class="ligne" method="post" action="${action}">${cache(ctx)}<button class="${kind}">${label}</button></form>`;

export const loginView = (csrf: string, byCode: boolean, email?: string, error?: string) =>
  layout(
    'Admin',
    html`${error && html`<section class="avis">${error}</section>`}
      <section>
        ${
          byCode && email
            ? html`<form method="post" action="/admin/login/code">
                <input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="email" value="${email}" /><label
                  >Code reçu par e-mail<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required autofocus /></label
                ><button class="main">Entrer</button>
              </form>`
            : html`<form method="post" action="/admin/login">
                <input type="hidden" name="csrf" value="${csrf}" /><label>E-mail<input type="email" name="email" required autofocus /></label
                >${!byCode && html`<label>Mot de passe<input type="password" name="password" autocomplete="current-password" required /></label>`}<button class="main">${byCode ? 'Recevoir un code' : 'Entrer'}</button>
              </form>`
        }
      </section>`,
  );

type AuctionValues = { blobId?: string; startsAt: string; minutes: number; startPrice: number; stepPercent: number };
const auctionForm = (ctx: Ctx, action: string, blobs: Blob[], v: AuctionValues, label: string) =>
  html`<form method="post" action="${action}">
    ${cache(ctx)}
    <label
      >Blob<select name="blobId">
        ${blobs.map((b) => html`<option value="${b.id}" ${b.id === v.blobId && html`selected`}>${b.name}</option>`)}
      </select></label
    >
    <label>Début (heure de Paris)<input type="datetime-local" name="startsAt" value="${v.startsAt}" required /></label>
    <label>Durée (minutes)<input type="number" name="minutes" min="1" max="180" value="${v.minutes}" required /></label>
    <label>Mise de départ<input type="number" name="startPrice" min="1" value="${v.startPrice}" required /></label>
    <label>Pas minimum (%)<input type="number" name="stepPercent" min="1" max="100" value="${v.stepPercent}" required /></label>
    <button class="main">${label}</button>
  </form>`;

export function auctionsView(ctx: Ctx, rows: Rows<'auctionsPage'>, blobs: Blob[], defaults: AuctionValues) {
  const etat = (a: (typeof rows)[number]) => (a.status === 'SETTLED' ? 'Finie' : a.status === 'CANCELLED' ? 'Annulée' : !a.enabled ? 'Coupée' : a.startsAt > new Date() ? 'Prévue' : 'En cours');
  return layout(
    'Enchères',
    html`<section>
        <h2>Nouvelle enchère</h2>
        ${auctionForm(ctx, '/admin/encheres', blobs, defaults, 'Créer')}
        <p class="petit">Elle est créée coupée. Active-la quand tu es prêt.</p>
      </section>
      <section>
        <table>
          <tr>
            <th>Blob</th>
            <th>Début</th>
            <th>État</th>
            <th>En tête</th>
            <th></th>
          </tr>
          ${rows.map(
            (a) =>
              html`<tr>
                <td>${a.blob.name}</td>
                <td>${date(a.startsAt)}</td>
                <td>${etat(a)}</td>
                <td>${a.leadAmount !== null && html`${a.leadAmount} gouttes, ${a.leader?.name ?? 'joueur parti'}`}</td>
                <td>
                  ${
                    a.status === 'PLANNED' &&
                    html`${a.enabled ? post(ctx, `/admin/encheres/${a.id}/couper`, 'Désactiver') : post(ctx, `/admin/encheres/${a.id}/activer`, 'Activer', 'main')}<a href="/admin/encheres/${a.id}">Modifier</a>
                      ${post(ctx, `/admin/encheres/${a.id}/annuler`, 'Annuler', 'danger')}`
                  }
                </td>
              </tr>`,
          )}
        </table>
      </section>`,
    'encheres',
    ctx,
  );
}

export const auctionEditView = (ctx: Ctx, id: string, blobs: Blob[], v: AuctionValues) =>
  layout('Modifier l’enchère', html`<section>${auctionForm(ctx, `/admin/encheres/${id}`, blobs, v, 'Enregistrer')}</section>`, 'encheres', ctx);

const MOTIFS = { NAME: 'Nom choquant', CHEATING: 'Triche ou arnaque', TRADE_SPAM: 'Trop de propositions d’échange', OTHER: 'Autre chose' };
export const reportsView = (ctx: Ctx, rows: Rows<'reports'>, banned: Rows<'bannedPlayers'>) =>
  layout(
    'Signalements',
    html`<section>
        ${!rows.length && 'Rien à voir. Tout est calme.'}
        <table>
          ${rows.map(
            (r) =>
              html`<tr>
                <td><b>${r.target.name ?? 'Sans nom'}</b><br /><span class="petit">${r.target._count.reportsGot} signalement(s) en tout</span></td>
                <td>${MOTIFS[r.reason]}<br /><span class="petit">${date(r.createdAt)}</span></td>
                <td>
                  ${post(ctx, `/admin/signalements/${r.id}/classer`, 'Classer')}${post(ctx, `/admin/joueurs/${r.target.id}/renommer`, 'Forcer un autre nom')}${post(ctx, `/admin/joueurs/${r.target.id}/bannir`, 'Bannir', 'danger')}
                </td>
              </tr>`,
          )}
        </table>
      </section>
      <section>
        <h2>Joueurs bannis</h2>
        <table>
          ${banned.map(
            (p) =>
              html`<tr>
                <td>${p.name ?? 'Sans nom'}</td>
                <td>${p.bannedAt && date(p.bannedAt)}</td>
                <td>${post(ctx, `/admin/joueurs/${p.id}/debannir`, 'Débannir')}</td>
              </tr>`,
          )}
        </table>
      </section>`,
    'signalements',
    ctx,
  );

const TITRES: Record<keyof Settings, string> = { chances: 'Chances (total 100 %)', gains: 'Gouttes gagnées', limits: 'Limites', auction: 'Enchère par défaut', features: 'Fonctions' };
export const LABELS: Record<string, string> = {
  COMMON: 'Commun',
  RARE: 'Rare',
  EPIC: 'Épique',
  LEGENDARY: 'Légendaire',
  signup: 'Inscription',
  daily: '1re bulle du jour',
  resetHour: 'Heure de retour des bulles',
  minAge: 'Âge minimum',
  marketDays: 'Jours avant le Marché',
  priceMin: 'Prix minimum',
  priceMax: 'Prix maximum',
  tradesPerDay: 'Échanges proposés par jour',
  tradeDays: 'Un échange expire après (jours)',
  friendsMax: 'Amis maximum',
  reportsPerDay: 'Signalements par jour',
  hour: 'Heure',
  minutes: 'Durée (minutes)',
  startPrice: 'Mise de départ',
  stepPercent: 'Pas minimum (%)',
  extendSeconds: 'Temps remis après une offre tardive (s)',
  market: 'Marché',
  trades: 'Échanges',
  auctions: 'Enchères',
  purchases: 'Achats',
  google: 'Connexion Google',
  apple: 'Connexion Apple',
  push: 'Notifications téléphone',
  emailCode: 'Code par e-mail à la place du mot de passe',
};
export const settingsView = (ctx: Ctx, s: Settings, packs: Pack[]) =>
  layout(
    'Réglages',
    html`<section>
        <h2>Packs de bulles</h2>
        ${packs.map(
          (p) =>
            html`<form method="post" action="/admin/packs/${p.size}">
              ${cache(ctx)}<label>Pack de ${p.size}, prix (€)<input name="price" inputmode="decimal" value="${p.price !== null && (p.price / 100).toFixed(2)}" /></label
              ><label>Produit dans les magasins<input name="productId" value="${p.productId}" /></label><button class="main">Enregistrer</button>
            </form>`,
        )}
        <p class="petit">Mets le même prix et le même produit chez Apple et chez Google : ce sont eux qui font payer. Un champ vide : le pack affiche « Bientôt ».</p>
      </section>
      ${(Object.keys(TITRES) as (keyof Settings)[]).map(
        (key) =>
          html`<section>
            <h2>${TITRES[key]}</h2>
            <form method="post" action="/admin/reglages/${key}">
              ${cache(ctx)}${Object.entries(s[key]).map(([k, v]) =>
                typeof v === 'boolean'
                  ? html`<label><input type="checkbox" name="${k}" value="1" ${v && html`checked`} /> ${LABELS[k]}</label>`
                  : html`<label>${LABELS[k]}<input type="number" step="any" name="${k}" value="${v}" required /></label>`,
              )}<br /><button class="main">Enregistrer</button>
            </form>
            ${key === 'features' && html`<p class="petit">Achats, Google, Apple et notifications restent coupés tant que leurs clés manquent dans le fichier .env de l’API.</p>`}
          </section>`,
      )}`,
    'reglages',
    ctx,
  );

export const logView = (ctx: Ctx, rows: Rows<'logs'>) =>
  layout(
    'Journal',
    html`<section>
      <table>
        ${rows.map(
          (r) =>
            html`<tr>
              <td>${date(r.createdAt)}</td>
              <td>${r.action}</td>
              <td class="petit">${r.target}</td>
              <td class="petit">${r.details && JSON.stringify(r.details)}</td>
            </tr>`,
        )}
      </table>
    </section>`,
    'journal',
    ctx,
  );
