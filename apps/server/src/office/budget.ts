// Effective budget of an agent: the lower of the card and the instance (env) limits; defaults when both are absent.
import type { Config } from '../config.js';
import type { AgentCard } from './types.js';

export const DEFAULT_MAX_RUNS_DAY = 20;
export const DEFAULT_MAX_USD_MONTH = 20;

const lowest = (a: number | undefined, b: number | undefined, fallback: number): number => {
  const v = [a, b].filter((x): x is number => typeof x === 'number');
  return v.length ? Math.min(...v) : fallback;
};

export function effectiveBudget(card: AgentCard, office: Pick<Config['office'], 'maxRunsPerAgentDay' | 'maxUsdPerAgentMonth'>): { maxRunsDay: number; maxUsdMonth: number } {
  return {
    maxRunsDay: lowest(card.budget.maxRunsDay, office.maxRunsPerAgentDay, DEFAULT_MAX_RUNS_DAY),
    maxUsdMonth: lowest(card.budget.maxUsdMonth, office.maxUsdPerAgentMonth, DEFAULT_MAX_USD_MONTH),
  };
}
