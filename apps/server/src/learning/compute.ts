// Learning themes score (pure). Inputs carry NO author, owner or login: the output groups by theme only.
import type { LearningSummary, LearningTheme, LearningThemeId } from '../insights/contracts.js';
import { classifyFindingTheme, classifyText, TOPICS } from './themes.js';

type When = Date | string;
const ms = (w: When): number => new Date(w).getTime();
const DAY = 86_400_000;

export interface LearningFinding { at: When; severity: string; title: string; decision?: 'accepted' | 'rejected' | null | undefined; evalCaseId?: string | undefined }
export interface LearningIncident {
  startedAt: When; severity: string; title: string;
  rootCause?: string | undefined; whatHappened?: string | undefined; wentWrong?: string | undefined;
}
export interface LearningLesson { at: When; text: string }
export interface LearningInput {
  findings: LearningFinding[]; incidents: LearningIncident[]; lessons: LearningLesson[];
  windowDays: number; minEvidence: number; now: number; lang?: 'en' | 'pt-BR';
  /** Applied to every example before it leaves this module. */
  mask?: (s: string) => string;
}

const FINDING_WEIGHT: Record<string, number> = { blocker: 5, high: 4, medium: 3, low: 2, note: 1 };
const INCIDENT_WEIGHT: Record<string, number> = { sev1: 5, sev2: 3, sev3: 2, sev4: 1 };
const LESSON_WEIGHT = 2;
const TOP = 5;
const EXAMPLES = 3;
const EXAMPLE_MAX = 140;

/** Splits a lessons text into lines or sentences. */
export function splitLessons(text: string): string[] {
  return text.split(/\r?\n+|(?<=[.!?])\s+/).map(s => s.replace(/^[\s\-*•\d.)]+/, '').trim()).filter(s => s.length >= 4);
}

interface Acc { findings: number; incidents: number; lessons: number; score: number; ex: Array<{ w: number; text: string }> }
const blank = (): Acc => ({ findings: 0, incidents: 0, lessons: 0, score: 0, ex: [] });

function accumulate(input: LearningInput, from: number, to: number): Map<LearningThemeId, Acc> {
  const m = new Map<LearningThemeId, Acc>();
  const get = (t: LearningThemeId) => { let a = m.get(t); if (!a) { a = blank(); m.set(t, a); } return a; };
  const inWin = (w: When) => { const at = ms(w); return at >= from && at < to; };

  for (const f of input.findings) {
    if (f.decision !== 'accepted' || f.evalCaseId || !inWin(f.at)) continue;
    const a = get(classifyFindingTheme(f.title));
    const w = FINDING_WEIGHT[f.severity] ?? 1;
    a.findings++; a.score += w; a.ex.push({ w, text: f.title });
  }
  for (const i of input.incidents) {
    if (!inWin(i.startedAt)) continue;
    const a = get(classifyText([i.title, i.rootCause, i.whatHappened, i.wentWrong].filter(Boolean).join(' ')));
    const w = INCIDENT_WEIGHT[i.severity] ?? 1;
    a.incidents++; a.score += w; a.ex.push({ w, text: i.title });
  }
  for (const l of input.lessons) {
    if (!inWin(l.at)) continue;
    const a = get(classifyText(l.text));
    a.lessons++; a.score += LESSON_WEIGHT;
  }
  return m;
}

export function learningThemes(input: LearningInput): LearningSummary {
  const win = input.windowDays * DAY;
  const cur = accumulate(input, input.now - win, input.now);
  const prev = accumulate(input, input.now - 2 * win, input.now - win);
  const mask = input.mask ?? ((s: string) => s);
  const topics = input.lang === 'pt-BR' ? 'pt' : 'en';

  const themes: LearningTheme[] = [];
  for (const [theme, a] of cur) {
    if (theme === 'other' || a.findings + a.incidents + a.lessons < input.minEvidence) continue;
    const before = prev.get(theme)?.score ?? 0;
    const trend: LearningTheme['trend'] = before === 0 ? 'new' : a.score > before * 1.2 ? 'up' : a.score < before * 0.8 ? 'down' : 'same';
    const examples = [...new Set(a.ex.sort((x, y) => y.w - x.w || x.text.localeCompare(y.text)).map(e => mask(e.text).slice(0, EXAMPLE_MAX)))].slice(0, EXAMPLES);
    themes.push({
      theme, score: a.score, evidence: { findings: a.findings, incidents: a.incidents, lessons: a.lessons },
      trend, examples, topics: [...TOPICS[theme][topics]],
    });
  }
  themes.sort((x, y) => y.score - x.score || x.theme.localeCompare(y.theme));
  return { windowDays: input.windowDays, themes: themes.slice(0, TOP) };
}
