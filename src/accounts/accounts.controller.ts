import { Body, Controller, Delete, HttpCode, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPlayer, Limit, Public, type Me } from '../common/gate.guard.js';
import { lang } from '../common/schemas.js';
import { Accounts } from './accounts.service.js';
import { OAuth } from './oauth.js';
import { PASSWORD_MAX, PASSWORD_MIN } from './passwords.js';
import { Sessions } from './sessions.service.js';

const email = z
  .email()
  .max(200)
  .transform((e) => e.toLowerCase());
const start = z.strictObject({ email, lang });
const verify = z.strictObject({ email, code: z.string().regex(/^\d{6}$/) });
const login = z.strictObject({ email, password: z.string().min(1).max(PASSWORD_MAX) });
const join = z.strictObject({ email, password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX), birthDate: z.iso.date(), lang });
const oauth = z.strictObject({ provider: z.enum(['google', 'apple']), idToken: z.string().max(5000), nonce: z.string().min(16).max(200) });
const signup = z.strictObject({ signupToken: z.string().max(3000), birthDate: z.iso.date(), lang });
const refresh = z.strictObject({ refreshToken: z.string().regex(/^[0-9a-f-]{36}\.[\w-]{43}$/) });
const name = z.strictObject({ name: z.string().max(60) });
const MIN = 60_000;

@Controller()
export class AccountsController {
  constructor(
    private readonly accounts: Accounts,
    private readonly sessions: Sessions,
    private readonly oauth: OAuth,
  ) {}

  @Public()
  @Limit('code', 5, 15 * MIN)
  @HttpCode(200)
  @Post('auth/email/start')
  start(@Body({ schema: start }) b: z.infer<typeof start>) {
    return this.accounts.sendCode(b.email, b.lang);
  }

  @Public()
  @Limit('essai', 10, 15 * MIN)
  @HttpCode(200)
  @Post('auth/email/verify')
  async verify(@Body({ schema: verify }) b: z.infer<typeof verify>) {
    await this.accounts.checkCode(b.email, b.code);
    return this.accounts.enter({ email: b.email });
  }

  @Public()
  @Limit('passe', 10, 15 * MIN)
  @HttpCode(200)
  @Post('auth/password/login')
  login(@Body({ schema: login }) b: z.infer<typeof login>) {
    return this.accounts.login(b.email, b.password);
  }

  @Public()
  @Limit('inscription', 10, 60 * MIN)
  @Post('auth/password/signup')
  join(@Body({ schema: join }) b: z.infer<typeof join>) {
    return this.accounts.signupWithPassword(b.email, b.password, b.birthDate, b.lang);
  }

  @Public()
  @Limit('oauth', 10, 15 * MIN)
  @HttpCode(200)
  @Post('auth/oauth')
  async provider(@Body({ schema: oauth }) b: z.infer<typeof oauth>) {
    return this.accounts.enter(await this.oauth.identity(b.provider, b.idToken, b.nonce));
  }

  @Public()
  @Limit('inscription', 10, 60 * MIN)
  @Post('auth/signup')
  signup(@Body({ schema: signup }) b: z.infer<typeof signup>) {
    return this.accounts.signup(b.signupToken, b.birthDate, b.lang);
  }

  @Public()
  @Limit('jeton', 30)
  @HttpCode(200)
  @Post('auth/refresh')
  refresh(@Body({ schema: refresh }) b: z.infer<typeof refresh>) {
    return this.sessions.refresh(b.refreshToken);
  }

  @HttpCode(204)
  @Post('auth/logout')
  logout(@CurrentPlayer() me: Me) {
    return this.sessions.close(me.sessionId);
  }

  @Limit('nom', 10, 60 * MIN)
  @Patch('me/name')
  rename(@CurrentPlayer() me: Me, @Body({ schema: name }) b: z.infer<typeof name>) {
    return this.accounts.rename(me.id, b.name);
  }

  @Limit('suppression', 5)
  @HttpCode(204)
  @Delete('me')
  async remove(@CurrentPlayer() me: Me) {
    await this.accounts.remove(me.id);
  }
}
