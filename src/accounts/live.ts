import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { Limiter } from '../common/limiter.js';
import { env } from '../config/env.js';
import { Tokens } from './tokens.js';

type Client = { socket: WebSocket; playerId: string; sessionId: string; alive: boolean };
const bonjour = z.strictObject({ type: z.literal('hello'), token: z.string().max(2000) });
const MAX_PAR_JOUEUR = 3;
const MAX_ATTENTE = 200;
const PAR_MINUTE = 60;

/**
 * Messages en direct vers les téléphones ouverts. La connexion n'écoute qu'un seul message
 * du joueur : son jeton. Tout le reste passe par les routes HTTP.
 */
@Injectable()
export class Live implements OnModuleDestroy {
  private readonly clients = new Set<Client>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  private battement?: NodeJS.Timeout;
  private enAttente = 0;

  constructor(
    private readonly tokens: Tokens,
    private readonly limiter: Limiter,
  ) {}

  /** L'adresse du joueur, derrière le même nombre de serveurs que pour les routes HTTP. */
  private address(req: IncomingMessage) {
    const chain = String(req.headers['x-forwarded-for'] ?? '').split(',');
    return (env.TRUST_PROXY && chain.at(-env.TRUST_PROXY)?.trim()) || req.socket.remoteAddress;
  }

  /** Une seule adresse ne peut pas prendre toutes les places d'attente. */
  private tooMany(req: IncomingMessage) {
    try {
      this.limiter.hit(`live:${this.address(req)}`, PAR_MINUTE, 60_000);
      return false;
    } catch {
      return true;
    }
  }

  attach(server: Server) {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const origin = req.headers.origin;
      const refuse = req.url !== '/live' || this.enAttente >= MAX_ATTENTE || (origin && !env.CORS_ORIGINS.includes(origin)) || this.tooMany(req);
      if (refuse) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws));
    });
  }

  private accept(socket: WebSocket) {
    this.enAttente++;
    let attente = true;
    const fini = () => {
      if (attente) this.enAttente--;
      attente = false;
    };
    const delai = setTimeout(() => socket.close(4401), 5000);
    socket.on('error', () => socket.terminate());
    socket.once('close', () => {
      clearTimeout(delai);
      fini();
    });
    socket.once('message', (raw: Buffer) => {
      clearTimeout(delai);
      void this.hello(socket, raw).finally(fini);
    });
  }

  private async hello(socket: WebSocket, raw: Buffer) {
    let token: string;
    try {
      token = bonjour.parse(JSON.parse(raw.toString())).token;
    } catch {
      socket.close(4400);
      return;
    }
    const me = await this.tokens.readAccess(token);
    if (!me) {
      socket.close(4401);
      return;
    }
    if (socket.readyState !== WebSocket.OPEN) return;
    const client: Client = { socket, playerId: me.id, sessionId: me.sessionId, alive: true };
    const miens = [...this.clients].filter((c) => c.playerId === me.id);
    if (miens.length >= MAX_PAR_JOUEUR) miens[0].socket.close(4409);
    this.clients.add(client);
    socket.on('pong', () => (client.alive = true));
    // Après le bonjour, le joueur n'a plus rien à dire ici.
    socket.on('message', () => socket.close(4400));
    socket.once('close', () => {
      this.clients.delete(client);
      if (!this.clients.size) this.stop();
    });
    this.battement ??= setInterval(() => this.beat(), 30_000);
    socket.send('{"type":"ready"}');
  }

  /** Retire les connexions mortes. Ne touche pas à la base, et s'arrête quand il n'y a personne. */
  private beat() {
    for (const c of this.clients) {
      if (!c.alive) {
        c.socket.terminate();
        continue;
      }
      c.alive = false;
      c.socket.ping();
    }
  }

  private stop() {
    clearInterval(this.battement);
    this.battement = undefined;
  }

  send(playerId: string, message: object) {
    const texte = JSON.stringify(message);
    for (const c of this.clients) if (c.playerId === playerId) c.socket.send(texte);
  }

  broadcast(message: (playerId: string) => object) {
    for (const c of this.clients) c.socket.send(JSON.stringify(message(c.playerId)));
  }

  dropSessions(ids: string[]) {
    for (const c of this.clients) if (ids.includes(c.sessionId)) c.socket.close(4401);
  }

  onModuleDestroy() {
    this.stop();
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }
}
