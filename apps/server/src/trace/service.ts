// Traceability issue -> PR -> deploy -> incident -> decision. Read-only: it joins what the deck already stores.
import type { Document } from 'mongodb';
import { parsePrUrl } from '../agents/context.js';
import type { Config } from '../config.js';
import type { Decision } from '../domain/decisions.js';
import type { Incident } from '../domain/incidents.js';
import type { PrRiskDoc, ServiceDirectory } from '../insights/contracts.js';
import { DocRepo } from '../store/doc-repo.js';
import type { DeckStore } from '../store/store.js';
import type { TrackedIssue, TrackedPr } from '../store/prs-repo.js';
import { prRepo, suspectPrs, type SuspectPr } from './suspects.js';

type When = Date | string;
const iso = (d: When | null | undefined): string | undefined => (d ? new Date(d).toISOString() : undefined);
const ts = (d: When | null | undefined): number => (d ? new Date(d).getTime() : 0);
const WEEK_MS = 86_400_000;

export type TraceKind = 'issue' | 'pr' | 'deploy' | 'incident' | 'lesson' | 'action' | 'decision' | 'suspect';
export interface TraceEvent { at: string; kind: TraceKind; title: string; url?: string; id?: string; detail?: string }

export interface TraceIncident {
  id: string; title: string; severity: string; status: string; startedAt: string; services: string[];
  lessons?: string; postmortemUrl?: string; actions: Array<{ text: string; done: boolean; owner?: string; due?: string }>;
}
export interface TraceDecision { id: string; title: string; status: string; url?: string; at: string }
export interface TracePr { url: string; title: string; repo: string; state: string; base?: string; mergedAt?: string }

export interface IssueTrace {
  found: boolean; ref: string;
  issue?: { key: string; title: string; reference?: string; deployDate?: string; status: string };
  prs: TracePr[];
  deploys: Array<{ at: string; title: string; version?: string; url?: string }>;
  incidents: TraceIncident[]; decisions: TraceDecision[];
  timeline: TraceEvent[];
}
export interface IncidentTrace {
  found: boolean;
  incident?: TraceIncident & { detectedAt?: string; resolvedAt?: string };
  /** Deck-detected suspect deploy (infra alert fired right after a deploy). */
  infraSuspects: Array<{ title: string; at: string; version?: string }>;
  suspects: Array<SuspectPr & { confirmed: boolean }>;
  causes: Array<{ url: string; title?: string; repo?: string; known: boolean }>;
  decisions: TraceDecision[];
  timeline: TraceEvent[];
}
export interface AreaTrace { repo: string; area: string | null; incidents: number; prs: number; lastAt: string }
export interface AreasTrace { days: number; repo?: string; items: AreaTrace[] }

const toIncident = (i: Incident & { _id: unknown }): TraceIncident => ({
  id: String(i._id), title: i.title, severity: i.severity, status: i.status, startedAt: iso(i.startedAt)!,
  services: i.services ?? [],
  ...(i.postmortem?.lessons?.trim() ? { lessons: i.postmortem.lessons.trim() } : {}),
  ...(i.postmortem?.url ? { postmortemUrl: i.postmortem.url } : {}),
  actions: (i.actions ?? []).map(a => ({ text: a.text, done: a.done, ...(a.owner ? { owner: a.owner } : {}), ...(a.due ? { due: a.due } : {}) })),
});
const toDecision = (d: Decision & { _id: unknown }): TraceDecision => ({
  id: String(d._id), title: d.title, status: d.status, ...(d.url ? { url: d.url } : {}), at: iso(d.createdAt) ?? '',
});
const toPr = (p: TrackedPr): TracePr => ({
  url: p.url, title: p.title, repo: prRepo(p), state: p.state, ...(p.base ? { base: p.base } : {}), ...(p.mergedAt ? { mergedAt: iso(p.mergedAt)! } : {}),
});

function incidentEvents(i: TraceIncident): TraceEvent[] {
  const out: TraceEvent[] = [{ at: i.startedAt, kind: 'incident', title: i.title, id: i.id, detail: `${i.severity} ${i.status}` }];
  if (i.lessons) out.push({ at: i.startedAt, kind: 'lesson', title: i.lessons, id: i.id, ...(i.postmortemUrl ? { url: i.postmortemUrl } : {}) });
  for (const a of i.actions) out.push({ at: i.startedAt, kind: 'action', title: a.text, id: i.id, detail: a.done ? 'done' : 'open' });
  return out;
}
const byTime = (a: TraceEvent, b: TraceEvent) => a.at.localeCompare(b.at);

export class TraceService {
  private readonly incidents: DocRepo<Incident>;
  private readonly decisions: DocRepo<Decision>;

  constructor(readonly cfg: Config, readonly store: DeckStore, readonly catalog?: Pick<ServiceDirectory, 'serviceRepos'>) {
    this.incidents = new DocRepo<Incident>(store, 'deck_incidents');
    this.decisions = new DocRepo<Decision>(store, 'deck_decisions');
  }

