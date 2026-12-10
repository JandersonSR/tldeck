import { describe, expect, it } from 'vitest';
import { routeMessage, type RouteContext, type RouteMessage } from './router.js';
import type { AgentCard } from './types.js';

const card = (id: string, channels: string[], mention = true, prefixes: string[] = []): AgentCard => ({
  id, name: id, role: 'r', persona: {}, level: 'intern', executor: 'answer', goal: 'g',
  triggers: { channels, mention, prefixes }, tools: { builtin: [], mcp: {} },
  permissions: { write: [], propose: [], forbidden: [] }, credentials: [],
  budget: { model: 'sonnet', timeoutMin: 5 }, data: { allowedLinks: [] }, andon: [], prompt: '', file: `${id}.md`,
});

const ctx = (over: Partial<RouteContext> = {}): RouteContext => ({
  ownerId: 'owner', botUserId: 'bot',
  channels: [{ role: 'support', id: 'c1' }, { role: 'watch', id: 'c2' }],
  cards: [card('nina', ['support']), card('sentinel', ['watch'])],
  paused: new Set(), ...over,
});
const msg = (over: Partial<RouteMessage> = {}): RouteMessage => ({ authorId: 'owner', isBot: false, channelId: 'c1', text: '<@bot> how does X work?', mentions: ['bot'], ...over });

describe('routeMessage', () => {
  it('runs the agent of the channel role and strips the mention', () => {
    expect(routeMessage(msg(), ctx())).toEqual({ action: 'run', agentId: 'nina', text: 'how does X work?' });
  });

  it('ignores bots, non-owners, unknown channels and missing mentions, in that order', () => {
    expect(routeMessage(msg({ isBot: true, authorId: 'other' }), ctx())).toEqual({ action: 'ignore', reason: 'bot' });
    expect(routeMessage(msg({ authorId: 'other' }), ctx())).toEqual({ action: 'ignore', reason: 'not_owner' });
    expect(routeMessage(msg(), ctx({ ownerId: undefined }))).toEqual({ action: 'ignore', reason: 'not_owner' });
    expect(routeMessage(msg({ channelId: 'zzz' }), ctx())).toEqual({ action: 'ignore', reason: 'unknown_channel' });
    expect(routeMessage(msg({ text: 'hello', mentions: [] }), ctx())).toEqual({ action: 'ignore', reason: 'no_mention' });
  });

  it('agent:<id> token selects the agent, even without mention; unknown id is unknown_agent', () => {
    expect(routeMessage(msg({ text: 'agent:sentinel check this', mentions: [] }), ctx())).toEqual({ action: 'run', agentId: 'sentinel', text: 'check this' });
    expect(routeMessage(msg({ text: 'agent:ghost hi', mentions: [] }), ctx())).toEqual({ action: 'unknown_agent' });
  });

  it("mentioning the bot's managed role counts as mentioning the bot; other roles do not", () => {
    const roleMsg = msg({ text: '<@&r1> how does X work?', mentions: [], roleMentions: ['r1'] });
    expect(routeMessage(roleMsg, ctx({ botRoleIds: new Set(['r1']) }))).toEqual({ action: 'run', agentId: 'nina', text: 'how does X work?' });
    expect(routeMessage(roleMsg, ctx())).toEqual({ action: 'ignore', reason: 'no_mention' });
    expect(routeMessage(msg({ text: '<@&r2> hi', mentions: [], roleMentions: ['r2'] }), ctx({ botRoleIds: new Set(['r1']) }))).toEqual({ action: 'ignore', reason: 'no_mention' });
  });

  it('mention in a channel without cards is unknown_agent', () => {
    expect(routeMessage(msg({ channelId: 'c3' }), ctx({ channels: [{ role: 'misc', id: 'c3' }] }))).toEqual({ action: 'unknown_agent' });
  });

  it('several candidates are ambiguous; mention:false cards answer without mention', () => {
    const cards = [card('a', ['support']), card('b', ['support'])];
    expect(routeMessage(msg(), ctx({ cards }))).toEqual({ action: 'ambiguous', candidates: ['a', 'b'] });
    expect(routeMessage(msg({ text: 'hello', mentions: [] }), ctx({ cards: [card('a', ['support'], false)] }))).toEqual({ action: 'run', agentId: 'a', text: 'hello' });
  });

  it('repo:<name> leaves the text and comes back in the decision', () => {
    expect(routeMessage(msg({ text: '<@bot> repo:core fix the login', mentions: ['bot'] }), ctx())).toEqual({ action: 'run', agentId: 'nina', text: 'fix the login', repo: 'core' });
    expect(routeMessage(msg({ text: 'agent:nina repo:partner-api-v3-development fix it', mentions: [] }), ctx())).toEqual({
      action: 'run', agentId: 'nina', text: 'fix it', repo: 'partner-api-v3-development',
    });
  });

  it('with several cards in the channel the first word picks by prefix; else the only card without prefixes; else ambiguous', () => {
    const cards = [card('dev', ['support']), card('daily', ['support'], true, ['daily'])];
    expect(routeMessage(msg({ text: '<@bot> daily please' }), ctx({ cards }))).toEqual({ action: 'run', agentId: 'daily', text: 'daily please' });
    expect(routeMessage(msg({ text: '<@bot> fix the thing' }), ctx({ cards }))).toEqual({ action: 'run', agentId: 'dev', text: 'fix the thing' });
    expect(routeMessage(msg({ text: '<@bot> fix the thing' }), ctx({ cards: [card('a', ['support']), card('b', ['support'])] }))).toEqual({ action: 'ambiguous', candidates: ['a', 'b'] });
  });

  it('keeps the line breaks of a request (pasted dailies) and still reads the prefix on the first line', () => {
    const cards = [card('dev', ['support']), card('digest', ['support'], true, ['digest'])];
    expect(routeMessage(msg({ text: '<@bot> digest\nAna\n  Sexta:   x\n\n\n\nHoje: y' }), ctx({ cards }))).toEqual({ action: 'run', agentId: 'digest', text: 'digest\nAna\nSexta: x\n\nHoje: y' });
  });

  it('paused agent is not run', () => {
    expect(routeMessage(msg(), ctx({ paused: new Set(['nina']) }))).toEqual({ action: 'paused', agentId: 'nina' });
  });
});
