import { describe, expect, it } from 'vitest';
import { findTraceLines, isNoLlmTraceRepo, isTracePath, matchesTracePattern, parseTracePatterns } from './no-llm-trace.js';

const patterns = parseTracePatterns('*acme*, partner-api-v3 ,');

describe('parseTracePatterns', () => {
  it('splits, trims, lowercases and drops empties', () => {
    expect(patterns).toEqual(['*acme*', 'partner-api-v3']);
    expect(parseTracePatterns(undefined)).toEqual([]);
    expect(parseTracePatterns('  ')).toEqual([]);
  });
  it('matchesTracePattern: exact without "*", anchored glob with it', () => {
    expect(matchesTracePattern('Core', 'core')).toBe(true);
    expect(matchesTracePattern('core-x', 'core')).toBe(false);
    expect(matchesTracePattern('a.b', 'a.b')).toBe(true);
    expect(matchesTracePattern('axb', 'a.b*')).toBe(false);
  });
});

describe('isNoLlmTraceRepo', () => {
  it('matches the listed names, in any form', () => {
    for (const n of ['acme-api', 'squad-dotnet-acme-x', 'Acme', 'org/acme-v2', 'C:\\reps\\acme-hooks', 'partner-api-v3', 'Partner-API-V3', 'org/partner-api-v3']) {
      expect(isNoLlmTraceRepo([n], patterns), n).toBe(true);
    }
  });
  it('does not match lookalikes, other names, undefined or an empty list', () => {
    for (const n of ['partner-api-v3-development', 'partner-api-v3-acompanhamento', 'partner-api-v3x', 'core']) {
      expect(isNoLlmTraceRepo([n], patterns), n).toBe(false);
    }
    expect(isNoLlmTraceRepo([undefined], patterns)).toBe(false);
    expect(isNoLlmTraceRepo(['acme-api'], [])).toBe(false);
  });
  it('any of several names is enough', () => {
    expect(isNoLlmTraceRepo(['core', 'C:\\reps\\acme-x'], patterns)).toBe(true);
  });
});

describe('isTracePath', () => {
  it('flags agent instruction files and folders', () => {
    for (const p of ['CLAUDE.md', 'src/AGENTS.md', '.claude/settings.json', 'a/.cursor/rules/x.mdc', 'claude.md', '.cursorrules', 'CLAUDE.local.md']) expect(isTracePath(p), p).toBe(true);
    for (const p of ['docs/claude-notes.md', 'src/agents.ts', 'src/a.ts']) expect(isTracePath(p), p).toBe(false);
  });
});

describe('findTraceLines', () => {
  const patch = [
    'diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,3 +10,5 @@',
    ' context', '+// generated with Claude', '-Claude', '+const aim = 1', '+Co-Authored-By: x', ' tail',
  ].join('\n');
  it('catches added lines with the right line numbers and ignores removed ones and substrings', () => {
    expect(findTraceLines(patch)).toEqual([
      { file: 'src/a.ts', line: 11, text: '// generated with Claude' },
      { file: 'src/a.ts', line: 13, text: 'Co-Authored-By: x' },
    ]);
  });
  it('the AI acronym is case-sensitive', () => {
    expect(findTraceLines('+++ b/x\n@@ -0,0 +1 @@\n+use AI here')).toHaveLength(1);
    expect(findTraceLines('+++ b/x\n@@ -0,0 +1 @@\n+ai = 1')).toHaveLength(0);
  });
});
