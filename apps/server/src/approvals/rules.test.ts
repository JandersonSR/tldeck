import { describe, expect, it } from 'vitest';
import { actionOf, expired, mergeReadyMessage, needsMessage, ownerAction } from './rules.js';

const mask = (s: string) => ({ text: s.replace(/secret/g, '***'), total: 0 });

describe('ownerAction', () => {
  it('maps one action reaction, with or without the variation selector', () => {
    expect(ownerAction(new Set(['✅']))).toBe('done');
    expect(ownerAction(new Set(['🗑️']))).toBe('dismissed');
    expect(ownerAction(new Set(['🗑']))).toBe('dismissed');
    expect(ownerAction(new Set(['⏸️']))).toBe('pause');
  });
  it('is ambiguous with more than one action and null without any', () => {
    expect(ownerAction(new Set(['✅', '⏸️']))).toBe('ambiguous');
    expect(ownerAction(new Set())).toBeNull();
  });
  it('ignores reactions outside the set', () => {
    expect(ownerAction(new Set(['👍', '🔥']))).toBeNull();
    expect(ownerAction(new Set(['👍', '✅']))).toBe('done');
    expect(actionOf('🚀')).toBeUndefined();
  });
});

describe('messages', () => {
  it('needsMessage masks, clips the detail and lists the reactions and link', () => {
    const m = needsMessage({ kind: 'andon', agentId: 'nina', title: 'a secret title', detail: 'x'.repeat(2000), link: 'https://example.com/x' }, 'en', mask);
    expect(m).toContain('*** title');
    expect(m).not.toContain('secret');
    expect(m).toContain('React: ✅ done · 🗑️ dismiss · ⏸️ pause agent');
    expect(m).toContain('<https://example.com/x>');
    expect(m.length).toBeLessThanOrEqual(1800);
  });
  it('mergeReadyMessage points to the deck and the PR, with no action', () => {
    const m = mergeReadyMessage({ url: 'https://github.com/org/api/pull/7', title: 'Fix', repo: 'org/api', number: 7 }, 'en', mask);
    expect(m).toContain('PR ready to merge: org/api#7 Fix');
    expect(m).toContain('Merging is only possible on the deck screen (Authorize merge).');
    expect(m).toContain('https://github.com/org/api/pull/7');
    expect(m).not.toContain('React');
  });
});

describe('expired', () => {
  it('compares against the ttl', () => {
    const now = Date.parse('2026-11-16T12:00:00Z');
    expect(expired({ createdAt: new Date(now - 25 * 3_600_000) }, now, 24)).toBe(true);
    expect(expired({ createdAt: new Date(now - 3_600_000) }, now, 24)).toBe(false);
  });
});
