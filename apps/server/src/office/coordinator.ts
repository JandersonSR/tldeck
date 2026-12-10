// What the office tells the thread about work it handed to the deck's agents. Pure: states and texts only.
// The links are built by the code (a deck link on 127.0.0.1), so the output filter must not run on these texts.
import type { AgentRequest } from '../agents/requests-repo.js';
import type { RunDoc } from '../agents/runs-repo.js';
import { pick, type ContentLang } from '../domain/lang.js';
import { normEmoji } from '../approvals/rules.js';
import { absoluteUrl, deckRoute } from '../notify/alert-hub.js';
import { REPO_RE } from './router.js';
import type { AgentCard } from './types.js';

type Req = Pick<AgentRequest, 'status' | 'answers' | 'question'> & Partial<Pick<AgentRequest, 'error' | 'triage' | 'repoHint'>>;
type Run = Pick<RunDoc, 'kind' | 'status' | 'task'> & Partial<Pick<RunDoc, 'title' | 'result'>>;
type Mask = (s: string) => { text: string };

const MAX_MESSAGE = 1900;
const TERMINAL = new Set(['pr_opened', 'applied', 'failed', 'discarded', 'done', 'timeout', 'cancelled']);
const TASK_STATES = new Set(['awaiting_approval', 'ready', 'pr_opened', 'applied', 'failed', 'discarded']);
const REVIEW_STATES = new Set(['done', 'failed', 'timeout', 'cancelled']);
const SEVERITY_RANK = ['blocker', 'high', 'medium', 'low', 'note'];

export const runLink = (port: number, runId: string | undefined): string =>
  absoluteUrl(port, deckRoute(runId ? `runs?run=${runId}` : 'runs'))!;

/**
 * The state worth posting, or undefined to stay silent (planning, implementing and verifying are not posted).
 * One key is posted once per delegation.
 */
export function stateKeyOf(req: Req | null, run: Run | null): string | undefined {
  if (run?.kind === 'task' && run.task) {
    const phase = run.task.phase;
    return TASK_STATES.has(phase) ? phase : undefined;
  }
  // A review run only reports its end (done, failed, timeout, cancelled); while it runs the thread stays quiet.
  if (run?.kind === 'review') return REVIEW_STATES.has(run.status) ? run.status : undefined;
  if (!req) return undefined;
  if (req.status === 'needs_input') return `needs_input:${req.answers.length}`;
  if (req.status === 'failed') return 'failed';
  if (req.status === 'cancelled') return 'discarded';
  return undefined;
}

/** After a terminal state the entry stops being watched. `ready` is terminal when the human has nothing left to click. */
export function isTerminal(key: string, run: Run | null): boolean {
  if (TERMINAL.has(key)) return true;
  if (key !== 'ready') return false;
  return !!run?.task && (run.task.noLlmTrace === true || (run.task.workspace ?? 'git') !== 'git');
}

export interface RenderCtx {
  title: string;
  card: Pick<AgentCard, 'name'>;
  req: Req | null;
  run: Run | null;
  runId?: string | undefined;
  lang: ContentLang;
  port: number;
  mask: Mask;
  /** Owner reactions and thread replies are on: the texts invite them. Off: the texts point to the deck. */
  reactions: boolean;
  /** The base of the finished work is a production branch: no reaction opens the PR, only the deck. */
  prodBase?: boolean | undefined;
}

export type ChatAction = 'approve' | 'discard' | 'open_pr';
export const ACTION_REACTIONS = { approve: '✅', discard: '🗑️', open_pr: '🚀' } as const;

/**
 * What the owner picked on an office message. `kind` is the action the message offers: the plan (✅ approve, 🗑️ discard)
 * or the finished work (🚀 open the draft PR). `reacted` holds the emojis the owner set. Both plan reactions → 'ambiguous'.
 */
export function chooseAction(kind: 'approve' | 'open_pr', reacted: Iterable<string>): ChatAction | 'ambiguous' | null {
  const set = new Set([...reacted].map(normEmoji));
  if (kind === 'open_pr') return set.has(normEmoji(ACTION_REACTIONS.open_pr)) ? 'open_pr' : null;
  const yes = set.has(normEmoji(ACTION_REACTIONS.approve));
  const no = set.has(normEmoji(ACTION_REACTIONS.discard));
  if (yes && no) return 'ambiguous';
  return yes ? 'approve' : no ? 'discard' : null;
}

/** The emojis worth reading for an offered action. */
export const emojisFor = (kind: 'approve' | 'open_pr'): string[] =>
  kind === 'open_pr' ? [ACTION_REACTIONS.open_pr] : [ACTION_REACTIONS.approve, ACTION_REACTIONS.discard];

