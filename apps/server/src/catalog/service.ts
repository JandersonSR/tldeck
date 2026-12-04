// Service catalog: owners are teams/roles, never people. Base stub (R3-0); the real loader lands in P1.
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, CatalogService as CatalogEntry, CatalogSummary, Log, Mask, ServiceDirectory } from '../insights/contracts.js';

export class CatalogService implements ServiceDirectory, AttentionSource {
  constructor(readonly cfg: Config, readonly mask: Mask, readonly log: Log) {}

  serviceRepos(): Array<{ service: string; repos: string[] }> { return this.cfg.trace.serviceRepos; }
  lookup(_name: string): CatalogEntry | undefined { return undefined; }
  repos(): string[] { return []; }
  summary(): CatalogSummary { return { configured: false, services: 0, repos: 0, warnings: [] }; }
  async attention(): Promise<AttentionItem[]> { return []; }
}
