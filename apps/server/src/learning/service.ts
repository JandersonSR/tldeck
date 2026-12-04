// Learning themes: grouped by theme, never by person. Base stub (R3-0); the real computation lands in P6.
import type { Config } from '../config.js';
import type { LearningSummary, Mask } from '../insights/contracts.js';
import type { DeckStore } from '../store/store.js';

export class LearningService {
  constructor(readonly cfg: Config, readonly store: DeckStore, readonly mask: Mask) {}

  async summary(): Promise<LearningSummary> { return { windowDays: this.cfg.learning.windowDays, themes: [] }; }
}
