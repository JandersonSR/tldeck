// Inbound webhooks: a second listener on 127.0.0.1 (stub of the shared base; a noop while WEBHOOKS_PORT is empty).
import type { Config } from '../config.js';
import type { CiService } from '../ci/service.js';
import type { Log } from '../insights/contracts.js';
import type { InfraService } from '../infra/service.js';
import type { OfficeService } from '../office/service.js';
import type { SyncService } from '../sync/service.js';

export interface WebhooksDeps { sync: SyncService; infra: InfraService; office: OfficeService; ci: CiService; log: Log }

export async function startWebhooks(cfg: Config, deps: WebhooksDeps): Promise<{ close(): Promise<void> }> {
  void cfg; void deps;
  return { close: async () => undefined };
}
