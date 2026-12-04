// Phone approvals: the owner's reactions on a private Discord channel (polled over REST). Base stub (R3-0); the real service lands in P4.
// The merge dependency is typed as `candidates` only: nothing here can call MergeService.merge.
import type { Config } from '../config.js';
import type { Log, Mask } from '../insights/contracts.js';
import type { MergeService } from '../merge/service.js';
import type { OfficeService } from '../office/service.js';
import type { DeckStore } from '../store/store.js';

export interface ApprovalsStatus {
  enabled: boolean; state: 'on' | 'off' | 'error'; reason?: string; pending: number;
  recent: Array<{ kind: string; status: string; action?: string; createdAt: string }>;
}

export class ApprovalsService {
  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly office: OfficeService,
    readonly merge: Pick<MergeService, 'candidates'>, readonly mask: Mask, readonly log: Log,
  ) {}

  start(): void { /* P4 */ }
  stop(): void { /* P4 */ }
  async status(): Promise<ApprovalsStatus> { return { enabled: false, state: 'off', pending: 0, recent: [] }; }
}
