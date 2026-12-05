// Minimal Discord Gateway client for the office: instant MESSAGE_CREATE and INTERACTION_CREATE events.
// Polling stays as the catch-up, so every failure here only means "slower", never "stopped".
// The socket factory and the timers are injected (tests use a fake socket and a manual clock).
// The bot token is only sent in IDENTIFY/RESUME frames and the REST call that finds the gateway URL; it is never logged.
import { z } from 'zod';
import { DiscordMessageSchema, type DiscordMessage } from '../sources/discord.js';

const API = 'https://discord.com/api/v10';

/** GUILDS | GUILD_MESSAGES | GUILD_MESSAGE_REACTIONS | DIRECT_MESSAGES | MESSAGE_CONTENT */
export const GATEWAY_INTENTS = (1 << 0) | (1 << 9) | (1 << 10) | (1 << 12) | (1 << 15);

/** The part of the WebSocket API the client needs (Node's global WebSocket fits). */
export interface GatewaySocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type SocketFactory = (url: string) => GatewaySocket;

export interface GatewayTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** 0..1 */
  random(): number;
}

const Interaction = z.object({
  id: z.string(),
  token: z.string(),
  type: z.number(),
  channel_id: z.string().optional(),
  data: z.object({ custom_id: z.string().optional() }).optional(),
  user: z.object({ id: z.string() }).optional(),
  member: z.object({ user: z.object({ id: z.string() }) }).optional(),
});
/** `token` is a credential: never log it. */
export type GatewayInteraction = z.infer<typeof Interaction>;

const Frame = z.object({ op: z.number(), d: z.unknown().optional(), s: z.number().nullish(), t: z.string().nullish() });
const Hello = z.object({ heartbeat_interval: z.number().positive() });
const Ready = z.object({ session_id: z.string(), resume_gateway_url: z.string().optional() });
const GatewayInfo = z.object({ url: z.string() });

export interface GatewayHandlers {
  onMessage(m: DiscordMessage): void;
  onInteraction(i: GatewayInteraction): void;
}

export interface GatewayOptions extends GatewayHandlers {
  token: string;
  fetcher?: typeof fetch;
  socketFactory?: SocketFactory;
  timers?: GatewayTimers;
  log?: { warn(obj: object, msg?: string): void };
  /** Backoff between reconnects: base * 2^n, capped (ms). */
  backoff?: { baseMs: number; maxMs: number };
}

/** What the office needs from a gateway (the real client or a test fake). */
export interface OfficeGateway { start(): void; stop(): Promise<void>; readonly ready: boolean }

// Close codes after which retrying is pointless (bad token, bad intents...).
const FATAL_CLOSE = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
const ZOMBIE_CLOSE = 4000;

const defaultTimers: GatewayTimers = {
  setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); h.unref?.(); return h; },
  clearTimeout: h => clearTimeout(h as NodeJS.Timeout),
  random: Math.random,
};

export class DiscordGateway implements OfficeGateway {
  private socket: GatewaySocket | undefined;
  private seq: number | null = null;
  private sessionId: string | undefined;
  private resumeUrl: string | undefined;
  private acked = true;
  private stopped = true;
  private fatal = false;
  private attempt = 0;
  private hbTimer: unknown;
  private reconnectTimer: unknown;
  private _ready = false;
  private generation = 0;
  private readonly timers: GatewayTimers;
  private readonly fetcher: typeof fetch;
  private readonly backoff: { baseMs: number; maxMs: number };

  constructor(private readonly o: GatewayOptions) {
    this.timers = o.timers ?? defaultTimers;
    this.fetcher = o.fetcher ?? fetch;
    this.backoff = o.backoff ?? { baseMs: 1000, maxMs: 60_000 };
  }

