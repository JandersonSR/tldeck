import { describe, expect, it } from 'vitest';
import { mergeServiceRepos, parseCatalog } from './file.js';

const svc = (over: Record<string, unknown>) => ({ id: 'api', name: 'API', repos: ['org/api'], owner: { team: 'platform' }, ...over });
const file = (...services: unknown[]) => JSON.stringify({ services });

describe('parseCatalog', () => {
  it('accepts a valid catalog and applies defaults', () => {
    const r = parseCatalog(file(svc({}), svc({ id: 'web', name: 'Web', repos: ['org/web'], dependsOn: ['api'], tier: 1, runbook: 'https://runbooks.example.com/web' })));
    expect(r.error).toBeUndefined();
    expect(r.warnings).toEqual([]);
    expect(r.catalog?.services[0]).toMatchObject({ id: 'api', tier: 3, dependsOn: [], aliases: [], slos: [] });
    expect(r.catalog?.services[1]?.runbook).toBe('https://runbooks.example.com/web');
  });

  it('rejects a duplicate id', () => {
    const r = parseCatalog(file(svc({}), svc({})));
    expect(r.error).toContain('duplicate id');
    expect(r.catalog).toBeUndefined();
  });

  it('rejects an unknown dependsOn', () => {
    expect(parseCatalog(file(svc({ dependsOn: ['ghost'] }))).error).toContain('unknown service');
  });

  it('turns a dependsOn cycle into a warning', () => {
    const r = parseCatalog(file(svc({ dependsOn: ['web'] }), svc({ id: 'web', name: 'Web', repos: ['org/web'], dependsOn: ['api'] })));
    expect(r.error).toBeUndefined();
    expect(r.warnings.some(w => w.includes('cycle'))).toBe(true);
  });

  it('warns about a repo listed in two services', () => {
    const r = parseCatalog(file(svc({}), svc({ id: 'web', name: 'Web' })));
    expect(r.warnings.some(w => w.includes('org/api'))).toBe(true);
  });

  it('rejects an extra key (strict) without echoing the content', () => {
    const r = parseCatalog(file(svc({ owner: { team: 'platform', secretNote: 'do-not-echo' } })));
    expect(r.error).toBeDefined();
    expect(r.error).not.toContain('do-not-echo');
  });
});

describe('mergeServiceRepos', () => {
  it('unions catalog and env repos, mapping aliases to the same service', () => {
    const out = mergeServiceRepos(
      [{ id: 'api', aliases: ['backend'], repos: ['org/api'] }],
      [{ service: 'Backend', repos: ['org/api', 'org/api-jobs'] }, { service: 'legacy', repos: ['org/legacy'] }],
    );
    expect(out).toEqual([
      { service: 'api', repos: ['org/api', 'org/api-jobs'] },
      { service: 'legacy', repos: ['org/legacy'] },
    ]);
  });
});
