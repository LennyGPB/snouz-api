import { z } from 'zod';

const gouttes = z.number().int().min(0).max(1_000_000);
const pourcent = z.number().min(0).max(100).multipleOf(0.01);

export const settingsSchema = z.strictObject({
  chances: z.strictObject({ COMMON: pourcent, RARE: pourcent, EPIC: pourcent, LEGENDARY: pourcent }).refine((c) => Math.abs(c.COMMON + c.RARE + c.EPIC + c.LEGENDARY - 100) < 0.001, 'Le total doit faire 100'),
  gains: z.strictObject({ signup: gouttes, daily: gouttes, COMMON: gouttes, RARE: gouttes, EPIC: gouttes, LEGENDARY: gouttes }),
  limits: z
    .strictObject({
      resetHour: z.number().int().min(0).max(23),
      minAge: z.number().int().min(13).max(18),
      marketDays: z.number().int().min(0).max(60),
      priceMin: z.number().int().min(1).max(1_000_000),
      priceMax: z.number().int().min(1).max(10_000_000),
      tradesPerDay: z.number().int().min(1).max(200),
      tradeDays: z.number().int().min(1).max(60),
      friendsMax: z.number().int().min(1).max(100),
      reportsPerDay: z.number().int().min(1).max(100),
    })
    .refine((l) => l.priceMin <= l.priceMax, 'Prix minimum au-dessus du maximum'),
  auction: z.strictObject({
    hour: z.number().int().min(0).max(23),
    minutes: z.number().int().min(1).max(180),
    startPrice: z.number().int().min(1).max(1_000_000),
    stepPercent: z.number().int().min(1).max(100),
    extendSeconds: z.number().int().min(5).max(120),
  }),
  features: z.strictObject({
    market: z.boolean(),
    trades: z.boolean(),
    auctions: z.boolean(),
    purchases: z.boolean(),
    google: z.boolean(),
    apple: z.boolean(),
    push: z.boolean(),
    emailCode: z.boolean(),
  }),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingKey = keyof Settings;

export const DEFAULTS: Settings = {
  chances: { COMMON: 75, RARE: 20, EPIC: 4.5, LEGENDARY: 0.5 },
  gains: { signup: 200, daily: 20, COMMON: 30, RARE: 100, EPIC: 450, LEGENDARY: 2500 },
  limits: { resetHour: 0, minAge: 13, marketDays: 3, priceMin: 10, priceMax: 50_000, tradesPerDay: 10, tradeDays: 7, friendsMax: 100, reportsPerDay: 10 },
  auction: { hour: 20, minutes: 10, startPrice: 500, stepPercent: 5, extendSeconds: 15 },
  features: { market: true, trades: true, auctions: true, purchases: false, google: false, apple: false, push: false, emailCode: false },
};
