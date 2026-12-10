import { describe, expect, it } from 'vitest';
import type { RunDoc } from '../agents/runs-repo.js';
import { chooseAction, isTerminal, parseThreadReply, renderForwarded, renderStatus, runLink, stateKeyOf, type RenderCtx } from './coordinator.js';

const task = (t: Record<string, unknown>): Pick<RunDoc, 'kind' | 'status' | 'task'> =>
  ({ kind: 'task', status: 'running', task: { issueTitle: 'x', repo: 'o/r', repoPath: '/r', worktree: '/wt/r-1', branch: 'agent/1-x', base: 'origin/main', ...t } } as never);
const req = (status: string, over: Record<string, unknown> = {}) => ({ status, answers: [] as string[], ...over }) as never;
const base = (over: Partial<RenderCtx>): RenderCtx => ({
  title: 'Fix login', card: { name: 'Dev' }, req: null, run: null, runId: 'ab12', lang: 'en', port: 4000, mask: s => ({ text: s }), reactions: false, ...over,
});
const PLAN = { summary: 'S'.repeat(900), steps: Array.from({ length: 12 }, (_, i) => `step ${i}`), files: ['a.ts'], tests: [], risks: ['r1'], questions: ['q1'] };
const IMPL = { summary: 'Done', changes: ['c1', 'c2'], testsRun: [], testsPassed: true, followUps: [] };

describe('stateKeyOf', () => {
  it('maps request and run states; progress phases stay silent', () => {
    expect(stateKeyOf(req('needs_input', { answers: ['a', 'b'] }), null)).toBe('needs_input:2');
    expect(stateKeyOf(req('failed'), null)).toBe('failed');
    expect(stateKeyOf(req('cancelled'), null)).toBe('discarded');
    expect(stateKeyOf(req('triaging'), null)).toBeUndefined();
    expect(stateKeyOf(req('queued'), null)).toBeUndefined();
    expect(stateKeyOf(null, null)).toBeUndefined();
    for (const p of ['awaiting_approval', 'ready', 'pr_opened', 'applied', 'failed', 'discarded']) expect(stateKeyOf(req('dispatched'), task({ phase: p }))).toBe(p);
    for (const p of ['planning', 'implementing', 'verifying']) expect(stateKeyOf(req('dispatched'), task({ phase: p }))).toBeUndefined();
  });

  it('isTerminal: ready ends only when there is nothing left to click', () => {
    expect(isTerminal('pr_opened', null)).toBe(true);
    expect(isTerminal('failed', null)).toBe(true);
    expect(isTerminal('awaiting_approval', task({ phase: 'awaiting_approval' }))).toBe(false);
    expect(isTerminal('needs_input:0', null)).toBe(false);
    expect(isTerminal('ready', task({ phase: 'ready', workspace: 'git' }))).toBe(false);
    expect(isTerminal('ready', task({ phase: 'ready', workspace: 'git', noLlmTrace: true }))).toBe(true);
    expect(isTerminal('ready', task({ phase: 'ready', workspace: 'scratch' }))).toBe(true);
  });
});

