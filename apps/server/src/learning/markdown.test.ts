import { describe, expect, it } from 'vitest';
import type { LearningSummary } from '../insights/contracts.js';
import { buildWeekly, type WeeklyInput } from '../report/build.js';
import { weeklyMarkdown } from '../report/markdown.js';
import { learningMarkdown } from './markdown.js';

const summary: LearningSummary = {
  windowDays: 90,
  themes: [{ theme: 'observability', score: 9, evidence: { findings: 1, incidents: 2, lessons: 1 }, trend: 'up', examples: ['Outage'], topics: ['Structured logging and alert design'] }],
};

describe('learningMarkdown', () => {
  it('is empty without themes', () => {
    expect(learningMarkdown(undefined, 'en')).toBe('');
    expect(learningMarkdown({ windowDays: 90, themes: [] }, 'pt-BR')).toBe('');
  });

  it('lists theme, topics and evidence in each language', () => {
    expect(learningMarkdown(summary, 'en')).toContain('- Observability: Structured logging and alert design');
    const pt = learningMarkdown(summary, 'pt-BR');
    expect(pt).toContain('## Temas de estudo');
    expect(pt).toContain('Observabilidade');
    expect(pt).toContain('Nunca por pessoa');
  });

  it('shows up in the weekly markdown', () => {
    const input: WeeklyInput = {
      week: '2026-11-23', now: Date.parse('2026-12-01T10:00:00Z'), prs: [], incidents: [], decisions: [],
      risk: { open: 0, high: 0, items: [] }, flow: { wipLimit: null, overLimit: [], stale: [] },
      ci: { configured: false, workflows: 0, failureRate: null, flakyRuns: 0, p85DurationMs: null, worst: [] },
      slo: { configured: false, items: [] }, proposals: [], followups: [], learning: summary,
    };
    expect(weeklyMarkdown(buildWeekly(input), 'en')).toContain('## Learning themes');
  });
});
