// Phone approvals, pure rules: which reaction means what, the texts posted on the channel and the expiry.
// Only safe actions exist (resolve/dismiss a Needs you item, pause an agent). Merging is never an action.
import type { ContentLang } from '../domain/lang.js';
import { pick } from '../domain/lang.js';
import type { Mask } from '../insights/contracts.js';

export type ApprovalAction = 'done' | 'dismissed' | 'pause';

/** Reaction -> action. Keys are stored without the variation selector (see `normEmoji`). */
export const ACTIONS: Readonly<Record<string, ApprovalAction>> = { '✅': 'done', '🗑': 'dismissed', '⏸': 'pause' };
/** Emojis the bot adds to a Needs message, in this order. */
export const ACTION_EMOJIS = ['✅', '🗑️', '⏸️'] as const;

export const normEmoji = (e: string): string => e.replace(/️/g, '');
export const actionOf = (emoji: string): ApprovalAction | undefined => ACTIONS[normEmoji(emoji)];

/** The action the owner picked, 'ambiguous' when more than one action reaction is set, null when none. */
export function ownerAction(reactedByOwner: Set<string>): ApprovalAction | 'ambiguous' | null {
  const acts = new Set<ApprovalAction>();
  for (const e of reactedByOwner) { const a = actionOf(e); if (a) acts.add(a); }
  if (acts.size === 0) return null;
  if (acts.size > 1) return 'ambiguous';
  return [...acts][0]!;
}

export interface NeedsLike { kind: string; agentId: string; title: string; detail: string; link: string }
const MAX = 1800;
const clip = (s: string, n = MAX) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const httpLink = (u: string) => (/^https?:\/\//.test(u) ? u : '');

export function needsMessage(item: NeedsLike, lang: ContentLang, mask: Mask): string {
  const m = (s: string) => mask(s).text;
  const lines = [
    `**${pick(lang, 'Needs you', 'Precisa de você')}** (${m(item.kind)}) · ${m(item.agentId)}`,
    m(item.title),
    ...(item.detail ? [m(item.detail.slice(0, 300))] : []),
    pick(lang, 'React: ✅ done · 🗑️ dismiss · ⏸️ pause agent', 'Reaja: ✅ resolvido · 🗑️ descartar · ⏸️ pausar agente'),
    ...(httpLink(item.link) ? [`<${httpLink(item.link)}>`] : []),
  ];
  return clip(lines.join('\n'));
}

export interface MergeLike { url: string; title: string; repo: string; number: number }

/** A notice only: no reactions are added and none is ever read. */
export function mergeReadyMessage(c: MergeLike, lang: ContentLang, mask: Mask): string {
  return clip([
    `${pick(lang, 'PR ready to merge', 'PR pronto para merge')}: ${mask(`${c.repo}#${c.number}`).text} ${mask(c.title).text}`,
    pick(lang, 'Merging is only possible on the deck screen (Authorize merge).', 'O merge só é possível na tela do deck (Autorizar merge).'),
    `<${c.url}>`,
  ].join('\n'));
}

export function expired(doc: { createdAt: Date | string | number }, now: number, ttlHours: number): boolean {
  return now - new Date(doc.createdAt).getTime() >= ttlHours * 3_600_000;
}
