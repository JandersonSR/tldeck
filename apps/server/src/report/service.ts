// Weekly report and kaizen proposals. Stored in deck_reports (one document per week, Monday as the id).
import type { Document } from 'mongodb';
import type { Config } from '../config.js';
import type { CiService } from '../ci/service.js';
import type { FlowService } from '../flow/service.js';
import type { InfraService } from '../infra/service.js';
import type { AlertHub } from '../notify/alert-hub.js';
import { deckRoute, makeAlert } from '../notify/alert-hub.js';
import type { RiskService } from '../risk/service.js';
import type { SloService } from '../slo/service.js';
import type { LearningService } from '../learning/service.js';
import type { DeckStore } from '../store/store.js';
import type { Decision } from '../domain/decisions.js';
import type { DoraIssue } from '../domain/dora.js';
import type { Incident } from '../domain/incidents.js';
import { pick } from '../domain/lang.js';
import { weekOf } from '../domain/team-metrics.js';
import { DocRepo } from '../store/doc-repo.js';
import { PrsRepo } from '../store/prs-repo.js';
import { buildWeekly, type FollowUp, type WeeklyReport } from './build.js';
import { followUpVerdict, kaizenProposals, measureMetric, proposalText, type KaizenInput, type KzRun } from './kaizen.js';
import { shiftWeek, weekBounds } from './week.js';

export interface ReportDeps { risk: RiskService; flow: FlowService; ci: CiService; slo: SloService; infra: InfraService; learning?: Pick<LearningService, 'summary'> }

interface StoredReport { week: string; generatedAt: Date; report: WeeklyReport; notifiedAt?: Date }

export class ReportService {
  private timer: NodeJS.Timeout | undefined;

  constructor(readonly cfg: Config, readonly store: DeckStore, readonly hub: Pick<AlertHub, 'send'>, readonly deps: ReportDeps) {}

  private get col() { return this.store.collection<Document>('deck_reports'); }
  private get tz() { return this.cfg.team.tzOffsetMin; }

  /** The Monday of the current week in team time. */
  currentWeek(now = Date.now()): string { return weekOf(now + this.tz * 60_000); }

