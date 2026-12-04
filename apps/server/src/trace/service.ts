// Traceability issue -> PR -> deploy -> incident -> decision (stub of the shared base).
import type { Config } from '../config.js';
import type { DeckStore } from '../store/store.js';

export class TraceService {
  constructor(readonly cfg: Config, readonly store: DeckStore) {}

  start(): void {}
  stop(): void {}
}
