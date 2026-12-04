// Pure rules of dependency health: summary, attention items, change detection.
import type { AttentionItem, DepsRepoHealth, DepsSummary } from '../insights/contracts.js';

export type WarnSeverity = 'critical' | 'high' | 'medium' | 'low';

export function summarize(rows: DepsRepoHealth[], configured = true): DepsSummary {
  return {
    configured, repos: rows.length,
    critical: rows.reduce((s, r) => s + r.dependabot.counts.critical, 0),
    high: rows.reduce((s, r) => s + r.dependabot.counts.high, 0),
    secretAlerts: rows.reduce((s, r) => s + r.secrets.open, 0),
    unavailable: rows.filter(r => r.dependabot.state !== 'ok' || r.secrets.state !== 'ok').length,
  };
}

function atOrAbove(c: DepsRepoHealth['dependabot']['counts'], sev: WarnSeverity): boolean {
  const order: WarnSeverity[] = ['critical', 'high', 'medium', 'low'];
  return order.slice(0, order.indexOf(sev) + 1).some(s => c[s] > 0);
}

export function attentionFor(rows: DepsRepoHealth[], warnSeverity: WarnSeverity): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const r of rows) {
    const c = r.dependabot.counts;
    if (r.dependabot.state === 'ok' && (c.critical > 0 || atOrAbove(c, warnSeverity))) {
      out.push({
        id: `deps_vulnerable:${r.repo}`, kind: 'deps_vulnerable', tone: c.critical > 0 ? 'danger' : 'warning', to: 'catalog',
        vars: { repo: r.repo, critical: c.critical, high: c.high },
      });
    }
    if (r.secrets.state === 'ok' && r.secrets.open > 0) {
      out.push({ id: `secret_alerts:${r.repo}`, kind: 'secret_alerts', tone: 'danger', to: 'catalog', vars: { repo: r.repo, open: r.secrets.open } });
    }
  }
  return out;
}

/** True when the open secret alert count grew. */
export const newSecretAlerts = (prev: Pick<DepsRepoHealth['secrets'], 'open'> | undefined, cur: Pick<DepsRepoHealth['secrets'], 'open'>): boolean =>
  cur.open > (prev?.open ?? 0);

export const releaseStale = (row: Pick<DepsRepoHealth, 'freshness'>, days: number): boolean =>
  row.freshness.daysSinceRelease !== null && row.freshness.daysSinceRelease > days;
