// Repos that must never carry LLM traces (NO_LLM_TRACE_REPOS): pure helpers shared by the task flow and the review text.
// A task on one of them runs in a local copy, never pushes or opens a PR, and ends as a filtered .patch.

/** Default list when NO_LLM_TRACE_REPOS is unset. Empty on purpose: no client names in versioned files (the list lives in the .env). */
export const DEFAULT_NO_LLM_TRACE = '';

/** Paths never carried into a patch of a no-LLM-trace repo (git pathspec globs, case-insensitive). */
export const TRACE_PATHSPECS = ['**/CLAUDE.md', '**/CLAUDE.local.md', '**/AGENTS.md', '**/.claude/**', '**/.cursor/**', '**/.cursorrules'];

const TRACE_FILES = new Set(['claude.md', 'claude.local.md', 'agents.md', '.cursorrules']);
const TRACE_DIRS = new Set(['.claude', '.cursor']);
const TRACE_TEXT = /\b(claude|anthropic|openai|chatgpt|copilot|co-authored-by|generated with|llm|gpt-\d)\b/i;
const TRACE_ACRONYM = /\b(AI|IA)\b/; // case-sensitive on purpose: "ai"/"ia" are ordinary substrings

/** Comma list → lowercase patterns, without empty entries. */
export function parseTracePatterns(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}

/** No "*" = exact name; with "*" = anchored glob ("*" matches anything). Case-insensitive. */
export function matchesTracePattern(name: string, pattern: string): boolean {
  const n = name.toLowerCase();
  const p = pattern.toLowerCase();
  if (!p.includes('*')) return n === p;
  const re = p.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${re}$`).test(n);
}

/** Each name is reduced to its last segment ("owner/repo", slug or folder path); any match = true. */
export function isNoLlmTraceRepo(names: Array<string | undefined>, patterns: string[]): boolean {
  if (!patterns.length) return false;
  return names.some((raw) => {
    if (!raw) return false;
    const last = raw.split(/[\\/]/).filter(Boolean).pop();
    return !!last && patterns.some(p => matchesTracePattern(last, p));
  });
}

/** Same set as TRACE_PATHSPECS, in JS. */
export function isTracePath(rel: string): boolean {
  const segs = rel.split(/[\\/]/).filter(Boolean).map(s => s.toLowerCase());
  if (!segs.length) return false;
  if (TRACE_FILES.has(segs[segs.length - 1]!)) return true;
  return segs.slice(0, -1).some(s => TRACE_DIRS.has(s));
}

/** Added lines of a unified diff that mention LLM-ish words (max 20, text cut at 120). */
export function findTraceLines(patch: string): Array<{ file: string; line: number; text: string }> {
  const out: Array<{ file: string; line: number; text: string }> = [];
  let file = '';
  let line = 0;
  for (const l of patch.split('\n')) {
    if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, '').trim(); continue; }
    if (l.startsWith('--- ')) continue;
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { line = Number(h[1]); continue; }
    if (l.startsWith('+')) {
      const text = l.slice(1);
      if ((TRACE_TEXT.test(text) || TRACE_ACRONYM.test(text)) && out.length < 20) out.push({ file, line, text: text.slice(0, 120) });
      line++;
    } else if (l.startsWith(' ')) line++;
  }
  return out;
}
