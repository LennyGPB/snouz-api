import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { reportBug } from './bugs.js';
import { AppError, type ErrorCode } from './errors.js';

const PAR_STATUT: Record<number, ErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  413: 'BAD_REQUEST',
  429: 'TOO_MANY',
};

/** Tout ce qui sort est un code. Aucun détail technique ne part vers l'app. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Erreur');

  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    if (error instanceof AppError) {
      res.status(error.getStatus()).json(error.getResponse());
      return;
    }
    const status = error instanceof HttpException ? error.getStatus() : ((error as { status?: number })?.status ?? 500);
    if (status >= 400 && status < 500) {
      res.status(status).json({ code: PAR_STATUT[status] ?? 'BAD_REQUEST' });
      return;
    }
    // Le nom et la trace seulement : un message d'erreur SQL peut contenir des données.
    const e = error as Error & { code?: string };
    this.logger.error(
      `${e?.name ?? 'Inconnue'} ${e?.code ?? ''}`.trim(),
      e?.stack
        ?.split('\n')
        .filter((l) => /^\s+at /.test(l))
        .slice(0, 6)
        .join('\n'),
    );
    reportBug(e);
    res.status(500).json({ code: 'SERVER' });
  }
}
