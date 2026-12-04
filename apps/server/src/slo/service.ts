// SLOs and error budget: reads the definitions file, measures each SLO (Prometheus, incident log or infra events)
// and exposes the summary, attention items and a daily alert per burning SLO. Read-only; nothing is written.
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, Log, Mask, SloSummary } from '../insights/contracts.js';
import { deckRoute, makeAlert, type AlertHub } from '../notify/alert-hub.js';
import type { Fetcher } from '../infra/http.js';
import type { DeckStore } from '../store/store.js';
import { computeSlo, type IncidentLite, type InfraEventLite, type SloResult } from './compute.js';
import { loadSloFile, type SloDef } from './file.js';
import { queryRatio, withWindow, type PromTarget } from './prometheus.js';

export interface SloItem extends SloResult {}
/** SloSummary (shared contract) plus the details the SLOs tab shows. */
export interface SloDetail extends SloSummary {
  freezeAt: number; error?: string | undefined; generatedAt: string;
  items: Array<SloSummary['items'][number] & Pick<SloItem, 'windowDays' | 'source' | 'badRatio' | 'error' | 'incidents'>>;
}

const DAY = 86_400_000;
const FRESH_MS = 60_000;
const ts = (d: unknown): number | null => (d ? new Date(d as string | number | Date).getTime() : null);

