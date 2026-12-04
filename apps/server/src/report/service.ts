// Weekly report and kaizen proposals (stub of the shared base).
import type { Config } from '../config.js';
import type { CiService } from '../ci/service.js';
import type { FlowService } from '../flow/service.js';
import type { InfraService } from '../infra/service.js';
import type { AlertHub } from '../notify/alert-hub.js';
import type { RiskService } from '../risk/service.js';
import type { SloService } from '../slo/service.js';
import type { DeckStore } from '../store/store.js';

export interface ReportDeps { risk: RiskService; flow: FlowService; ci: CiService; slo: SloService; infra: InfraService }

export class ReportService {
  constructor(readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>, readonly deps: ReportDeps) {}

  start(): void {}
  stop(): void {}
}
