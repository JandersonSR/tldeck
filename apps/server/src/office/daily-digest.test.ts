import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../sources/chat.js';
import { collectDigestInput, looksLikePastedDailies, wrapCode } from './daily-digest.js';

const msg = (id: string, authorId: string, text: string, isBot = false): ChatMessage =>
  ({ id, channelId: 'D1', authorId, authorName: 'x', isBot, text, at: '2026-11-16T10:00:00Z', url: '', mentions: [], groupMentions: [] });
const cfg = { discord: { dailyChannelId: 'D1', team: [{ id: 'u1', name: 'Ana' }] }, team: { tzOffsetMin: 0, holidays: new Set<string>() } } as never;
const NOW = Date.parse('2026-11-16T15:00:00Z');
const mask = (s: string) => ({ text: s.replace('SECRET', '***') });

describe('looksLikePastedDailies', () => {
  it('3 or more lines, or 200 or more characters', () => {
    expect(looksLikePastedDailies('digest')).toBe(false);
    expect(looksLikePastedDailies('a\nb')).toBe(false);
    expect(looksLikePastedDailies('a\nb\nc')).toBe(true);
    expect(looksLikePastedDailies('x'.repeat(200))).toBe(true);
    expect(looksLikePastedDailies('x'.repeat(199))).toBe(false);
  });
});

describe('collectDigestInput', () => {
  it('pasted text wins and the channel is not read', async () => {
    const reader = { messagesSince: async () => { throw new Error('should not read'); } };
    const out = await collectDigestInput({ text: 'Ana\nSexta: x\nHoje: y SECRET', reader, cfg, now: NOW, mask });
    expect(out).toEqual({ text: 'Ana\nSexta: x\nHoje: y ***', source: 'pasted' });
  });

  it('else the messages of the day of the daily channel, no bots, with the member name or (sem nome)', async () => {
    let since = 0;
    const reader = { messagesSince: async (_c: string, s: number) => { since = s; return [msg('1', 'u1', 'Sexta: a SECRET'), msg('2', 'u9', 'Hoje: b'), msg('3', 'bot', 'noise', true)]; } };
    const out = await collectDigestInput({ text: 'digest', reader, cfg, now: NOW, mask });
    expect(since).toBe(Date.parse('2026-11-16T00:00:00Z'));
    expect(out).toEqual({ text: '--- Ana ---\nSexta: a ***\n\n--- (sem nome) ---\nHoje: b', source: 'daily-channel' });
  });

  it('nothing pasted and nothing in the channel (or no channel): undefined', async () => {
    expect(await collectDigestInput({ text: '', reader: { messagesSince: async () => [msg('3', 'bot', 'x', true)] }, cfg, now: NOW, mask })).toBeUndefined();
    expect(await collectDigestInput({ text: '', reader: { messagesSince: async () => [] }, cfg: { ...(cfg as object), discord: { dailyChannelId: undefined, team: [] } } as never, now: NOW, mask })).toBeUndefined();
  });
});

describe('wrapCode', () => {
  it('3000 characters make 2 pieces, each with balanced fences and under 2000', () => {
    const text = Array.from({ length: 100 }, (_, i) => `- line ${i} ${'x'.repeat(20)}`).join('\n').slice(0, 3000);
    const parts = wrapCode(text);
    expect(parts).toHaveLength(2);
    for (const p of parts) {
      expect(p.startsWith('```md\n')).toBe(true);
      expect(p.endsWith('\n```')).toBe(true);
      expect(p.match(/```/g)).toHaveLength(2);
      expect(p.length).toBeLessThanOrEqual(1900);
    }
  });

  it('a fence inside the text cannot break the block', () => {
    expect(wrapCode('a ```b``` c')).toEqual(["```md\na '''b''' c\n```"]);
  });
});
