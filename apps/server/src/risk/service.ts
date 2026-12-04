// Review routing by risk (stub of the shared base; the real logic lands with the risk package).
import type { Config } from '../config.js';
import type { FeatMapRegistry } from '../featmap/registry.js';
import type { AttentionItem, AttentionSource, Log, Mask, RiskSummary } from '../insights/contracts.js';
import type { SyncService } from '../sync/service.js';
import type { DeckStore } from '../store/store.js';

export class RiskService implements AttentionSource {
  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly sync: SyncService,
    readonly featMaps: FeatMapRegistry, readonly mask: Mask, readonly log: Log,
  ) {}

  start(): void {}
  stop(): void {}
  async summary(): Promise<RiskSummary> { return { open: 0, high: 0, items: [] }; }
  async attention(): Promise<AttentionItem[]> { return []; }
}