describe('renderStatus', () => {
  it('forwarded, in both languages', () => {
    expect(renderForwarded({ card: { name: 'Dev' }, repo: 'core', lang: 'en', port: 4000 })).toBe('📨 Forwarded to **Dev** · repo: core\nFollow it in the deck: http://127.0.0.1:4000/#/runs');
    expect(renderForwarded({ card: { name: 'Dev' }, lang: 'pt-BR', port: 4000 })).toContain('Encaminhado para **Dev** · repo: a triagem decide');
    expect(runLink(4000, 'ab')).toBe('http://127.0.0.1:4000/#/runs?run=ab');
  });

  it('forwarded docs/runbook names the private folder and the read-only context repo', () => {
    const out = renderForwarded({ card: { name: 'Docs' }, repo: 'core', folder: '/priv/out/docs/x', lang: 'pt-BR', port: 4000 });
    expect(out).toContain('pasta: `/priv/out/docs/x`');
    expect(out).toContain('repo de contexto (só leitura): core');
    expect(out).not.toContain('a triagem decide');
  });

  it('applied (docs/runbook) gives the folder path and the count, nothing else of the files', () => {
    const out = renderStatus('applied', base({ lang: 'pt-BR', run: task({ phase: 'applied', targetPath: '/priv/out/runbooks/x', appliedCount: 2 }) }));
    expect(out).toBe('📁 Gerado em `/priv/out/runbooks/x` (2 arquivo(s)).');
  });

  it('needs_input points to the deck', () => {
    const en = renderStatus('needs_input:0', base({ req: req('needs_input', { question: 'Which repository?' }) }));
    expect(en).toBe('❓ The triage needs you: Which repository?\nAnswer in the deck: http://127.0.0.1:4000/#/runs');
    expect(renderStatus('needs_input:0', base({ lang: 'pt-BR', req: req('needs_input', { question: 'Qual repo?' }) }))).toContain('A triagem precisa de você: Qual repo?');
  });

  it('plan ready: capped sections, approval in the deck', () => {
    const run = task({ phase: 'awaiting_approval', plan: PLAN });
    const en = renderStatus('awaiting_approval', base({ run }));
    expect(en).toContain('📝 **Plan ready** — Fix login');
    expect(en).toContain('8. step 7');
    expect(en).not.toContain('9. step 8');
    expect(en).toContain('Files: `a.ts`');
    expect(en).toContain('Approve it in the deck.');
    expect(en).toContain('Deck: http://127.0.0.1:4000/#/runs?run=ab12');
    expect(en.length).toBeLessThanOrEqual(1900);
    expect(renderStatus('awaiting_approval', base({ run, lang: 'pt-BR' }))).toContain('Plano pronto');
    expect(renderStatus('awaiting_approval', base({ run, reactions: true }))).toContain('React ✅');
  });

  it('ready (git) names branch, verification and the draft PR step; local and scratch variants', () => {
    const run = task({ phase: 'ready', workspace: 'git', implementation: IMPL, verify: { command: 'npm test', ok: true, code: 0, output: '', durationMs: 1 } });
    const en = renderStatus('ready', base({ run }));
    expect(en).toContain('✅ **Implementation ready** — Fix login');
    expect(en).toContain('Verification: `npm test` passed');
    expect(en).toContain('Branch: `agent/1-x` ← `origin/main`');
    expect(en).toContain('Open the draft PR in the deck.');
    expect(renderStatus('ready', base({ run, lang: 'pt-BR' }))).toContain('Verificação: `npm test` passou');
    expect(renderStatus('ready', base({ run: task({ phase: 'ready', workspace: 'git', implementation: IMPL }) }))).toContain('Verification: none');
    expect(renderStatus('ready', base({ run: task({ phase: 'ready', workspace: 'local' }) }))).toContain('Ready on the local branch `agent/1-x` (no remote)');
    expect(renderStatus('ready', base({ run: task({ phase: 'ready', workspace: 'scratch' }) }))).toContain('Ready in `/wt/r-1`');
  });

  it('ready (no LLM trace): copy, patch and traces; no mention of a PR draft', () => {
    const run = task({
      phase: 'ready', workspace: 'scratch', noLlmTrace: true, patchFile: '/wt/r-1.patch', changedFiles: ['a.ts', 'b.ts'],
      copyOf: { repoPath: '/r', ref: 'origin/main', sha: 'abcdef1234567' }, traceWarnings: [{ file: 'a.ts', line: 3, text: 'x' }],
    });
    const en = renderStatus('ready', base({ run }));
    expect(en).toContain('Ready in a local copy');
    expect(en).toContain('Copy: `/wt/r-1`');
    expect(en).toContain('Patch: `/wt/r-1.patch` (base `abcdef1` of `origin/main`)');
    expect(en).toContain('Files (2): `a.ts`, `b.ts`');
    expect(en).toContain('⚠️ Possible traces in the patch: a.ts:3');
    expect(en).not.toMatch(/PR draft|draft PR/i);
    expect(renderStatus('ready', base({ run, lang: 'pt-BR' }))).toContain('Replique as mudanças à mão no repo oficial.');
  });

  it('pr_opened, applied, failed, discarded', () => {
    expect(renderStatus('pr_opened', base({ run: task({ phase: 'pr_opened', prUrl: 'https://github.com/o/r/pull/9' }) }))).toBe('🔗 Draft PR opened: https://github.com/o/r/pull/9');
    expect(renderStatus('applied', base({ run: task({ phase: 'applied', targetPath: '/out', appliedCount: 3 }) }))).toBe('📁 Generated in `/out` (3 file(s)).');
    expect(renderStatus('failed', base({ run: task({ phase: 'failed', error: 'boom' }) }))).toBe('🛑 Failed (run): boom. Deck: http://127.0.0.1:4000/#/runs?run=ab12');
    expect(renderStatus('failed', base({ runId: undefined, req: req('failed', { error: 'no repo' }), lang: 'pt-BR' }))).toBe('🛑 Falhou (triagem): no repo. Deck: http://127.0.0.1:4000/#/runs');
    expect(renderStatus('discarded', base({ lang: 'pt-BR' }))).toBe('🗑️ Descartado.');
  });

  it('masks what comes from the run and never passes 1900 characters', () => {
    const mask = (s: string) => ({ text: s.replace(/SECRET/g, '***') });
    const run = task({ phase: 'failed', error: `SECRET ${'e'.repeat(2500)}` });
    const out = renderStatus('failed', base({ run, mask }));
    expect(out).not.toContain('SECRET');
    expect(out.length).toBeLessThanOrEqual(1900);
    const big = task({ phase: 'ready', workspace: 'git', implementation: { ...IMPL, summary: 'x'.repeat(5000), changes: Array(50).fill('y'.repeat(500)) } });
    expect(renderStatus('ready', base({ run: big })).length).toBeLessThanOrEqual(1900);
  });
});

