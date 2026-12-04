import { describe, expect, it } from 'vitest';
import { scoreRisk, type RiskInput, type RiskRules } from './score.js';

const rules: RiskRules = {
  criticalPaths: ['src/billing/*'], highScore: 6, mediumScore: 3, hotMinPrs: 4, newAuthorPrs: 3,
  prodBranches: [], featMapsConfigured: true,
};
const base: RiskInput = {
  additions: 5, deletions: 2, changedFiles: 2, files: ['a.ts', 'b.ts'], base: 'main', text: 'tidy up',
  hotFiles: [], incidentFiles: [], authorMergedPrs: 10,
};
const ids = (i: Partial<RiskInput>, r: Partial<RiskRules> = {}) => scoreRisk({ ...base, ...i }, { ...rules, ...r }).factors.map(f => f.id);

describe('scoreRisk', () => {
  it('is low and peer_ai for a tiny PR', () => {
    expect(scoreRisk(base, rules)).toEqual({ score: 0, level: 'low', route: 'peer_ai', factors: [] });
  });

  it('scores size bands', () => {
    const pts = (additions: number) => scoreRisk({ ...base, additions, deletions: 0 }, rules).score;
    expect([pts(5), pts(50), pts(200), pts(500), pts(2000)]).toEqual([0, 1, 2, 3, 4]);
  });

  it('scores file count', () => {
    const pts = (changedFiles: number) => scoreRisk({ ...base, changedFiles }, rules).score;
    expect([pts(10), pts(11), pts(20), pts(21)]).toEqual([0, 1, 1, 2]);
  });

  it('adds hot, incident, production and critical-path factors', () => {
    expect(ids({ hotFiles: ['a.ts'] })).toContain('hot_files');
    expect(ids({ incidentFiles: ['a.ts'] })).toContain('incident_files');
    expect(ids({ base: 'production-api' })).toContain('prod_base');
    expect(ids({ base: 'release' }, { prodBranches: ['release'] })).toContain('prod_base');
    expect(ids({ files: ['src/billing/x.ts'] })).toContain('critical_path');
    expect(ids({ files: ['src/other/x.ts'] })).not.toContain('critical_path');
  });

  it('counts distinct FEAT ids only with a feat-map configured', () => {
    expect(ids({ text: 'FEAT-A and FEAT-B' })).toContain('feats');
    expect(ids({ text: 'FEAT-A, FEAT-A again' })).not.toContain('feats');
    expect(ids({ text: 'FEAT-A and FEAT-B' }, { featMapsConfigured: false })).not.toContain('feats');
  });

  it('flags a new author, but not an unknown one', () => {
    expect(ids({ authorMergedPrs: 2 })).toContain('new_author');
    expect(ids({ authorMergedPrs: 3 })).not.toContain('new_author');
    expect(ids({ authorMergedPrs: undefined })).not.toContain('new_author');
  });

  it('routes by thresholds', () => {
    const medium = scoreRisk({ ...base, base: 'production' }, rules);
    expect(medium).toMatchObject({ score: 3, level: 'medium', route: 'peer_ai' });
    const high = scoreRisk({ ...base, base: 'production', hotFiles: ['a.ts'], incidentFiles: ['a.ts'] }, rules);
    expect(high).toMatchObject({ score: 8, level: 'high', route: 'owner' });
  });
});
