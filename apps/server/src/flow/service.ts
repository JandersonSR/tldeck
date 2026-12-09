// Flow health: WIP per person and stale PRs (process signals; no ranking of people).
import type { Config } from '../config.js';
import { pick } from '../domain/lang.js';
import { isDone } from '../domain/pr-status.js';
import type { AttentionItem, AttentionSource, FlowHealthSummary } from '../insights/contracts.js';
import { deckRoute, makeAlert, type AlertHub } from '../notify/alert-hub.js';
import { PrsRepo, type TrackedPr } from '../store/prs-repo.js';
import type { DeckStore } from '../store/store.js';
import { stalePrs, staleThresholds, wipOver, type HistoryEntry, type OpenPr, type Thresholds } from './rules.js';

export interface FlowDetails extends FlowHealthSummary { thresholds: Thresholds }

const STATUS_TEXT: Record<string, string> = { review_queue: 'review queue', re_review: 're-review', waiting_approves: 'waiting for approvals' };
const day = (): string => new Date().toISOString().slice(0, 10);

export class FlowService implements AttentionSource {
  private timer: NodeJS.Timeout | undefined;

  constructor(readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>) {}

  start(): void {
    this.stop();
    this.timer = setInterval(() => { void this.notify().catch(() => undefined); }, this.cfg.limits.pollIntervalMin * 60_000);
    this.timer.unref();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  async summary(): Promise<FlowHealthSummary> {
    const { thresholds: _thresholds, ...summary } = await this.details();
    return summary;
  }

  /** Summary plus the thresholds in use (GET /api/flow). */
  async details(now = Date.now()): Promise<FlowDetails> {
    const f = this.cfg.flow;
    const empty = staleThresholds([], f.stalePercentile, f.staleMinSamples, f.staleFallbackHours, now);
    const base = { wipLimit: f.wipLimit ?? null };
    if (!this.store.configured) return { ...base, overLimit: [], stale: [], thresholds: empty };
    await this.store.connect();
    const issues = await new PrsRepo(this.store).list({ includeOldMerged: true });
    const prs: TrackedPr[] = issues.flatMap(i => i.prs);
    const history: HistoryEntry[] = prs.flatMap(p => p.statusHistory ?? []);
    const thresholds = staleThresholds(history, f.stalePercentile, f.staleMinSamples, f.staleFallbackHours, now);
    const open: OpenPr[] = prs.filter(p => p.state === 'open' && !p.isDraft && !isDone(p.status)).map(p => {
      const cur = [...(p.statusHistory ?? [])].reverse().find(h => !h.leftAt && h.status === p.status);
      return { url: p.url, title: p.title, status: p.status, enteredAt: cur?.enteredAt ?? p.updatedAt ?? p.createdAt ?? new Date(now) };
    });
    return { ...base, overLimit: wipOver(prs, f.wipLimit), stale: stalePrs(open, thresholds, now), thresholds };
  }

  async attention(): Promise<AttentionItem[]> {
    const s = await this.summary();
    return [
      ...s.overLimit.map((o): AttentionItem => ({ id: `wip:${o.person}`, kind: 'wip_exceeded', tone: 'warning', vars: { person: o.person, open: o.open }, to: 'metrics' })),
      ...s.stale.map((p): AttentionItem => ({
        id: `stale:${p.url}`, kind: 'pr_stale', tone: 'warning', to: 'deploy', url: p.url,
        vars: { title: p.title, hours: p.waitingHours, status: p.status, limit: p.thresholdHours },
      })),
    ];
  }

  /** Hands the signals to the hub; the tag (person or PR + day) keeps it to one alert per day. */
  async notify(): Promise<void> {
    const s = await this.summary();
    const lang = this.cfg.contentLang, d = day();
    for (const o of s.overLimit) {
      await this.hub.send(makeAlert({
        kind: 'flow_wip', tag: `${o.person}:flow_wip:${d}`, url: deckRoute('metrics'),
        title: pick(lang, `${o.person} is above the WIP limit`, `${o.person} passou do limite de WIP`),
        body: pick(lang, `${o.open} open PRs (limit ${s.wipLimit}).`, `${o.open} PRs abertos (limite ${s.wipLimit}).`),
      })).catch(() => false);
    }
    for (const p of this.cfg.flow.staleNotify ? s.stale : []) {
      const st = STATUS_TEXT[p.status] ?? p.status;
      await this.hub.send(makeAlert({
        kind: 'flow_stale_pr', tag: `${p.url}:flow_stale_pr:${d}`, url: p.url,
        title: pick(lang, 'PR waiting longer than usual', 'PR parado além do usual'),
        body: pick(lang, `${p.title}: ${p.waitingHours} h in ${st} (usual limit ${p.thresholdHours} h).`, `${p.title}: ${p.waitingHours} h em ${st} (limite usual ${p.thresholdHours} h).`),
      })).catch(() => false);
    }
  }
}
