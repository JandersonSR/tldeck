import { describe, expect, it } from 'vitest';
import { classifyFindingTheme, classifyText, fromFindingCategory, TOPICS } from './themes.js';

describe('classifyText', () => {
  it.each([
    ['Missing alert on queue depth', 'observability'],
    ['Faltou monitoramento do job', 'observability'],
    ['Rollback of the release failed', 'deploy-release'],
    ['Backfill caused data loss', 'data-migrations'],
    ['Falta índice na tabela', 'data-migrations'],
    ['Expired certificate on the gateway', 'config-infra'],
    ['Disco cheio no servidor', 'config-infra'],
    ['Upgrade of a vulnerable library', 'dependencies'],
    ['Token leaked in logs', 'security'],
    ['Nothing in particular', 'other'],
  ])('%s -> %s', (text, theme) => { expect(classifyText(text)).toBe(theme); });

  it('maps finding categories to the theme of the same id', () => {
    expect(fromFindingCategory('tests')).toBe('tests');
    expect(classifyFindingTheme('Missing unit tests for the parser')).toBe('tests');
    expect(classifyFindingTheme('Add a feature flag for the rollout')).toBe('deploy-release');
  });

  it('has PT and EN topics for every theme but other', () => {
    for (const [id, v] of Object.entries(TOPICS)) {
      if (id !== 'other') { expect(v.en.length).toBeGreaterThan(0); expect(v.pt.length).toBe(v.en.length); }
    }
  });
});
