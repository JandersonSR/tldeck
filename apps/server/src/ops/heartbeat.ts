// Heartbeat for push monitors (Uptime Kuma, Healthchecks, ...): a plain GET every N seconds while the deck is alive.
// The URL may carry a token, so it is never logged; a failure streak warns once.

type Log = { warn: (obj: object, msg?: string) => void; info: (obj: object, msg?: string) => void };

/** https only; returns undefined for anything else (the doctor reports it). */
export function parseHeartbeatUrl(raw: string | undefined): URL | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname ? u : undefined;
  } catch { return undefined; }
}

export class Heartbeat {
  private timer: NodeJS.Timeout | undefined;
  private failing = false;
  private readonly url: URL | undefined;

  constructor(raw: string | undefined, private readonly everySec: number, private readonly log: Log, private readonly fetcher: typeof fetch = fetch) {
    this.url = parseHeartbeatUrl(raw);
    if (raw && !this.url) log.warn({}, 'TLDECK_HEARTBEAT_URL is not a valid https URL; heartbeat is off');
  }

  get active(): boolean { return !!this.url; }

  async beat(): Promise<void> {
    if (!this.url) return;
    let problem: string | undefined;
    try {
      const res = await this.fetcher(this.url, { method: 'GET', signal: AbortSignal.timeout(10_000) });
      if (!res.ok) problem = `HTTP ${res.status}`;
    } catch (e) {
      problem = e instanceof Error ? e.name : 'error'; // error messages can embed the URL
    }
    if (problem && !this.failing) this.log.warn({ problem }, 'heartbeat failed');
    if (!problem && this.failing) this.log.info({}, 'heartbeat recovered');
    this.failing = !!problem;
  }

  start(): void {
    if (!this.url || this.timer) return;
    void this.beat();
    this.timer = setInterval(() => void this.beat(), this.everySec * 1000);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
