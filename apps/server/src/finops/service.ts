// FinOps: AI cost from the deck itself (runs + office ledger); cloud billing is read-only and opt-in
// (FINOPS_CLOUD_BILLING=on). Heroku has no API source: it comes from FINOPS_MANUAL_COSTS.
// Costs are by source/kind, never by person. Tokens are never logged: errors carry only host and reason.
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, AvailState, CostLine, CostSummary, Log, Mask } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import { deckRoute, makeAlert } from '../notify/alert-hub.js';
import type { DeckStore } from '../store/store.js';
import { HttpError, isScopeError, type Fetcher } from '../util/http.js';
import { aiByMonth, sumKinds, zeroKinds, type AiLedger, type AiRun } from './ai-cost.js';
import { azureCostFetcher } from './azure-cost.js';
import { crossed, lastMonths, monthKey, monthStartMs, pctOf, project, totals } from './budget.js';
import { fetchDigitalOceanCosts } from './digitalocean-cost.js';

export type FinOpsView = CostSummary & { lastRefresh?: string; cloudBilling: boolean };

interface CostDoc { _id: string; source: string; month: string; amount: number; currency: string; kind: 'mtd' | 'invoice'; updatedAt: Date }
interface AlertsDoc { _id: string; notified: { ai?: number[]; cloud?: number[] } }

const DO_HINT = 'Add the billing:read scope to the DigitalOcean token';
const AZ_HINT = 'Give the service principal the Cost Management Reader role';
const MONTHS = 6;

