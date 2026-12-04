// FinOps: AI cost from the deck itself; cloud billing is read-only and opt-in. Base stub (R3-0); the real service lands in P3.
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, CostSummary, Log, Mask } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import type { DeckStore } from '../store/store.js';

export class FinOpsService implements AttentionSource {
  constructor(readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log) {}

  start(): void { /* P3 */ }
  stop(): void { /* P3 */ }
  async summary(): Promise<CostSummary> {
    const month = new Date().toISOString().slice(0, 7);
    return {
      month,
      ai: { usd: 0, projectedUsd: 0, budgetUsd: this.cfg.finops.aiBudgetUsd ?? null, pct: null, byKind: { review: 0, task: 0, eval: 0, office: 0 } },
      cloud: { amount: null, currency: this.cfg.finops.currency, projected: null, budget: this.cfg.finops.cloudBudget ?? null, pct: null, lines: [], notSummed: [] },
      trend: [],
    };
  }
  async attention(): Promise<AttentionItem[]> { return []; }
}
