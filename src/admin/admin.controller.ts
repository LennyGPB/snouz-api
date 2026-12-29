import { Body, Controller, Get, Header, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Accounts } from '../accounts/accounts.service.js';
import { PASSWORD_MAX } from '../accounts/passwords.js';
import { Sessions } from '../accounts/sessions.service.js';
import { hash, same, secret } from '../accounts/tokens.js';
import { Catalog } from '../catalog/catalog.service.js';
import { settingsSchema, type SettingKey } from '../catalog/settings.js';
import { addDays, fromParis, toParis } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { Limit, Public } from '../common/gate.guard.js';
import { blobId, uuid } from '../common/schemas.js';
import { isProd } from '../config/env.js';
import { Admin } from './admin.service.js';
import { CSS } from './html.js';
import * as views from './views.js';

const COOKIE = isProd ? '__Host-admin' : 'admin';
const PRE = isProd ? '__Host-admin-pre' : 'admin-pre';
const MIN = 60_000;
const options = { httpOnly: true, secure: isProd, sameSite: 'strict', path: '/' } as const;

const nombre = z.coerce.number();
const auctionBody = z.strictObject({
  csrf: z.string(),
  blobId,
  startsAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/),
  minutes: nombre.int().min(1).max(180),
  startPrice: nombre.int().min(1).max(1_000_000),
  stepPercent: nombre.int().min(1).max(100),
});
const csrfBody = z.strictObject({ csrf: z.string().max(100) });
const emailBody = z.strictObject({
  csrf: z.string().max(100),
  email: z
    .email()
    .max(200)
    .transform((e) => e.toLowerCase()),
});
const loginBody = emailBody.extend({ password: z.string().max(PASSWORD_MAX).optional() });
const codeBody = emailBody.extend({ code: z.string().regex(/^\d{6}$/) });
const settingsBody = z.record(z.string().max(30), z.string().max(100));
/** Prix écrit en euros, gardé en centimes. Un champ vide veut dire « pas encore ». */
const packBody = z.strictObject({
  csrf: z.string().max(100),
  price: z
    .string()
    .trim()
    .regex(/^(\d{1,3}([.,]\d{1,2})?)?$/)
    .transform((v) => (v === '' ? null : Math.round(Number(v.replace(',', '.')) * 100)))
    .refine((v) => v === null || v > 0),
  productId: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9._]{0,99}$|^$/)
    .transform((v) => v || null),
});
const packSize = z.coerce.number().int().min(1).max(100);
const settingKey = z.enum(Object.keys(settingsSchema.shape) as [SettingKey, ...SettingKey[]]);

function cookie(req: Request, name: string) {
  const found = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return found && decodeURIComponent(found.slice(name.length + 1));
}
const csrfOf = (sessionId: string) => hash(`csrf:${sessionId}`);

