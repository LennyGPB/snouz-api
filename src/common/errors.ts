import { HttpException } from '@nestjs/common';

/** Codes renvoyés à l'app, qui les traduit. */
const STATUS = {
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  BAD_CODE: 401,
  BAD_LOGIN: 401,
  BANNED: 403,
  FORBIDDEN: 403,
  UNDER_AGE: 403,
  FEATURE_OFF: 403,
  MARKET_CLOSED: 403,
  BUBBLE_LOCKED: 403,
  NOT_FRIENDS: 403,
  NOT_FOUND: 404,
  CODE_UNKNOWN: 404,
  COPY_GONE: 409,
  LISTING_GONE: 409,
  TRADE_GONE: 409,
  AUCTION_GONE: 409,
  ALREADY_FRIENDS: 409,
  ALREADY_LISTED: 409,
  ALREADY_PROPOSED: 409,
  ALREADY_LEADING: 409,
  ACCOUNT_EXISTS: 409,
  NO_BUBBLE: 409,
  LAST_ONE: 409,
  BID_TOO_LOW: 409,
  NOT_ENOUGH_DROPS: 409,
  RECEIPT_USED: 409,
  OWN_LISTING: 409,
  OWN_CODE: 409,
  FRIENDS_FULL: 409,
  NAME_REFUSED: 422,
  PRICE_REFUSED: 422,
  RECEIPT_REFUSED: 422,
  TRADE_LIMIT: 429,
  TOO_MANY: 429,
  SERVER: 500,
} as const;

export type ErrorCode = keyof typeof STATUS;

export class AppError extends HttpException {
  constructor(
    readonly code: ErrorCode,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, ...(details && { details }) }, STATUS[code]);
  }
}
