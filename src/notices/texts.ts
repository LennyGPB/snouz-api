import type { NoticeType } from '../generated/prisma/client.js';

type Texte = { title: string; body: string };

/** Textes des notifications de téléphone. Ceux de l'app sont dans l'app. */
export const PUSH: Record<'fr' | 'en', Record<NoticeType | 'AUCTION_OPEN', Texte>> = {
  fr: {
    TRADE_RECEIVED: { title: 'On te propose un échange', body: 'Viens voir ce qu’on t’offre.' },
    TRADE_ACCEPTED: { title: 'Échange accepté !', body: 'Ton nouveau blob est dans ton bocal.' },
    SALE: { title: 'Ton blob est vendu', body: 'Tes gouttes t’attendent au Marché.' },
    AUCTION_WON: { title: 'Tu as gagné l’enchère !', body: 'Ton blob t’attend.' },
    AUCTION_LOST: { title: 'L’enchère est finie', body: 'Tes gouttes sont revenues chez toi.' },
    VISIT: { title: 'On a visité ton bocal', body: 'Tes blobs ont fait les beaux.' },
    AUCTION_OPEN: { title: 'C’est l’heure !', body: 'Une enchère vient d’ouvrir.' },
  },
  en: {
    TRADE_RECEIVED: { title: 'Someone wants to trade', body: 'Come see what’s on offer.' },
    TRADE_ACCEPTED: { title: 'Trade accepted!', body: 'Your new blob is in your jar.' },
    SALE: { title: 'Your blob got sold', body: 'Your drops are waiting at the Market.' },
    AUCTION_WON: { title: 'You won the auction!', body: 'Your blob is waiting.' },
    AUCTION_LOST: { title: 'The auction is over', body: 'Your drops came back home.' },
    VISIT: { title: 'Someone visited your jar', body: 'Your blobs showed off.' },
    AUCTION_OPEN: { title: 'It’s time!', body: 'An auction just opened.' },
  },
};