describe('review runs', () => {
  const review = (status: string, extra: Record<string, unknown> = {}) => ({ kind: 'review', status, title: 'repo#7', ...extra }) as never;
  const RESULT = { review: { verdict: 'comment', readyForProd: true, confidence: 91, summary: 's', risks: [], blockers: [], findings: [
    { severity: 'note', title: 'n1', body: 'b' }, { severity: 'low', title: 'l1', body: 'b' }, { severity: 'high', path: 'a.ts', line: 9, title: 'h1', body: 'b' },
    { severity: 'blocker', path: 'b.ts', title: 'b1', body: 'b' }, { severity: 'medium', title: 'm1', body: 'b' },
  ] } };

  it('only the end of the run is a state; terminal states end the watch', () => {
    expect(stateKeyOf(null, review('running'))).toBeUndefined();
    for (const s of ['done', 'failed', 'timeout', 'cancelled']) { expect(stateKeyOf(null, review(s))).toBe(s); expect(isTerminal(s, review(s))).toBe(true); }
  });

  it('done: confidence, verdict, counts by severity, top 3 by severity and the deck link (EN and PT)', () => {
    const run = review('done', { result: RESULT });
    const en = renderStatus('done', base({ run }));
    expect(en).toBe([
      '🔎 **Review ready** — repo#7',
      'Confidence 91% · ready for production: YES',
      '🔴 1 · 🟠 1 · 🟡 1 · 🔵 1',
      '- `b.ts` — b1', '- `a.ts:9` — h1', '- m1',
      'The PENDING review on GitHub is only created in the deck: http://127.0.0.1:4000/#/runs?run=ab12',
    ].join('\n'));
    const pt = renderStatus('done', base({ run, lang: 'pt-BR' }));
    expect(pt).toContain('🔎 **Review pronta** — repo#7');
    expect(pt).toContain('Confiança 91% · pronto para produção: SIM');
    expect(pt).toContain('A review PENDING no GitHub só é criada no deck');
    expect(renderStatus('done', base({ run: review('done', { result: { review: { ...RESULT.review, readyForProd: false } } }) }))).toContain('ready for production: NO');
  });

  it('failed, timeout and cancelled name the cause and the deck', () => {
    expect(renderStatus('failed', base({ run: review('failed', { result: { error: 'gh missing' } }) }))).toBe('🛑 Failed (run): gh missing. Deck: http://127.0.0.1:4000/#/runs?run=ab12');
    expect(renderStatus('timeout', base({ run: review('timeout') }))).toBe('🛑 Timed out. Deck: http://127.0.0.1:4000/#/runs?run=ab12');
    expect(renderStatus('cancelled', base({ run: review('cancelled'), lang: 'pt-BR' }))).toBe('🛑 Cancelado. Deck: http://127.0.0.1:4000/#/runs?run=ab12');
  });

  it('a forwarded review shows the PR instead of a repo', () => {
    expect(renderForwarded({ card: { name: 'Revisor' }, pr: 'https://github.com/o/r/pull/7', lang: 'en', port: 4000 })).toBe('📨 Forwarded to **Revisor** · PR: https://github.com/o/r/pull/7\nFollow it in the deck: http://127.0.0.1:4000/#/runs');
  });
});

