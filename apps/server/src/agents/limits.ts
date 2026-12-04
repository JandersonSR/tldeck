// Cost limits: concurrent runs and runs per day (team time zone).

export interface LimitState { running: number; maxConcurrent: number; today: number; maxDaily: number }

export function startOfLocalDay(now: number, tzOffsetMin: number): Date {
  const local = new Date(now + tzOffsetMin * 60_000);
  const startLocalUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(startLocalUtc - tzOffsetMin * 60_000);
}

/** First instant of the current month in the team time zone. */
export function startOfLocalMonth(now: number, tzOffsetMin: number): Date {
  const local = new Date(now + tzOffsetMin * 60_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - tzOffsetMin * 60_000);
}

export interface AgentBudgetState { agentId: string; runsToday: number; maxRunsDay: number; usdMonth: number; maxUsdMonth: number }

/** Reason to refuse a run of an office agent (own daily and monthly budget), or null if it can run. */
export function agentBudgetReason(s: AgentBudgetState): string | null {
  if (s.runsToday >= s.maxRunsDay) return `agent ${s.agentId}: daily limit of ${s.maxRunsDay} runs reached`;
  if (s.usdMonth >= s.maxUsdMonth) return `agent ${s.agentId}: monthly budget of US$ ${s.maxUsdMonth} reached`;
  return null;
}

/** Reason to refuse a new run, or null if it can run. */
export function limitReason(s: LimitState): string | null {
  if (s.running >= s.maxConcurrent) return `limit of ${s.maxConcurrent} concurrent runs reached (MAX_CONCURRENT_SESSIONS)`;
  if (s.today >= s.maxDaily) return `daily limit of ${s.maxDaily} runs reached (MAX_DAILY_RUNS)`;
  return null;
}
