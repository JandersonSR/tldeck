// Authorize merge from the deck (stub of the shared base; the real logic lands with the merge package).
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, Log, Mask } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import type { GitHubClient } from '../sources/github.js';
import type { DeckStore } from '../store/store.js';

export class MergeService implements AttentionSource {
  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly gh: GitHubClient | undefined, readonly mask: Mask,
    readonly log: Log, readonly hub: Pick<AlertHub, 'send'>, readonly onMerged: () => void,
  ) {}

  start(): void {}
  stop(): void {}
  async attention(): Promise<AttentionItem[]> { return []; }
}
