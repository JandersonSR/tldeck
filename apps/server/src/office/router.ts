// Deterministic routing of a chat message to an agent. Only the owner commands the office; no model involved.
import type { AgentCard } from './types.js';

export interface RouteMessage {
  authorId: string;
  isBot: boolean;
  channelId: string;
  text: string;
  /** User ids mentioned. */
  mentions: string[];
  /** Role ids mentioned (Discord gives each bot a managed role with its name; @-ing it often picks the role). */
  roleMentions?: string[] | undefined;
}

export interface RouteContext {
  ownerId: string | undefined;
  botUserId: string;
  /** The bot's own managed role(s): mentioning one counts as mentioning the bot. */
  botRoleIds?: ReadonlySet<string> | undefined;
  channels: Array<{ role: string; id: string }>;
  cards: AgentCard[];
  paused: ReadonlySet<string>;
}

export type RouteDecision =
  | { action: 'ignore'; reason: 'bot' | 'not_owner' | 'no_mention' | 'unknown_channel' }
  | { action: 'ambiguous'; candidates: string[] }
  | { action: 'unknown_agent' }
  | { action: 'paused'; agentId: string }
  | { action: 'run'; agentId: string; text: string; repo?: string };

const TOKEN_RE = /(?:^|\s)agent:([a-z0-9][a-z0-9-]*)\b/i;
export const REPO_RE =/(?:^|\s)repo:([\w.-]+(?:\/[\w.-]+)?)(?=\s|$)/i;

export function routeMessage(msg: RouteMessage, ctx: RouteContext): RouteDecision {
  if (msg.isBot) return { action: 'ignore', reason: 'bot' };
  if (!ctx.ownerId || msg.authorId !== ctx.ownerId) return { action: 'ignore', reason: 'not_owner' };
  const roles = ctx.channels.filter(c => c.id === msg.channelId).map(c => c.role);
  if (!roles.length) return { action: 'ignore', reason: 'unknown_channel' };

  const roles_ = [...(ctx.botRoleIds ?? [])].map(r => r.replace(/\W/g, '')).filter(Boolean);
  const mentionRe = new RegExp(`<@!?${ctx.botUserId.replace(/\W/g, '')}>${roles_.length ? `|<@&(?:${roles_.join('|')})>` : ''}`, 'g');
  const mentioned = msg.mentions.includes(ctx.botUserId) || (msg.roleMentions ?? []).some(r => ctx.botRoleIds?.has(r))
    || new RegExp(mentionRe.source).test(msg.text);
  const token = TOKEN_RE.exec(msg.text);
  const clean = (t: string) => t.replace(mentionRe, ' ').replace(new RegExp(TOKEN_RE.source, 'gi'), ' ').replace(new RegExp(REPO_RE.source, 'gi'), ' ')
    // Line breaks stay: a digest request carries pasted dailies, one per line.
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const repo = REPO_RE.exec(msg.text)?.[1];

  const done = (agentId: string): RouteDecision =>
    ctx.paused.has(agentId) ? { action: 'paused', agentId } : { action: 'run', agentId, text: clean(msg.text), ...(repo ? { repo } : {}) };

  if (token) {
    const id = token[1]!.toLowerCase();
    return ctx.cards.some(c => c.id === id) ? done(id) : { action: 'unknown_agent' };
  }

  const inChannel = ctx.cards.filter(c => c.triggers.channels.some(r => roles.includes(r)));
  if (!inChannel.length) return mentioned ? { action: 'unknown_agent' } : { action: 'ignore', reason: 'no_mention' };
  const eligible = inChannel.filter(c => !c.triggers.mention || mentioned);
  if (!eligible.length) return { action: 'ignore', reason: 'no_mention' };
  if (eligible.length > 1) {
    // Several cards share the channel: the first word picks one (`daily ...`); else the only card without prefixes is the default.
    const first = clean(msg.text).split(/\s/)[0]?.toLowerCase() ?? '';
    const byPrefix = eligible.filter(c => c.triggers.prefixes.includes(first));
    if (byPrefix.length === 1) return done(byPrefix[0]!.id);
    const noPrefix = eligible.filter(c => !c.triggers.prefixes.length);
    if (noPrefix.length === 1) return done(noPrefix[0]!.id);
    return { action: 'ambiguous', candidates: eligible.map(c => c.id) };
  }
  return done(eligible[0]!.id);
}