  start(): void {
    if (this.timer || !this.cfg.report.notifyAt) return;
    this.timer = setInterval(() => void this.tick().catch(() => undefined), 60_000);
    this.timer.unref?.();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  /** On Monday, from REPORT_NOTIFY_AT on, tells the team the report of the week that just ended is ready (once per week). */
  async tick(now = Date.now()): Promise<boolean> {
    const at = this.cfg.report.notifyAt;
    if (!at || !this.store.configured) return false;
    const local = new Date(now + this.tz * 60_000);
    if (local.getUTCDay() !== 1) return false;
    if (`${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}` < at) return false;
    await this.store.connect();
    const week = shiftWeek(this.currentWeek(now), -1);
    const stored = await this.col.findOne({ week }) as StoredReport | null;
    if (stored?.notifiedAt) return false;
    const r = await this.weekly(week, now);
    const lang = this.cfg.contentLang;
    await this.hub.send(makeAlert({
      kind: 'weekly_report',
      title: pick(lang, 'Weekly report is ready', 'Relatório semanal pronto'),
      body: pick(lang, `${r.deliveries.length} deliveries, ${r.proposals.length} kaizen proposals (week of ${week}).`,
        `${r.deliveries.length} entregas, ${r.proposals.length} propostas kaizen (semana de ${week}).`),
      tag: `report:${week}`, url: deckRoute('report'),
    }));
    await this.col.updateOne({ week }, { $set: { notifiedAt: new Date(now) } });
    return true;
  }

  private async load(week: string): Promise<{ input: KaizenInput; issues: DoraIssue[]; incidents: Array<Incident & { _id?: unknown }>; decisions: Array<Decision & { _id?: unknown }> }> {
    const { start, end } = weekBounds(week, this.tz);
    const prs = new PrsRepo(this.store);
    const [metricIssues, doraIssues, runDocs, incidents, decisions] = await Promise.all([
      prs.listForMetrics(new Date(start)),
      prs.listForDora(shiftWeek(week, -1)),
      this.store.collection('deck_runs').find({ kind: 'review', startedAt: { $gte: new Date(end - 28 * 86_400_000) } }).limit(2000).toArray(),
      new DocRepo<Incident>(this.store, 'deck_incidents').list({}, { startedAt: -1 }, 2000),
      new DocRepo<Decision>(this.store, 'deck_decisions').list({}, { updatedAt: -1 }, 1000),
    ]);
    const runs: KzRun[] = (runDocs as unknown as Array<{ startedAt: Date; evalCaseId?: string; result?: { review?: { findings?: Array<{ severity: string; title: string }> } }; findingDecisions?: Array<'accepted' | 'rejected' | null> }>)
      .filter(r => !r.evalCaseId)
      .map(r => ({ startedAt: r.startedAt, findings: r.result?.review?.findings ?? [], decisions: r.findingDecisions }));
    const input: KaizenInput = {
      week, tzOffsetMin: this.tz,
      prs: metricIssues.flatMap(i => i.prs.map(p => ({ url: p.url, state: p.state, mergedAt: p.mergedAt, statusHistory: p.statusHistory }))),
      runs,
      incidents: incidents.map(i => ({
        title: i.title, services: i.services, startedAt: i.startedAt,
        alertFingerprint: (i as { alertFingerprint?: string }).alertFingerprint,
      })),
    };
    return { input, issues: doraIssues as unknown as DoraIssue[], incidents, decisions };
  }

  /** Decisions adopted from earlier weeks: today's value of their metric against the baseline (±10% = same). */
  private followups(decisions: Array<Decision & { _id?: unknown }>, input: KaizenInput): FollowUp[] {
    return decisions.filter(d => d.origin?.kind === 'kaizen' && d.origin.week < input.week).map(d => {
      const o = d.origin!;
      const current = measureMetric(o.metric, input);
      return {
        decisionId: String(d._id ?? ''), title: d.title, week: o.week, proposalId: o.proposalId, metric: o.metric,
        baseline: o.baseline, current, unit: o.unit, verdict: followUpVerdict(o.baseline, current),
      };
    });
  }

  /** Builds the week, stores it (upsert) and returns it. A finished week already stored is returned as it was generated. */
  async weekly(week: string, now = Date.now()): Promise<WeeklyReport> {
    await this.store.connect();
    if (week < this.currentWeek(now)) {
      const stored = await this.col.findOne({ week }) as StoredReport | null;
      if (stored?.report) return stored.report;
    }
    const { input, issues, incidents, decisions } = await this.load(week);
    const [risk, flow, ci, slo] = await Promise.all([this.deps.risk.summary(), this.deps.flow.summary(), this.deps.ci.summary(), this.deps.slo.summary()]);
    const learning = await this.deps.learning?.summary().catch(() => undefined);
    const report = buildWeekly({
      week, tzOffsetMin: this.tz, now, failureRe: this.cfg.dora.failureRe, prs: issues, incidents, decisions,
      risk, flow, ci, slo, proposals: kaizenProposals(input), followups: this.followups(decisions, input),
      ...(learning ? { learning } : {}),
    });
    await this.col.updateOne({ week }, { $set: { week, generatedAt: new Date(now), report } }, { upsert: true });
    return report;
  }

  /** Turns a proposal into a decision in the log (proposed, with its origin so the follow-up can measure it). */
  async adopt(proposalId: string, input: { owner: string; decideBy: string; week?: string | undefined }): Promise<{ id: string } | { error: 'not_found' | 'already_adopted' }> {
    await this.store.connect();
    const filter = input.week ? { week: input.week } : {};
    const docs = await this.col.find(filter).sort({ week: -1 }).limit(12).toArray() as unknown as StoredReport[];
    const found = docs.flatMap(d => d.report.proposals.map(p => ({ p, week: d.week }))).find(x => x.p.id === proposalId);
    if (!found) return { error: 'not_found' };
    const decisions = new DocRepo<Decision>(this.store, 'deck_decisions');
    const existing = await decisions.list({ 'origin.proposalId': proposalId } as never, { updatedAt: -1 }, 1);
    if (existing.length) return { error: 'already_adopted' };
    const { p, week } = found;
    const text = proposalText(p, this.cfg.contentLang);
    const now = new Date();
    const id = await decisions.create({
      title: text.title, kind: 'design_doc', status: 'proposed', owner: input.owner, deciders: [], decideBy: input.decideBy,
      context: text.detail, source: 'kaizen', links: [],
      origin: { kind: 'kaizen', week, proposalId: p.id, metric: p.metric, baseline: p.baseline, unit: p.unit },
      createdAt: now, updatedAt: now,
    } as Decision);
    return { id };
  }
}