describe('owner reactions and thread replies', () => {
  it('chooseAction: the plan offers ✅ and 🗑️, finished work offers 🚀; the variation selector does not matter', () => {
    expect(chooseAction('approve', [])).toBeNull();
    expect(chooseAction('approve', ['✅'])).toBe('approve');
    expect(chooseAction('approve', ['🗑'])).toBe('discard');
    expect(chooseAction('approve', ['🗑️'])).toBe('discard');
    expect(chooseAction('approve', ['✅', '🗑️'])).toBe('ambiguous');
    expect(chooseAction('approve', ['🚀'])).toBeNull();
    expect(chooseAction('open_pr', ['🚀'])).toBe('open_pr');
    expect(chooseAction('open_pr', ['✅'])).toBeNull();
  });

  it('parseThreadReply takes the repo: token out of the text', () => {
    expect(parseThreadReply('repo:x outra coisa')).toEqual({ repo: 'x', text: 'outra coisa' });
    expect(parseThreadReply('use REPO:org/api please')).toEqual({ repo: 'org/api', text: 'use please' });
    expect(parseThreadReply('só texto')).toEqual({ repo: undefined, text: 'só texto' });
  });

  it('texts invite the reactions when on, never on a production base, and point to the deck when off', () => {
    const run = task({ phase: 'ready', workspace: 'git', implementation: IMPL });
    expect(renderStatus('ready', base({ run, reactions: true }))).toContain('React 🚀 to open the draft PR (it never merges).');
    expect(renderStatus('ready', base({ run, reactions: true, prodBase: true }))).toContain('Production base: open the PR in the deck.');
    expect(renderStatus('ready', base({ run, reactions: true, prodBase: true, lang: 'pt-BR' }))).toContain('Base de produção: abra o PR pelo deck.');
    expect(renderStatus('ready', base({ run }))).toContain('Open the draft PR in the deck.');
    expect(renderStatus('needs_input:0', base({ req: req('needs_input', { question: 'Which?' }), reactions: true }))).toContain('Answer in this thread');
    expect(renderStatus('needs_input:0', base({ req: req('needs_input', { question: 'Which?' }), reactions: true, lang: 'pt-BR' }))).toContain('Responda nesta thread');
    expect(renderStatus('needs_input:0', base({ req: req('needs_input', { question: 'Which?' }) }))).toContain('Answer in the deck');
  });
});