  start(): void {}
  stop(): void {}

  private async ready(): Promise<boolean> {
    if (!this.store.configured) return false;
    await this.store.connect();
    return true;
  }

  private async risks(urls: string[]): Promise<PrRiskDoc[]> {
    if (!urls.length) return [];
    try {
      return (await this.store.collection('deck_pr_risk').find({ url: { $in: urls } } as never).limit(2000).toArray()) as unknown as PrRiskDoc[];
    } catch { return []; }
  }

  private async decisionsFor(urls: string[]): Promise<Array<Decision & { _id: unknown }>> {
    const set = new Set(urls);
    if (!set.size) return [];
    const all = await this.decisions.list({}, { createdAt: -1 }, 500);
    return all.filter(d => (d.links ?? []).some(l => set.has(l)));
  }

  async issue(ref: string): Promise<IssueTrace> {
    const empty: IssueTrace = { found: false, ref, prs: [], deploys: [], incidents: [], decisions: [], timeline: [] };
    if (!(await this.ready())) return empty;
    const docs = (await this.store.collection<Document>('deck_prs')
      .find({ archived: { $ne: true }, $or: [{ key: ref }, { reference: ref }, { 'prs.url': ref }] } as never).limit(5).toArray()) as unknown as TrackedIssue[];
    const doc = docs[0];
    if (!doc) return empty;

    const prs = doc.prs.filter(p => p.state !== 'closed').map(toPr);
    const prUrls = new Set(doc.prs.map(p => p.url));
    const chain = new Set<string>([doc.key, ...prUrls]);

    let deploys: IssueTrace['deploys'] = [];
    if (doc.deployDate) {
      const from = `${doc.deployDate}T00:00:00.000Z`;
      const to = new Date(Date.parse(from) + WEEK_MS).toISOString();
      const events = (await this.store.collection('deck_events').find({ kind: 'deploy', at: { $gte: from, $lt: to } } as never).sort({ at: 1 }).limit(50).toArray()) as unknown as
        Array<{ at: string; title: string; deploy?: { version?: string; url?: string } }>;
      deploys = events.map(e => ({ at: e.at, title: e.title, ...(e.deploy?.version ? { version: e.deploy.version } : {}), ...(e.deploy?.url ? { url: e.deploy.url } : {}) }));
    }

    const incidents = (await this.incidents.list({}, { startedAt: -1 }, 500))
      .filter(i => (i.causeChanges ?? []).some(u => chain.has(u)));
    for (const i of incidents) if (i.postmortem?.url) chain.add(i.postmortem.url);
    const decisions = await this.decisionsFor([...chain]);

    const timeline: TraceEvent[] = [
      { at: iso(doc.createdAt) ?? '', kind: 'issue' as const, title: doc.title, url: doc.key },
      ...doc.prs.filter(p => p.state === 'merged' && p.mergedAt).map((p): TraceEvent => ({ at: iso(p.mergedAt)!, kind: 'pr', title: p.title, url: p.url })),
      ...deploys.map((d): TraceEvent => ({ at: d.at, kind: 'deploy', title: d.title, ...(d.url ? { url: d.url } : {}) })),
      ...incidents.flatMap(i => incidentEvents(toIncident(i))),
      ...decisions.map((d): TraceEvent => ({ at: iso(d.createdAt) ?? '', kind: 'decision', title: d.title, id: String(d._id), ...(d.url ? { url: d.url } : {}) })),
    ].filter(e => e.at).sort(byTime);

    return {
      found: true, ref,
      issue: { key: doc.key, title: doc.title, ...(doc.reference ? { reference: doc.reference } : {}), ...(doc.deployDate ? { deployDate: doc.deployDate } : {}), status: doc.status },
      prs, deploys, incidents: incidents.map(toIncident), decisions: decisions.map(toDecision), timeline,
    };
  }

