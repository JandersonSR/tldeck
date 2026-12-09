// Code paths of each feature, read from the brain's features/<FEAT>/repos.md ("Paths-chave" column),
// and the match of a PR's changed files against them. Pure functions; the registry reads the files.

/** Paths one feature owns in one repository (repo = GitHub name, see repoName). */
export interface FeaturePaths { repo: string; paths: string[] }

/** Comparable repository name: lower case, '_' as '-' (briefs write REPO-UXVISION_WEB too). */
export const repoName = (s: string): string => s.split('/').pop()!.toLowerCase().replace(/_/g, '-');

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
const ticks = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map(m => m[1]!.trim());

/** REPO-ID -> GitHub name, from repositories/_index.md (| REPO-CORE | `core` | ...). */
export function parseRepoIndex(md: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of md.split('\n')) {
    const c = cells(line);
    const slug = c[1] ? ticks(c[1])[0] : undefined;
    if (c[0] && /^REPO-[A-Z0-9_-]+$/.test(c[0]) && slug) out.set(c[0].replace(/_/g, '-'), repoName(slug));
  }
  return out;
}

/** Normalizes one table entry into a path to compare; undefined when it is not a code path. */
export function normalizePath(raw: string): string | undefined {
  let p = raw.trim().replace(/^\.\//, '').replace(/:\d[\d-]*$/, '');
  if (!p || p.startsWith('/') || /\s|[(){}'"=,]/.test(p) || /^https?:/i.test(p)) return undefined; // routes, code, prose
  const star = p.indexOf('*');
  if (star >= 0) p = p.slice(0, star);
  if (!p.includes('/') && !/\.[a-z0-9]{1,5}$/i.test(p)) return undefined; // a bare word, not a file
  // A one-segment folder ("src/", "source/") would match the whole repository.
  if (p.endsWith('/') && p.split('/').filter(Boolean).length < 2) return undefined;
  return p;
}

/** Reads the repos.md table: the "Repo" column (REPO-ID) and the "Path" column (backticked paths). */
export function parseFeatureRepos(md: string, repoIndex: Map<string, string>): FeaturePaths[] {
  const lines = md.split('\n');
  const out: FeaturePaths[] = [];
  let repoCol = -1, pathCol = -1;
  for (const line of lines) {
    if (!line.trim().startsWith('|')) { repoCol = pathCol = -1; continue; }
    const c = cells(line);
    if (repoCol < 0) {
      repoCol = c.findIndex(h => /^repo/i.test(h));
      pathCol = c.findIndex(h => /path/i.test(h));
      if (repoCol < 0 || pathCol < 0) repoCol = pathCol = -1;
      continue;
    }
    if (c.every(x => /^:?-+:?$/.test(x))) continue; // separator row
    const id = ticks(c[repoCol] ?? '')[0] ?? (c[repoCol] ?? '').trim();
    if (!/^REPO-/.test(id)) continue;
    const key = id.replace(/_/g, '-');
    const repo = repoIndex.get(key) ?? repoName(key.replace(/^REPO-/, ''));
    const paths = [...new Set(ticks(c[pathCol] ?? '').map(normalizePath).filter((p): p is string => !!p))];
    if (paths.length) out.push({ repo, paths });
  }
  return out;
}

/** True when a changed file falls under one of the feature's paths. */
export function fileMatches(file: string, path: string): boolean {
  if (path.endsWith('/')) return file.startsWith(path);
  if (!path.includes('/')) return file === path || file.endsWith(`/${path}`); // bare file name
  return file === path || file.startsWith(`${path}/`) || file.endsWith(`/${path}`);
}

/** Features (ids) whose paths in this repository cover at least one changed file. */
export function featuresForFiles(index: Map<string, FeaturePaths[]>, repo: string, files: string[]): string[] {
  const name = repoName(repo);
  const out: string[] = [];
  for (const [id, list] of index) {
    const paths = list.filter(l => l.repo === name).flatMap(l => l.paths);
    if (paths.length && files.some(f => paths.some(p => fileMatches(f, p)))) out.push(id);
  }
  return out;
}
