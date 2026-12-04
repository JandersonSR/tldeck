// Learning themes: grouped by theme, never by person. Reads accepted review findings, incidents and postmortem lessons.
import type { Config } from '../config.js';
import type { Incident } from '../domain/incidents.js';
import type { LearningSummary, Mask } from '../insights/contracts.js';
import { DocRepo } from '../store/doc-repo.js';
import type { DeckStore } from '../store/store.js';
import { learningThemes, splitLessons, type LearningFinding, type LearningIncident, type LearningLesson } from './compute.js';

const DAY = 86_400_000;
const LIMIT = 2000;

type RunDoc = {
  startedAt: Date; evalCaseId?: string;
  result?: { review?: { findings?: Array<{ severity: string; title: string }> } };
  findingDecisions?: Array<'accepted' | 'rejected' | null>;
};

export class LearningService {
  constructor(readonly cfg: Config, readonly store: DeckStore, readonly mask: Mask) {}

  async summary(days?: number, now = Date.now()): Promise<LearningSummary> {
    const windowDays = days ?? this.cfg.learning.windowDays;
    if (!this.store.configured) return { windowDays, themes: [] };
    await this.store.connect();
    const since = new Date(now - 2 * windowDays * DAY);
    const [runDocs, incidentDocs] = await Promise.all([
      this.store.collection('deck_runs').find(
        { kind: 'review', startedAt: { $gte: since } },
        { projection: { startedAt: 1, evalCaseId: 1, 'result.review.findings': 1, findingDecisions: 1 } },
      ).limit(LIMIT).toArray(),
      new DocRepo<Incident>(this.store, 'deck_incidents').list({ startedAt: { $gte: since } } as never, { startedAt: -1 }, LIMIT),
    ]);

    const findings: LearningFinding[] = [];
    for (const r of runDocs as unknown as RunDoc[]) {
      if (r.evalCaseId) continue;
      (r.result?.review?.findings ?? []).forEach((f, i) => {
        findings.push({ at: r.startedAt, severity: f.severity, title: f.title, decision: r.findingDecisions?.[i] ?? null });
      });
    }
    const incidents: LearningIncident[] = [];
    const lessons: LearningLesson[] = [];
    for (const i of incidentDocs) {
      const pm = i.postmortem;
      incidents.push({ startedAt: i.startedAt, severity: i.severity, title: i.title, rootCause: pm?.rootCause, whatHappened: pm?.whatHappened, wentWrong: pm?.wentWrong });
      if (pm?.lessons) for (const text of splitLessons(pm.lessons)) lessons.push({ at: i.startedAt, text });
    }

    return learningThemes({
      findings, incidents, lessons, windowDays, minEvidence: this.cfg.learning.minEvidence, now, lang: 'en',
      mask: s => this.mask(s).text,
    });
  }
}