  async incident(id: string): Promise<IncidentTrace> {
    const empty: IncidentTrace = { found: false, infraSuspects: [], suspects: [], causes: [], decisions: [], timeline: [] };
    if (!(await this.ready())) return empty;
    const inc = await this.incidents.get(id);
    if (!inc) return empty;
    const base = toIncident(inc);
    const started = ts(inc.startedAt);
    const from = new Date(started - this.cfg.trace.suspectHours * 3_600_000);

    const fired = (await this.store.collection('deck_events').find({ kind: 'alert_fired', incidentId: id } as never).limit(20).toArray()) as unknown as
      Array<{ suspect?: { title: string; at: string; version?: string } }>;
    const infraSuspects = fired.flatMap(e => (e.suspect ? [{ title: e.suspect.title, at: e.suspect.at, ...(e.suspect.version ? { version: e.suspect.version } : {}) }] : []));

    const issues = (await this.store.collection<Document>('deck_prs')
      .find({ archived: { $ne: true }, 'prs.mergedAt': { $gte: from } } as never).limit(1000).toArray()) as unknown as TrackedIssue[];
    const merged = issues.flatMap(d => d.prs.filter(p => p.state === 'merged'));
    const causeUrls = inc.causeChanges ?? [];
    const risks = await this.risks([...new Set([...merged.map(p => p.url), ...causeUrls])]);
    const score = new Map(risks.map(r => [r.url, r.score]));

    const suspects = suspectPrs(inc, merged, {
      hours: this.cfg.trace.suspectHours, serviceRepos: this.catalog?.serviceRepos() ?? this.cfg.trace.serviceRepos, prodBranches: this.cfg.deploy.prodBranches,
      risk: score, highScore: this.cfg.risk.highScore,
    }).map(s => ({ ...s, confirmed: causeUrls.includes(s.url) }));

    const known = new Map(issues.flatMap(d => d.prs).map(p => [p.url, p]));
    const causes = causeUrls.map(url => {
      const p = known.get(url);
      return { url, known: !!p, ...(p ? { title: p.title } : {}), ...(parsePrUrl(url) ? { repo: prRepo({ url }) } : {}) };
    });

    const chain = [...causeUrls, ...(inc.fixChanges ?? []), ...(inc.postmortem?.url ? [inc.postmortem.url] : [])];
    const decisions = await this.decisionsFor(chain);

    const timeline: TraceEvent[] = [
      ...causes.map((c): TraceEvent => {
        const p = known.get(c.url);
        return { at: iso(p?.mergedAt) ?? base.startedAt, kind: 'pr', title: c.title ?? c.url, url: c.url, detail: 'cause' };
      }),
      ...suspects.filter(s => !s.confirmed).map((s): TraceEvent => ({ at: s.mergedAt, kind: 'suspect', title: s.title, url: s.url, detail: s.reason })),
      ...infraSuspects.map((s): TraceEvent => ({ at: s.at, kind: 'deploy', title: s.title })),
      ...incidentEvents(base),
      ...decisions.map((d): TraceEvent => ({ at: iso(d.createdAt) ?? '', kind: 'decision', title: d.title, id: String(d._id), ...(d.url ? { url: d.url } : {}) })),
    ].filter(e => e.at).sort(byTime);

    return {
      found: true,
      incident: { ...base, ...(inc.detectedAt ? { detectedAt: iso(inc.detectedAt)! } : {}), ...(inc.resolvedAt ? { resolvedAt: iso(inc.resolvedAt)! } : {}) },
      infraSuspects, suspects, causes, decisions: decisions.map(toDecision), timeline,
    };
  }

  /** Where incident causes concentrate: by repo and first-level directory (from the PR's changed files). Never by person. */
  async areas(opts: { repo?: string | undefined; days: number }): Promise<AreasTrace> {
    const out: AreasTrace = { days: opts.days, ...(opts.repo ? { repo: opts.repo } : {}), items: [] };
    if (!(await this.ready())) return out;
    const since = new Date(Date.now() - opts.days * WEEK_MS);
    const incs = (await this.incidents.list({ startedAt: { $gte: since } } as never, { startedAt: -1 }, 500)).filter(i => (i.causeChanges ?? []).length);
    const urls = [...new Set(incs.flatMap(i => i.causeChanges ?? []))].filter(u => parsePrUrl(u));
    const files = new Map((await this.risks(urls)).map(r => [r.url, r.files ?? []]));
    const dirOf = (url: string): string | null => {
      const fs = files.get(url);
      if (!fs?.length) return null;
      const counts = new Map<string, number>();
      for (const f of fs) { const d = f.includes('/') ? f.split('/')[0]! : '/'; counts.set(d, (counts.get(d) ?? 0) + 1); }
      return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    };

    const groups = new Map<string, { repo: string; area: string | null; incidents: Set<string>; prs: Set<string>; last: number }>();
    for (const i of incs) {
      for (const url of new Set(i.causeChanges ?? [])) {
        const p = parsePrUrl(url);
        if (!p) continue;
        const repo = `${p.owner}/${p.repo}`;
        if (opts.repo && repo.toLowerCase() !== opts.repo.toLowerCase()) continue;
        const area = dirOf(url);
        const key = `${repo}\0${area ?? ''}`;
        const g = groups.get(key) ?? { repo, area, incidents: new Set<string>(), prs: new Set<string>(), last: 0 };
        g.incidents.add(String(i._id)); g.prs.add(url); g.last = Math.max(g.last, ts(i.startedAt));
        groups.set(key, g);
      }
    }
    out.items = [...groups.values()]
      .map(g => ({ repo: g.repo, area: g.area, incidents: g.incidents.size, prs: g.prs.size, lastAt: new Date(g.last).toISOString() }))
      .sort((a, b) => b.incidents - a.incidents || a.repo.localeCompare(b.repo) || (a.area ?? '').localeCompare(b.area ?? ''));
    return out;
  }
}
