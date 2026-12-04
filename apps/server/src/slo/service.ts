// SLOs and error budget (stub of the shared base).
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, Log, Mask, SloSummary } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import type { DeckStore } from '../store/store.js';

export class SloService implements AttentionSource {
  constructor(readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log) {}

  start(): void {}
  stop(): void {}
  async summary(): Promise<SloSummary> { return { configured: false, items: [] }; }
  async attention(): Promise<AttentionItem[]> { return []; }
}
