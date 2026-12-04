// Service catalog: owners are teams/roles, never people. Reads cfg.catalog.file (cache by mtime, revalidated every 30 s).
import fs from 'node:fs';
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, CatalogService as CatalogEntry, CatalogSummary, Log, Mask, ServiceDirectory } from '../insights/contracts.js';
import { loadCatalog, mergeServiceRepos } from './file.js';

const RECHECK_MS = 30_000;

interface Snapshot { mtimeMs: number; services: CatalogEntry[]; warnings: string[]; error?: string }

export class CatalogService implements ServiceDirectory, AttentionSource {
  private snap: Snapshot | undefined;
  private checkedAt = 0;

  constructor(readonly cfg: Config, readonly mask: Mask, readonly log: Log, private readonly now: () => number = Date.now) {}

  /** Current file state; undefined without CATALOG_FILE. Never throws. */
  private load(): Snapshot | undefined {
    const file = this.cfg.catalog.file;
    if (!file) return undefined;
    const t = this.now();
    if (this.snap && t - this.checkedAt < RECHECK_MS) return this.snap;
    this.checkedAt = t;
    let mtimeMs = -1;
    try { mtimeMs = fs.statSync(file).mtimeMs; } catch { /* unreadable: handled below */ }
    if (this.snap && this.snap.mtimeMs === mtimeMs) return this.snap;
    const r = loadCatalog(file);
    this.snap = { mtimeMs, services: r.catalog?.services ?? [], warnings: r.warnings, ...(r.error ? { error: this.mask(r.error).text } : {}) };
    if (r.error) this.log.warn({ err: this.snap.error }, 'service catalog is invalid');
    return this.snap;
  }

  services(): CatalogEntry[] { return this.load()?.services ?? []; }

  serviceRepos(): Array<{ service: string; repos: string[] }> {
    const s = this.load();
    return s && s.services.length ? mergeServiceRepos(s.services, this.cfg.trace.serviceRepos) : this.cfg.trace.serviceRepos;
  }

  lookup(name: string): CatalogEntry | undefined {
    const n = name.trim().toLowerCase();
    if (!n) return undefined;
    return this.services().find(s => s.id.toLowerCase() === n || s.aliases.some(a => a.toLowerCase() === n));
  }

  repos(): string[] { return [...new Set(this.services().flatMap(s => s.repos))]; }

  /** Services that list `id` in dependsOn. */
  dependents(id: string): CatalogEntry[] { return this.services().filter(s => s.dependsOn.includes(id)); }

  summary(): CatalogSummary {
    const s = this.load();
    if (!s) return { configured: false, services: 0, repos: 0, warnings: [] };
    return { configured: true, ...(s.error ? { error: s.error } : {}), services: s.services.length, repos: this.repos().length, warnings: s.warnings };
  }

  async attention(): Promise<AttentionItem[]> {
    const s = this.load();
    if (!s?.error) return [];
    return [{ id: 'catalog:invalid', kind: 'catalog_invalid', tone: 'warning', vars: { error: s.error }, to: 'catalog' }];
  }
}
