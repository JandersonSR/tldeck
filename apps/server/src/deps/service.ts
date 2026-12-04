// Dependency and secret-scanning health (read-only). Base stub (R3-0); the real polling lands in P2.
import type { CiService } from '../ci/service.js';
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, DepsRepoHealth, DepsSummary, Log, Mask, ServiceDirectory } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import type { GitHubClient } from '../sources/github.js';
import type { DeckStore } from '../store/store.js';

export interface DepsView { summary: DepsSummary; repos: DepsRepoHealth[]; lastRefresh?: string; errors: string[] }

export class DepsService implements AttentionSource {
  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly gh: GitHubClient | undefined,
    readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log,
    readonly deps: { catalog: Pick<ServiceDirectory, 'repos'>; ci: Pick<CiService, 'resolveRepos'> },
  ) {}

  start(): void { /* P2 */ }
  stop(): void { /* P2 */ }
  async refresh(): Promise<void> { /* P2 */ }
  summary(): DepsSummary { return { configured: false, repos: 0, critical: 0, high: 0, secretAlerts: 0, unavailable: 0 }; }
  view(): DepsView { return { summary: this.summary(), repos: [], errors: [] }; }
  async attention(): Promise<AttentionItem[]> { return []; }
}
