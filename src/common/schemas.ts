import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from './errors.js';

export const uuid = z.uuid();
export const lang = z.enum(['fr', 'en']);
export type Lang = z.infer<typeof lang>;
export const blobId = z.string().regex(/^[a-z0-9-]{1,40}$/);

/** Clé d'unicité envoyée par l'app : le même appui ne compte qu'une fois. */
export const ActionKey = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const lu = uuid.safeParse(ctx.switchToHttp().getRequest<Request>().headers['idempotency-key']);
  if (!lu.success) throw new AppError('BAD_REQUEST');
  return lu.data;
});

/** Position dans une liste : date et identifiant du dernier élément lu. */
export const cursor = z
  .string()
  .max(80)
  .regex(/^\d{4}-\d\d-\d\dT[\d:.]+Z_[0-9a-f-]{36}$/)
  .optional();
export function readCursor(c: string | undefined) {
  if (!c) return null;
  const [at, id] = c.split('_');
  return { at: new Date(at), id };
}
export const writeCursor = (row: { createdAt: Date; id: string }) => `${row.createdAt.toISOString()}_${row.id}`;

/** Coupe une liste lue avec un élément de trop, et donne la suite. */
export function page<T extends { createdAt: Date; id: string }>(rows: T[], size: number) {
  const items = rows.slice(0, size);
  return { items, next: rows.length > size ? writeCursor(items[size - 1]) : null };
}
