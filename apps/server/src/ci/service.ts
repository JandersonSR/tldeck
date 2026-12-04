// CI health from GitHub Actions, read-only (stub of the shared base).
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, CiSummary, Log, Mask } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import type { GitHubClient } from '../sources/github.js';
import type { DeckStore } from '../store/store.js';

export class CiService implements AttentionSource {
  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly gh: GitHubClient | undefined,
    readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log,
  ) {}

  start(): void {}
  stop(): void {}
  async refresh(): Promise<void> {}
  async summary(): Promise<CiSummary> { return { configured: false, workflows: 0, failureRate: null, flakyRuns: 0, p85DurationMs: null, worst: [] }; }
  async attention(): Promise<AttentionItem[]> { return []; }
}