/** A thread reply of the owner: `repo:<name>` (answers "which repository?") and the rest as text. */
export function parseThreadReply(text: string): { repo?: string | undefined; text: string } {
  const repo = REPO_RE.exec(text)?.[1];
  const rest = text.replace(new RegExp(REPO_RE.source, 'gi'), ' ').replace(/[ \t]+/g, ' ').trim();
  return { repo, text: rest };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const bullets = (items: string[], n: number, each = 160) => items.slice(0, n).map(i => `- ${clip(i, each)}`);

/** First message of the thread, right after the request was handed over (`pr`: the PR of a review instead of a repo; `folder`: where docs/runbook files will be written). */
export function renderForwarded(ctx: { card: Pick<AgentCard, 'name'>; repo?: string | undefined; pr?: string | undefined; folder?: string | undefined; lang: ContentLang; port: number }): string {
  const { lang } = ctx;
  return [
    `📨 ${pick(lang, 'Forwarded to', 'Encaminhado para')} **${ctx.card.name}** · ${ctx.pr ? `PR: ${ctx.pr}` : ctx.folder ? `${pick(lang, 'folder', 'pasta')}: \`${ctx.folder}\`${ctx.repo ? ` · ${pick(lang, 'context repo (read only)', 'repo de contexto (só leitura)')}: ${ctx.repo}` : ''}` : `repo: ${ctx.repo ?? pick(lang, 'triage decides', 'a triagem decide')}`}`,
    `${pick(lang, 'Follow it in the deck', 'Acompanhe no deck')}: ${runLink(ctx.port, undefined)}`,
  ].join('\n');
}

export function renderStatus(key: string, ctx: RenderCtx): string {
  const { lang, req, run } = ctx;
  const m = (s: string) => ctx.mask(s).text;
  const t = run?.task;
  const link = runLink(ctx.port, undefined);
  const deck = `Deck: ${runLink(ctx.port, ctx.runId)}`;
  const title = m(ctx.title);
  let out: string[];

  if (key.startsWith('needs_input')) {
    out = [
      `❓ ${pick(lang, 'The triage needs you', 'A triagem precisa de você')}: ${m(req?.question ?? '')}`,
      ctx.reactions
        ? `${pick(lang, 'Answer in this thread (add repo:<name> to name the repository) or in the deck', 'Responda nesta thread (use repo:<nome> para indicar o repositório) ou no deck')}: ${link}`
        : `${pick(lang, 'Answer in the deck', 'Responda no deck')}: ${link}`,
    ];
  } else if (key === 'awaiting_approval' && t?.plan) {
    const p = t.plan;
    out = [
      `📝 **${pick(lang, 'Plan ready', 'Plano pronto')}** — ${title}`,
      clip(m(p.summary), 600),
      ...p.steps.slice(0, 8).map((s, i) => `${i + 1}. ${clip(m(s), 160)}`),
      ...(p.files.length ? [`${pick(lang, 'Files', 'Arquivos')}: ${p.files.slice(0, 10).map(f => `\`${m(f)}\``).join(', ')}`] : []),
      ...(p.risks.length ? [`${pick(lang, 'Risks', 'Riscos')}: ${p.risks.slice(0, 3).map(r => clip(m(r), 120)).join(' · ')}`] : []),
      ...(p.questions.length ? [`${pick(lang, 'Questions', 'Perguntas')}: ${p.questions.slice(0, 5).map(q => clip(m(q), 120)).join(' · ')}`] : []),
      ctx.reactions
        ? pick(lang, 'React ✅ to approve and implement · 🗑️ to discard. Your text in this thread before the ✅ becomes a note.', 'Reaja ✅ para aprovar e implementar · 🗑️ para descartar. Texto seu nesta thread antes do ✅ vira nota.')
        : pick(lang, 'Approve it in the deck.', 'Aprove no deck.'),
      deck,
    ];
  } else if (key === 'awaiting_approval') {
    out = [`📝 **${pick(lang, 'Plan ready', 'Plano pronto')}** — ${title}`, pick(lang, 'Approve it in the deck.', 'Aprove no deck.'), deck];
  } else if (key === 'ready' && t?.noLlmTrace) {
    const files = t.changedFiles ?? [];
    const sha = t.copyOf?.sha.slice(0, 7) ?? '';
    out = [
      `✅ **${pick(lang, 'Ready in a local copy', 'Pronto em cópia local')}** (${pick(lang, 'repository without LLM traces: no commit, push or PR on the official one', 'repo sem rastros de LLM: sem commit, push ou PR no oficial')}) — ${title}`,
      `${pick(lang, 'Copy', 'Cópia')}: \`${m(t.worktree)}\``,
      `Patch: \`${m(t.patchFile ?? '')}\` (${pick(lang, 'base', 'base')} \`${sha}\` ${pick(lang, 'of', 'de')} \`${m(t.copyOf?.ref ?? t.base)}\`)`,
      `${pick(lang, 'Files', 'Arquivos')} (${files.length}): ${files.slice(0, 15).map(f => `\`${m(f)}\``).join(', ')}`,
      ...(t.traceWarnings?.length ? [`⚠️ ${pick(lang, 'Possible traces in the patch', 'Possíveis rastros no patch')}: ${t.traceWarnings.slice(0, 5).map(w => `${m(w.file)}:${w.line}`).join(', ')}`] : []),
      `${pick(lang, 'Replicate the changes by hand in the official repo.', 'Replique as mudanças à mão no repo oficial.')} ${deck}`,
    ];
  } else if (key === 'ready' && t?.workspace === 'local') {
    out = [`✅ ${pick(lang, 'Ready on the local branch', 'Pronto na branch local')} \`${m(t.branch)}\` (${pick(lang, 'no remote', 'sem remote')}). ${deck}`];
  } else if (key === 'ready' && t?.workspace === 'scratch') {
    out = [`✅ ${pick(lang, 'Ready in', 'Pronto em')} \`${m(t.worktree)}\`. ${deck}`];
  } else if (key === 'ready' && t) {
    const i = t.implementation;
    out = [
      `✅ **${pick(lang, 'Implementation ready', 'Implementação pronta')}** — ${title}`,
      ...(i ? [clip(m(i.summary), 600), ...(i.changes.length ? [`${pick(lang, 'Changes', 'Mudanças')}:`, ...bullets(i.changes.map(m), 8)] : [])] : []),
      t.verify
        ? `${pick(lang, 'Verification', 'Verificação')}: \`${m(t.verify.command)}\` ${t.verify.ok ? pick(lang, 'passed', 'passou') : pick(lang, 'failed', 'falhou')}`
        : `${pick(lang, 'Verification', 'Verificação')}: ${pick(lang, 'none', 'sem verificação')}`,
      `Branch: \`${m(t.branch)}\` ← \`${m(t.base)}\``,
      ctx.prodBase
        ? pick(lang, 'Production base: open the PR in the deck.', 'Base de produção: abra o PR pelo deck.')
        : ctx.reactions
          ? pick(lang, 'React 🚀 to open the draft PR (it never merges).', 'Reaja 🚀 para abrir o PR draft (nunca faz merge).')
          : pick(lang, 'Open the draft PR in the deck.', 'Abra o PR draft no deck.'),
      deck,
    ];
  } else if (key === 'done') {
    const r = run?.result?.review;
    const heading = `🔎 **${pick(lang, 'Review ready', 'Review pronta')}** — ${run?.title ? m(run.title) : title}`;
    const count = (sev: string) => r?.findings.filter(f => f.severity === sev).length ?? 0;
    const top = r ? [...r.findings].sort((a, b) => SEVERITY_RANK.indexOf(a.severity) - SEVERITY_RANK.indexOf(b.severity)).slice(0, 3) : [];
    out = [
      heading,
      ...(r ? [
        `${pick(lang, 'Confidence', 'Confiança')} ${r.confidence}% · ${pick(lang, 'ready for production', 'pronto para produção')}: ${r.readyForProd ? pick(lang, 'YES', 'SIM') : pick(lang, 'NO', 'NÃO')}`,
        `🔴 ${count('blocker')} · 🟠 ${count('high')} · 🟡 ${count('medium')} · 🔵 ${count('low')}`,
        ...top.map(f => `- ${f.path ? `\`${m(f.path)}${f.line ? `:${f.line}` : ''}\` — ` : ''}${clip(m(f.title), 160)}`),
      ] : []),
      `${pick(lang, 'The PENDING review on GitHub is only created in the deck', 'A review PENDING no GitHub só é criada no deck')}: ${runLink(ctx.port, ctx.runId)}`,
    ];
  } else if (key === 'timeout') {
    out = [`🛑 ${pick(lang, 'Timed out', 'Tempo esgotado')}. ${deck}`];
  } else if (key === 'cancelled') {
    out = [`🛑 ${pick(lang, 'Cancelled', 'Cancelado')}. ${deck}`];
  } else if (key === 'pr_opened') {
    out = [`🔗 ${pick(lang, 'Draft PR opened', 'PR draft aberto')}: ${m(t?.prUrl ?? '')}`];
  } else if (key === 'applied') {
    out = [`📁 ${pick(lang, 'Generated in', 'Gerado em')} \`${m(t?.targetPath ?? '')}\` (${t?.appliedCount ?? 0} ${pick(lang, 'file(s)', 'arquivo(s)')}).`];
  } else if (key === 'failed') {
    const error = t?.error ?? run?.result?.error ?? req?.error ?? pick(lang, 'unknown error', 'erro desconhecido');
    out = [`🛑 ${pick(lang, 'Failed', 'Falhou')} (${run ? pick(lang, 'run', 'execução') : pick(lang, 'triage', 'triagem')}): ${clip(m(error), 300)}. ${deck}`];
  } else if (key === 'discarded') {
    out = [`🗑️ ${pick(lang, 'Discarded.', 'Descartado.')}`];
  } else {
    out = [`${key}: ${title}`];
  }
  return clip(out.join('\n'), MAX_MESSAGE);
}
