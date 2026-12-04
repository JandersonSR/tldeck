// AI cost by month (pure): deck runs plus the office ledger. Only by kind, never by person or agent.
import { monthKey } from './budget.js';

export type AiKind = 'review' | 'task' | 'eval' | 'office';
export type AiByKind = Record<AiKind, number>;

export interface AiRun { kind?: string; startedAt?: Date | string; evalCaseId?: string; usage?: { costUsd?: number } }
export interface AiLedger { createdAt?: Date | string; costUsd?: number; status?: string }

const empty = (): AiByKind => ({ review: 0, task: 0, eval: 0, office: 0 });
const ms = (d: Date | string | undefined): number => (d === undefined ? NaN : new Date(d).getTime());
const cost = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);

export function aiByMonth(runs: AiRun[], ledger: AiLedger[], tzOffsetMin: number): Map<string, AiByKind> {
  const out = new Map<string, AiByKind>();
  const bucket = (t: number) => {
    const k = monthKey(t, tzOffsetMin);
    let b = out.get(k);
    if (!b) { b = empty(); out.set(k, b); }
    return b;
  };
  for (const r of runs) {
    const t = ms(r.startedAt);
    if (!Number.isFinite(t)) continue;
    const c = cost(r.usage?.costUsd);
    if (!c) continue;
    bucket(t)[r.evalCaseId ? 'eval' : r.kind === 'task' ? 'task' : 'review'] += c;
  }
  for (const l of ledger) {
    if (l.status === 'refused' || l.status === 'queued') continue; // never ran
    const t = ms(l.createdAt);
    if (!Number.isFinite(t)) continue;
    const c = cost(l.costUsd);
    if (c) bucket(t).office += c;
  }
  return out;
}

export const sumKinds = (b: AiByKind | undefined): number => (b ? b.review + b.task + b.eval + b.office : 0);
export const zeroKinds = empty;