export class FinOpsService implements AttentionSource {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private lastRefresh: string | undefined;
  private status = new Map<string, { state: AvailState; hint?: string }>();
  private azure: ((nowMs: number, months: number) => ReturnType<ReturnType<typeof azureCostFetcher>>) | undefined;

  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log,
    private readonly fetcher: Fetcher = fetch, private readonly clock: () => number = Date.now,
  ) {}

  start(): void {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), Math.max(1, this.cfg.finops.pollHours) * 3_600_000);
    this.timer.unref?.();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  refresh(): Promise<void> {
    this.running ??= this.doRefresh().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async doRefresh(): Promise<void> {
    try {
      if (this.cfg.finops.cloudBilling) await this.pullCloud();
      this.lastRefresh = new Date(this.clock()).toISOString();
      await this.notify();
    } catch (e) {
      this.log.warn({ err: this.mask((e as Error).message).text }, 'FinOps refresh failed');
    }
  }

  private async save(source: string, month: string, amount: number, currency: string, kind: 'mtd' | 'invoice'): Promise<void> {
    await this.store.collection('deck_costs').updateOne(
      { _id: `${source}:${month}` as never },
      { $set: { source, month, amount, currency, kind, updatedAt: new Date(this.clock()) } },
      { upsert: true },
    );
  }

  /** Unavailable/error is remembered in memory; the stored snapshot (if any) stays. A 429 changes nothing. */
  private fail(source: string, e: unknown, hint: string): void {
    if (e instanceof HttpError && e.status === 429) return;
    if (isScopeError(e)) this.status.set(source, { state: 'unavailable', hint });
    else if (e instanceof HttpError && e.status === 400) this.status.set(source, { state: 'unavailable', hint: 'This subscription type is not supported by the cost API' });
    else this.status.set(source, { state: 'error', hint: this.mask((e as Error).message).text });
    this.log.warn({ source, err: this.mask((e as Error).message).text }, 'FinOps cloud billing read failed');
  }

  private async pullCloud(): Promise<void> {
    const now = this.clock();
    const tz = this.cfg.team.tzOffsetMin;
    const current = monthKey(now, tz);
    const doCfg = this.cfg.infra.digitalocean;
    if (doCfg) {
      try {
        const r = await fetchDigitalOceanCosts(this.fetcher, doCfg.token, current);
        for (const i of r.invoices) if (i.month !== current) await this.save('digitalocean', i.month, i.amount, 'USD', 'invoice');
        if (r.mtd) await this.save('digitalocean', r.mtd.month, r.mtd.amount, 'USD', 'mtd');
        this.status.set('digitalocean', { state: 'ok' });
      } catch (e) { this.fail('digitalocean', e, DO_HINT); }
    }
    const az = this.cfg.infra.azure;
    if (az) {
      this.azure ??= azureCostFetcher({ tenantId: az.tenantId, clientId: az.clientId, clientSecret: az.clientSecret, subscriptionId: az.subscriptionId, apiVersion: this.cfg.finops.azureApiVersion }, this.fetcher);
      try {
        for (const m of await this.azure(now, MONTHS)) await this.save('azure', m.month, m.amount, m.currency, m.month === current ? 'mtd' : 'invoice');
        this.status.set('azure', { state: 'ok' });
      } catch (e) { this.fail('azure', e, AZ_HINT); }
    }
  }

  private async cloudDocs(): Promise<CostDoc[]> {
    return (await this.store.collection('deck_costs').find({ month: { $in: lastMonths(this.clock(), this.cfg.team.tzOffsetMin, MONTHS) } }).toArray()) as unknown as CostDoc[];
  }

  private async aiMonths() {
    const since = new Date(monthStartMs(lastMonths(this.clock(), this.cfg.team.tzOffsetMin, MONTHS)[0]!, this.cfg.team.tzOffsetMin));
    const runs = (await this.store.collection('deck_runs').find(
      { startedAt: { $gte: since } }, { projection: { kind: 1, startedAt: 1, 'usage.costUsd': 1, evalCaseId: 1 } },
    ).limit(50_000).toArray()) as unknown as AiRun[];
    const ledger = (await this.store.collection('deck_office_ledger').find(
      { createdAt: { $gte: since } }, { projection: { createdAt: 1, costUsd: 1, status: 1 } },
    ).limit(50_000).toArray()) as unknown as AiLedger[];
    return aiByMonth(runs, ledger, this.cfg.team.tzOffsetMin);
  }

  async summary(): Promise<CostSummary> {
    const f = this.cfg.finops;
    const now = this.clock();
    const tz = this.cfg.team.tzOffsetMin;
    const month = monthKey(now, tz);
    const months = lastMonths(now, tz, MONTHS);
    const ai = await this.aiMonths();
    const docs = await this.cloudDocs();

    const lines: CostLine[] = [];
    const seen = new Set<string>();
    for (const d of docs.filter(x => x.month === month)) {
      seen.add(d.source);
      lines.push({ scope: 'cloud', source: d.source, month, amount: d.amount, currency: d.currency, kind: d.kind, state: 'ok' });
    }
    for (const [source, st] of this.status) {
      if (seen.has(source) || st.state === 'ok') continue;
      lines.push({ scope: 'cloud', source, month, amount: null, currency: f.currency, kind: 'mtd', state: st.state, ...(st.hint ? { hint: st.hint } : {}) });
    }
    const manual: CostLine[] = f.manual.map(m => ({ scope: 'cloud', source: m.label, month, amount: m.amount, currency: f.currency, kind: 'manual', state: 'ok' }));
    lines.push(...manual);

    const cloud = totals(lines, f.currency);
    const aiUsd = sumKinds(ai.get(month));
    const trend = months.map(m => {
      const rows = [...docs.filter(d => d.month === m).map(d => ({ amount: d.amount, currency: d.currency })), ...(m === month ? manual.map(l => ({ amount: l.amount as number, currency: l.currency })) : [])]
        .filter(r => r.currency === f.currency);
      return { month: m, aiUsd: sumKinds(ai.get(m)), cloud: rows.length ? rows.reduce((s, r) => s + r.amount, 0) : null };
    });
    return {
      month,
      ai: {
        usd: aiUsd, projectedUsd: project(aiUsd, now, tz), budgetUsd: f.aiBudgetUsd ?? null, pct: pctOf(aiUsd, f.aiBudgetUsd),
        byKind: { ...zeroKinds(), ...(ai.get(month) ?? {}) },
      },
      cloud: {
        amount: cloud.amount, currency: f.currency, projected: cloud.amount === null ? null : project(cloud.amount, now, tz),
        budget: f.cloudBudget ?? null, pct: pctOf(cloud.amount, f.cloudBudget), lines, notSummed: cloud.notSummed,
      },
      trend,
    };
  }

  async view(): Promise<FinOpsView> {
    return { ...(await this.summary()), cloudBilling: this.cfg.finops.cloudBilling, ...(this.lastRefresh ? { lastRefresh: this.lastRefresh } : {}) };
  }

  /** One alert per scope when thresholds are crossed; what was notified is stored so a restart does not repeat it. */
  private async notify(): Promise<void> {
    const f = this.cfg.finops;
    if (!f.alertPcts.length) return;
    const s = await this.summary();
    const col = this.store.collection('deck_costs');
    const id = `alerts:${s.month}`;
    const doc = (await col.findOne({ _id: id as never })) as unknown as AlertsDoc | null;
    const notified = { ai: [...(doc?.notified.ai ?? [])], cloud: [...(doc?.notified.cloud ?? [])] };
    let changed = false;
    for (const scope of ['ai', 'cloud'] as const) {
      const pct = s[scope].pct;
      const fresh = crossed(pct, f.alertPcts, notified[scope]);
      if (!fresh.length) continue;
      notified[scope].push(...fresh);
      changed = true;
      const top = fresh[fresh.length - 1]!;
      void this.hub.send(makeAlert({
        kind: 'finops_budget', title: `${scope === 'ai' ? 'AI' : 'Cloud'} cost at ${Math.round(pct!)}% of the monthly budget`,
        body: `Crossed ${top}% of the ${s.month} budget.`, tag: `finops:${scope}:${s.month}:${top}`, url: deckRoute('metrics'),
      })).catch(() => undefined);
    }
    if (changed) await col.updateOne({ _id: id as never }, { $set: { notified } }, { upsert: true });
  }

  async attention(): Promise<AttentionItem[]> {
    const f = this.cfg.finops;
    const s = await this.summary();
    const first = f.alertPcts.length ? Math.min(...f.alertPcts) : 100;
    const out: AttentionItem[] = [];
    for (const scope of ['ai', 'cloud'] as const) {
      const pct = s[scope].pct;
      if (pct === null) continue;
      const budget = scope === 'ai' ? s.ai.budgetUsd : s.cloud.budget;
      const projected = scope === 'ai' ? s.ai.projectedUsd : s.cloud.projected;
      const vars = { scope, pct: Math.round(pct) };
      if (pct >= 100) out.push({ id: `budget:${scope}:${s.month}`, kind: 'budget_exceeded', tone: 'danger', vars, to: 'metrics' });
      else if (pct >= first || (budget !== null && projected !== null && projected > budget)) out.push({ id: `budget:${scope}:${s.month}`, kind: 'budget_warn', tone: 'warning', vars, to: 'metrics' });
    }
    return out;
  }
}