export class SloService implements AttentionSource {
  private cache: { at: number; detail: SloDetail } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private pending: Promise<SloDetail> | undefined;

  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log,
    private readonly opts: { fetcher?: Fetcher; now?: () => number } = {},
  ) {}

  private now(): number { return (this.opts.now ?? Date.now)(); }

  start(): void {
    if (!this.cfg.slo.file || this.timer) return;
    void this.refresh().catch(() => undefined);
    this.timer = setInterval(() => { void this.refresh().catch(() => undefined); }, this.cfg.slo.pollMin * 60_000);
    this.timer.unref?.();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  async summary(): Promise<SloDetail> {
    if (this.cache && this.now() - this.cache.at < FRESH_MS) return this.cache.detail;
    return this.refresh();
  }

  async attention(): Promise<AttentionItem[]> {
    const d = await this.summary().catch(() => undefined);
    if (!d?.configured) return [];
    const out: AttentionItem[] = [];
    for (const i of d.items) {
      if (i.consumed !== null && i.consumed >= 1) {
        out.push({ id: `slo:${i.id}:exhausted`, kind: 'slo_exhausted', tone: 'danger', vars: { name: i.name, consumed: Math.round(i.consumed * 100) }, to: 'metrics' });
      } else if (i.burnRate !== null && i.burnRate > 1) {
        out.push({ id: `slo:${i.id}:burn`, kind: 'slo_burn', tone: 'warning', vars: { name: i.name, rate: Math.round(i.burnRate * 10) / 10 }, to: 'metrics' });
      }
    }
    return out;
  }

  /** Recomputes everything; concurrent calls share the same run. */
  refresh(): Promise<SloDetail> {
    this.pending ??= this.compute().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async compute(): Promise<SloDetail> {
    const now = this.now();
    const empty = (error?: string): SloDetail => ({ configured: false, items: [], freezeAt: this.cfg.slo.freezeAt, error, generatedAt: new Date(now).toISOString() });
    if (!this.cfg.slo.file) return this.keep(now, empty());
    const loaded = loadSloFile(this.cfg.slo.file, this.mask);
    if (!loaded.ok) return this.keep(now, empty(loaded.error));

    const maxDays = Math.max(1, ...loaded.slos.map(s => s.windowDays));
    const { incidents, infraEvents } = await this.readStore(now, maxDays);
    const items: SloDetail['items'] = [];
    for (const slo of loaded.slos) {
      const r = await this.one(slo, now, incidents, infraEvents);
      items.push({ id: r.id, name: r.name, ...(r.service ? { service: r.service } : {}), objective: r.objective, consumed: r.consumed, burnRate: r.burnRate, freeze: r.freeze, windowDays: r.windowDays, source: r.source, badRatio: r.badRatio, error: r.error, incidents: r.incidents });
    }
    const detail: SloDetail = { configured: true, items, freezeAt: this.cfg.slo.freezeAt, generatedAt: new Date(now).toISOString() };
    this.keep(now, detail);
    await this.notify(detail, now);
    return detail;
  }

  private keep(at: number, detail: SloDetail): SloDetail { this.cache = { at, detail }; return detail; }

  private async one(slo: SloDef, now: number, incidents: IncidentLite[], infraEvents: InfraEventLite[]): Promise<SloResult> {
    let prom: { window: number | null; hour: number | null } | undefined;
    let error: string | undefined;
    if (slo.source.type === 'prometheus') {
      const target = this.target(slo.source.datasourceUid);
      if (!target) error = 'no Prometheus or Grafana configured for this SLO';
      else {
        try {
          const fetcher = this.opts.fetcher ?? fetch;
          const [window, hour] = await Promise.all([
            queryRatio(fetcher, target, withWindow(slo.source.errorRatio, `${slo.windowDays}d`)),
            queryRatio(fetcher, target, withWindow(slo.source.errorRatio, '1h')),
          ]);
          prom = { window, hour };
        } catch (e) {
          error = this.mask((e as Error).message).text; // getJson messages carry only host and reason
          this.log.warn({ slo: slo.id }, 'slo query failed');
        }
      }
    }
    return computeSlo(slo, { now, freezeAt: this.cfg.slo.freezeAt, incidents, infraEvents, prom, error });
  }

  private target(uid: string | undefined): PromTarget | undefined {
    const g = this.cfg.infra.grafana;
    if (uid && g) return { url: g.url.replace(/\/+$/, ''), token: g.token, proxyUid: uid };
    const p = this.cfg.slo.prometheus;
    return p ? { url: p.url, token: p.token } : undefined;
  }

  private async readStore(now: number, days: number): Promise<{ incidents: IncidentLite[]; infraEvents: InfraEventLite[] }> {
    if (!this.store.configured) return { incidents: [], infraEvents: [] };
    try {
      await this.store.connect();
      const since = new Date(now - days * DAY);
      const incs = await this.store.collection('deck_incidents').find({ startedAt: { $gte: new Date(now - (days + 90) * DAY) } }).toArray() as unknown as Array<Record<string, unknown>>;
      const incidents = incs.map((i): IncidentLite => ({
        id: String(i._id), title: String(i.title ?? ''), severity: String(i.severity ?? ''), services: (i.services as string[] | undefined) ?? [],
        startedAt: ts(i.startedAt) ?? now, mitigatedAt: ts(i.mitigatedAt), resolvedAt: ts(i.resolvedAt),
      }));
      const evs = await this.store.collection('deck_events').find({ kind: { $in: ['alert_fired', 'alert_resolved'] }, at: { $gte: new Date(since.getTime() - DAY).toISOString() } }).toArray() as unknown as Array<Record<string, unknown>>;
      const infraEvents = evs.filter(e => typeof e.fingerprint === 'string').map((e): InfraEventLite => ({
        kind: e.kind as InfraEventLite['kind'], fingerprint: String(e.fingerprint), resourceId: e.resourceId as string | undefined,
        resourceName: e.resourceName as string | undefined, at: ts(e.at) ?? now, durationMs: e.durationMs as number | undefined,
      }));
      return { incidents, infraEvents };
    } catch (e) {
      this.log.warn({ err: this.mask((e as Error).message).text }, 'slo: could not read the store');
      return { incidents: [], infraEvents: [] };
    }
  }

  /** One alert per burning SLO per day (the hub also dedupes by tag). */
  private async notify(d: SloDetail, now: number): Promise<void> {
    const day = new Date(now).toISOString().slice(0, 10);
    for (const i of d.items) {
      const burning = i.burnRate !== null && i.burnRate > 1;
      const exhausted = i.consumed !== null && i.consumed >= 1;
      if (!burning && !exhausted) continue;
      const body = exhausted ? `Error budget used up (${Math.round((i.consumed ?? 0) * 100)}%)` : `Burning the error budget ${(Math.round((i.burnRate ?? 0) * 10) / 10)}x faster than planned`;
      await this.hub.send(makeAlert({ kind: 'slo_burn', title: `SLO ${i.name}`, body, tag: `slo:${i.id}:${day}`, url: deckRoute('metrics') })).catch(() => undefined);
    }
  }
}