/** Pages d'admin en HTML simple, sans JavaScript. Le jeton de l'app n'y donne aucun droit. */
@Public()
@Limit('admin', 60)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: Admin,
    private readonly accounts: Accounts,
    private readonly sessions: Sessions,
    private readonly catalog: Catalog,
  ) {}

  private async who(req: Request, csrf?: string) {
    const session = await this.sessions.readAdmin(cookie(req, COOKIE));
    if (!session) throw new AppError('UNAUTHENTICATED');
    if (req.method !== 'GET' && !same(csrf ?? '', csrfOf(session.sessionId))) throw new AppError('FORBIDDEN');
    return { ...session, csrf: csrfOf(session.sessionId) };
  }

  /** Une page si l'admin est connecté, sinon la page de connexion. */
  private async show(req: Request, res: Response, render: (ctx: { csrf: string; notice?: string }) => Promise<string>) {
    res.setHeader('cache-control', 'no-store');
    const session = await this.sessions.readAdmin(cookie(req, COOKIE));
    if (!session) return res.redirect(303, '/admin');
    return res
      .type('html')
      .send(await render({ csrf: csrfOf(session.sessionId), notice: req.query.erreur ? 'Refusé : vérifie les valeurs. L’enchère a peut-être déjà changé, ou une autre tombe à la même heure.' : undefined }));
  }

  private async act(res: Response, back: string, work: () => Promise<void>) {
    try {
      await work();
      res.redirect(303, back);
    } catch (e) {
      if (!(e instanceof AppError) || e.code === 'UNAUTHENTICATED' || e.code === 'FORBIDDEN') throw e;
      res.redirect(303, `${back}?erreur=1`);
    }
  }

  @Get('style.css')
  @Header('content-type', 'text/css')
  @Header('cache-control', 'public, max-age=3600')
  style() {
    return CSS;
  }

  @Get()
  async home(@Req() req: Request, @Res() res: Response) {
    if (await this.sessions.readAdmin(cookie(req, COOKIE))) return res.redirect(303, '/admin/encheres');
    return this.login(res);
  }

  private async login(res: Response, email?: string, error?: string) {
    const pre = secret();
    res.cookie(PRE, pre, { ...options, maxAge: 15 * MIN });
    res.setHeader('cache-control', 'no-store');
    return res.type('html').send(views.loginView(csrfOf(pre), await this.catalog.emailCodeOn(), email, error));
  }

  private checkPre(req: Request, csrf: string) {
    if (!same(csrf, csrfOf(cookie(req, PRE) ?? secret()))) throw new AppError('FORBIDDEN');
  }

  @Post('login')
  @Limit('admin-entree', 10, 15 * MIN)
  @HttpCode(200)
  async start(@Req() req: Request, @Res() res: Response, @Body({ schema: loginBody }) b: z.infer<typeof loginBody>) {
    this.checkPre(req, b.csrf);
    if (!(await this.catalog.emailCodeOn())) return this.enter(res, b.email, 'E-mail ou mot de passe faux.', () => this.accounts.checkLogin(b.email, b.password ?? ''));
    // Même page que l'adresse soit admin ou non.
    if (await this.admin.findAdmin(b.email))
      await this.accounts.sendCode(b.email, 'fr').catch((e: unknown) => {
        // Trop de codes : on ne le dit pas, ça trahirait que l'adresse est admin.
        if (!(e instanceof AppError)) throw e;
      });
    return this.login(res, b.email);
  }

  @Post('login/code')
  @Limit('admin-essai', 10, 15 * MIN)
  @HttpCode(200)
  async finish(@Req() req: Request, @Res() res: Response, @Body({ schema: codeBody }) b: z.infer<typeof codeBody>) {
    this.checkPre(req, b.csrf);
    return this.enter(res, b.email, 'Code faux ou trop vieux.', () => this.accounts.checkCode(b.email, b.code));
  }

  /** Ouvre la session admin. Un joueur normal a la même réponse qu'une erreur. */
  private async enter(res: Response, email: string, refusal: string, prove: () => Promise<void>) {
    try {
      await prove();
      const admin = await this.admin.findAdmin(email);
      if (!admin) throw new AppError('BAD_CODE');
      const { refreshToken } = await this.sessions.open(admin.id, 'ADMIN');
      res.cookie(COOKIE, refreshToken, { ...options, maxAge: 12 * 60 * MIN });
      res.clearCookie(PRE, options);
      return res.redirect(303, '/admin/encheres');
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return this.login(res, email, refusal);
    }
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res() res: Response, @Body({ schema: csrfBody }) b: z.infer<typeof csrfBody>) {
    const { sessionId } = await this.who(req, b.csrf);
    await this.sessions.close(sessionId);
    res.clearCookie(COOKIE, options);
    res.redirect(303, '/admin');
  }

  @Get('encheres')
  auctions(@Req() req: Request, @Res() res: Response) {
    return this.show(req, res, async (ctx) => {
      const { auction: d } = await this.catalog.settings();
      const demain = addDays(toParis(new Date()).slice(0, 10), 1);
      const start = { startsAt: `${demain}T${String(d.hour).padStart(2, '0')}:00`, minutes: d.minutes, startPrice: d.startPrice, stepPercent: d.stepPercent };
      return views.auctionsView(ctx, await this.admin.auctionsPage(), await this.catalog.activeBlobs(), start);
    });
  }

  @Get('encheres/:id')
  auction(@Req() req: Request, @Res() res: Response, @Param('id', { schema: uuid }) id: string) {
    return this.show(req, res, async (ctx) => {
      const a = await this.admin.auction(id);
      if (!a) throw new AppError('NOT_FOUND');
      const minutes = Math.round((a.endsAt.getTime() - a.startsAt.getTime()) / MIN);
      return views.auctionEditView(ctx, id, await this.catalog.activeBlobs(), { ...a, startsAt: toParis(a.startsAt), minutes });
    });
  }

  private input({ csrf: _, startsAt, ...rest }: z.infer<typeof auctionBody>) {
    return { ...rest, startsAt: fromParis(startsAt) };
  }

  @Post('encheres')
  async create(@Req() req: Request, @Res() res: Response, @Body({ schema: auctionBody }) b: z.infer<typeof auctionBody>) {
    const { adminId } = await this.who(req, b.csrf);
    await this.act(res, '/admin/encheres', () => this.admin.createAuction(adminId, this.input(b)));
  }

  @Post('encheres/:id')
  async edit(@Req() req: Request, @Res() res: Response, @Param('id', { schema: uuid }) id: string, @Body({ schema: auctionBody }) b: z.infer<typeof auctionBody>) {
    const { adminId } = await this.who(req, b.csrf);
    await this.act(res, '/admin/encheres', () => this.admin.editAuction(adminId, id, this.input(b)));
  }

  @Post('encheres/:id/:action')
  async toggle(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', { schema: uuid }) id: string,
    @Param('action', { schema: z.enum(['activer', 'couper', 'annuler']) }) action: string,
    @Body({ schema: csrfBody }) b: z.infer<typeof csrfBody>,
  ) {
    const { adminId } = await this.who(req, b.csrf);
    await this.act(res, '/admin/encheres', () => (action === 'activer' ? this.admin.enableAuction(adminId, id) : this.admin.stopAuction(adminId, id, action === 'annuler')));
  }

  @Get('signalements')
  reports(@Req() req: Request, @Res() res: Response) {
    return this.show(req, res, async (ctx) => views.reportsView(ctx, await this.admin.reports(), await this.admin.bannedPlayers()));
  }

  @Post('signalements/:id/classer')
  async closeReport(@Req() req: Request, @Res() res: Response, @Param('id', { schema: uuid }) id: string, @Body({ schema: csrfBody }) b: z.infer<typeof csrfBody>) {
    const { adminId } = await this.who(req, b.csrf);
    await this.act(res, '/admin/signalements', () => this.admin.closeReport(adminId, id));
  }

  @Post('joueurs/:id/:action')
  async player(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', { schema: uuid }) id: string,
    @Param('action', { schema: z.enum(['bannir', 'debannir', 'renommer']) }) action: string,
    @Body({ schema: csrfBody }) b: z.infer<typeof csrfBody>,
  ) {
    const { adminId } = await this.who(req, b.csrf);
    const work = { bannir: () => this.admin.ban(adminId, id), debannir: () => this.admin.unban(adminId, id), renommer: () => this.admin.forceRename(adminId, id) };
    await this.act(res, '/admin/signalements', work[action as keyof typeof work]);
  }

  @Get('reglages')
  settings(@Req() req: Request, @Res() res: Response) {
    return this.show(req, res, async (ctx) => views.settingsView(ctx, await this.catalog.settings(), await this.catalog.packs()));
  }

  @Post('reglages/:key')
  async save(@Req() req: Request, @Res() res: Response, @Param('key', { schema: settingKey }) key: SettingKey, @Body({ schema: settingsBody }) b: z.infer<typeof settingsBody>) {
    const { csrf, ...values } = b;
    const { adminId } = await this.who(req, csrf);
    // Une case décochée n'est pas envoyée par le navigateur : absente veut dire coupée.
    const raw =
      key === 'features'
        ? Object.fromEntries(Object.keys(settingsSchema.shape.features.shape).map((k) => [k, values[k] === '1']))
        : Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim() === '' ? NaN : Number(v)]));
    await this.act(res, '/admin/reglages', () => this.admin.saveSettings(adminId, key, raw));
  }

  @Post('packs/:size')
  async pack(@Req() req: Request, @Res() res: Response, @Param('size', { schema: packSize }) size: number, @Body({ schema: settingsBody }) b: z.infer<typeof settingsBody>) {
    const { adminId } = await this.who(req, b.csrf);
    await this.act(res, '/admin/reglages', async () => {
      const lu = packBody.safeParse(b);
      if (!lu.success) throw new AppError('BAD_REQUEST');
      await this.admin.savePack(adminId, size, { price: lu.data.price, productId: lu.data.productId });
    });
  }

  @Get('journal')
  journal(@Req() req: Request, @Res() res: Response) {
    return this.show(req, res, async (ctx) => views.logView(ctx, await this.admin.logs()));
  }
}
