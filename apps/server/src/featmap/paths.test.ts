import { describe, expect, it } from 'vitest';
import { featuresForFiles, fileMatches, normalizePath, parseFeatureRepos, parseRepoIndex } from './paths.js';

const REPO_INDEX = `
| ID | Slug | Lang |
|----|------|------|
| REPO-CORE | \`core\` | TypeScript |
| REPO-UXVISION-WEB | \`uxvision-web\` | TypeScript |
`;

const REPOS_MD = `
# Repositórios envolvidos

| Ordem | Repo ID | Papel | Paths-chave | Proveniência |
|-------|---------|-------|-------------|--------------|
| 1 | \`REPO-CORE\` | Dono | \`source/features/AccessGroup/\`, \`source/middlewares/indiky/x.ts\`, \`indikyPermissionsMiddle.ts\`, \`core/PermissionService.ts:142-144\` | [código] |
| 2 | \`REPO-UXVISION_WEB\` | UI | \`src/repositories/AccessControlRepository.ts\` (\`path: '/auth/access-control'\`), \`src/\` | [código] |

## Fora de escopo
- \`SectionController\` (\`/auth/access-control/section\`)
`;

describe('feature paths', () => {
  const index = parseRepoIndex(REPO_INDEX);

  it('maps REPO ids to GitHub names', () => {
    expect(index.get('REPO-CORE')).toBe('core');
    expect(index.get('REPO-UXVISION-WEB')).toBe('uxvision-web');
  });

  it('reads the Repo and Paths columns; REPO_X is REPO-X', () => {
    expect(parseFeatureRepos(REPOS_MD, index)).toEqual([
      { repo: 'core', paths: ['source/features/AccessGroup/', 'source/middlewares/indiky/x.ts', 'indikyPermissionsMiddle.ts', 'core/PermissionService.ts'] },
      { repo: 'uxvision-web', paths: ['src/repositories/AccessControlRepository.ts'] },
    ]);
  });

  it('drops routes, code and one-segment folders', () => {
    expect(normalizePath('/auth/access-control')).toBeUndefined();
    expect(normalizePath("path: '/x'")).toBeUndefined();
    expect(normalizePath('src/')).toBeUndefined();
    expect(normalizePath('SectionController')).toBeUndefined();
    expect(normalizePath('src/app/**/*.tsx')).toBe('src/app/');
  });

  it('matches folders, files and bare file names', () => {
    expect(fileMatches('source/features/AccessGroup/a.ts', 'source/features/AccessGroup/')).toBe(true);
    expect(fileMatches('source/features/AccessGroupX/a.ts', 'source/features/AccessGroup/')).toBe(false);
    expect(fileMatches('source/middlewares/indiky/indikyPermissionsMiddle.ts', 'indikyPermissionsMiddle.ts')).toBe(true);
    expect(fileMatches('source/app/AccessControl/View.tsx', 'source/app/AccessControl')).toBe(true);
  });

  it('places a PR by repository and changed files', () => {
    const feats = new Map([
      ['core:FEAT-A', parseFeatureRepos(REPOS_MD, index)],
      ['core:FEAT-B', [{ repo: 'core', paths: ['source/features/Billing/'] }]],
    ]);
    expect(featuresForFiles(feats, 'AGX-Software/core', ['source/features/AccessGroup/service.ts'])).toEqual(['core:FEAT-A']);
    expect(featuresForFiles(feats, 'AGX-Software/uxvision-web', ['source/features/AccessGroup/service.ts'])).toEqual([]);
    expect(featuresForFiles(feats, 'AGX-Software/core', ['README.md'])).toEqual([]);
  });
});