  /** True between READY/RESUMED and the next disconnect. */
  get ready(): boolean { return this._ready; }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.fatal = false;
    void this.connect();
  }

  /** Closes the socket with a normal close and cancels every timer. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.generation++;
    this.timers.clearTimeout(this.hbTimer);
    this.timers.clearTimeout(this.reconnectTimer);
    this._ready = false;
    const s = this.socket;
    this.socket = undefined;
    if (s) {
      s.onclose = s.onmessage = s.onerror = s.onopen = null;
      try { s.close(1000, 'shutdown'); } catch { /* already closed */ }
    }
  }

  private async connect(): Promise<void> {
    const gen = ++this.generation;
    let base = this.resumeUrl;
    if (!base) {
      try {
        const res = await this.fetcher(`${API}/gateway/bot`, { headers: { Authorization: `Bot ${this.o.token}`, 'User-Agent': 'tldeck-office' }, signal: AbortSignal.timeout(20_000) });
        if (res.status === 401) { this.giveUp('Discord refused the bot token (401)'); return; }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        base = GatewayInfo.parse(await res.json()).url;
      } catch (e) {
        if (gen !== this.generation || this.stopped) return;
        this.o.log?.warn({ err: e instanceof Error ? e.name : 'error' }, 'office gateway: could not find the gateway url');
        this.scheduleReconnect();
        return;
      }
    }
    if (gen !== this.generation || this.stopped) return;
    if (!/^wss:\/\//.test(base)) { this.scheduleReconnect(); return; }
    const url = `${base.replace(/\/+$/, '')}/?v=10&encoding=json`;
    let socket: GatewaySocket;
    try {
      socket = (this.o.socketFactory ?? defaultSocketFactory)(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    this.acked = true;
    socket.onmessage = ev => { if (gen === this.generation) this.onFrame(ev.data); };
    socket.onerror = () => { /* the close event follows */ };
    socket.onclose = ev => { if (gen === this.generation) this.onClose(ev.code); };
  }

  private send(op: number, d: unknown): void {
    try { this.socket?.send(JSON.stringify({ op, d })); } catch { /* the close event handles it */ }
  }

  private onFrame(raw: unknown): void {
    let frame: z.infer<typeof Frame>;
    try { frame = Frame.parse(JSON.parse(typeof raw === 'string' ? raw : String(raw))); } catch { return; }
    if (typeof frame.s === 'number') this.seq = frame.s;
    switch (frame.op) {
      case 10: { // HELLO: heartbeat with jitter, then identify or resume
        const hello = Hello.safeParse(frame.d);
        if (!hello.success) return;
        this.startHeartbeat(hello.data.heartbeat_interval);
        if (this.sessionId && this.seq !== null) this.send(6, { token: this.o.token, session_id: this.sessionId, seq: this.seq });
        else this.send(2, { token: this.o.token, intents: GATEWAY_INTENTS, properties: { os: process.platform, browser: 'tldeck', device: 'tldeck' } });
        return;
      }
      case 11: this.acked = true; return;
      case 1: this.beat(); return; // the server asks for a heartbeat now
      case 7: this.reconnect(true); return; // RECONNECT
      case 9: { // INVALID_SESSION: d tells whether the session can be resumed
        const resumable = frame.d === true;
        if (!resumable) { this.sessionId = undefined; this.resumeUrl = undefined; this.seq = null; }
        this.reconnect(true, 1000 + Math.floor(this.timers.random() * 4000));
        return;
      }
      case 0: this.dispatch(frame.t ?? '', frame.d); return;
      default: return;
    }
  }

  private dispatch(type: string, d: unknown): void {
    if (type === 'READY') {
      const r = Ready.safeParse(d);
      if (r.success) { this.sessionId = r.data.session_id; this.resumeUrl = r.data.resume_gateway_url; }
      this.markReady();
    } else if (type === 'RESUMED') {
      this.markReady();
    } else if (type === 'MESSAGE_CREATE') {
      const m = DiscordMessageSchema.safeParse(d);
      if (m.success) this.o.onMessage(m.data);
    } else if (type === 'INTERACTION_CREATE') {
      const i = Interaction.safeParse(d);
      if (i.success) this.o.onInteraction(i.data);
    }
  }

  private markReady(): void {
    this._ready = true;
    this.attempt = 0;
  }

  private startHeartbeat(intervalMs: number): void {
    this.timers.clearTimeout(this.hbTimer);
    const tick = () => {
      this.beat();
      this.hbTimer = this.timers.setTimeout(tick, intervalMs);
    };
    this.hbTimer = this.timers.setTimeout(tick, Math.floor(intervalMs * this.timers.random()));
  }

  private beat(): void {
    if (!this.acked) { // no ACK since the last beat: zombie connection, reconnect and resume
      this.reconnect(true, 0, ZOMBIE_CLOSE);
      return;
    }
    this.acked = false;
    this.send(1, this.seq);
  }

  /** Drops the current socket and connects again (resuming when a session exists). */
  private reconnect(immediate: boolean, delayMs = 0, code = 4009): void {
    if (this.stopped) return;
    this.generation++;
    this.timers.clearTimeout(this.hbTimer);
    this._ready = false;
    const s = this.socket;
    this.socket = undefined;
    if (s) {
      s.onclose = s.onmessage = s.onerror = s.onopen = null;
      try { s.close(code, 'reconnect'); } catch { /* already closed */ }
    }
    if (immediate) {
      this.timers.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = this.timers.setTimeout(() => void this.connect(), delayMs);
    } else {
      this.scheduleReconnect();
    }
  }

  private onClose(code: number): void {
    this.timers.clearTimeout(this.hbTimer);
    this._ready = false;
    this.socket = undefined;
    if (this.stopped) return;
    if (FATAL_CLOSE.has(code)) { this.giveUp(`Discord closed the gateway with code ${code}`); return; }
    if (code === 4007 || code === 4009) { this.sessionId = undefined; this.resumeUrl = undefined; this.seq = null; } // bad seq / session timed out
    this.scheduleReconnect();
  }

  private giveUp(why: string): void {
    this.fatal = true;
    this.stopped = true;
    this._ready = false;
    this.o.log?.warn({}, `office gateway disabled: ${why}; polling continues`);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.fatal) return;
    const wait = Math.min(this.backoff.maxMs, this.backoff.baseMs * 2 ** this.attempt);
    this.attempt = Math.min(this.attempt + 1, 30);
    const jittered = Math.floor(wait / 2 + (wait / 2) * this.timers.random());
    this.timers.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = this.timers.setTimeout(() => void this.connect(), jittered);
  }
}

function defaultSocketFactory(url: string): GatewaySocket {
  const WS = (globalThis as unknown as { WebSocket?: new (u: string) => GatewaySocket }).WebSocket;
  if (!WS) throw new Error('WebSocket is not available (Node 22.4 or newer)');
  return new WS(url);
}
