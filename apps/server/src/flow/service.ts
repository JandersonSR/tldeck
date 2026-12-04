// Flow health: WIP per person and stale PRs (stub of the shared base).
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, FlowHealthSummary } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import type { DeckStore } from '../store/store.js';

export class FlowService implements AttentionSource {
  constructor(readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>) {}

  start(): void {}
  stop(): void {}
  async summary(): Promise<FlowHealthSummary> { return { wipLimit: this.cfg.flow.wipLimit ?? null, overLimit: [], stale: [] }; }
  async attention(): Promise<AttentionItem[]> { return []; }
}
