import { describe, expect, it } from 'vitest';
import { buildDigest, dueDigestSlot } from './digest.js';

const TIMES = ['09:00', '13:00', '17:00'];
const BRT = -180;

describe('digest', () => {
  it('is null when nothing is open', () => {
    expect(buildDigest([], [], 'en')).toBeNull();
  });

  it('lists items and active agents', () => {
    const d = buildDigest(
      [{ kind: 'andon', agentId: 'nina', title: 'No source', detail: 'q1' }],
      [{ agentId: 'nina', runs: 3, costUsd: 0.5, up: 2, down: 1, andons: 1 }, { agentId: 'idle', runs: 0, costUsd: 0, up: 0, down: 0, andons: 0 }],
      'pt-BR',
    )!;
    expect(d.title).toContain('1');
    expect(d.body).toContain('1. [nina] No source — q1');
    expect(d.body).toContain('- nina: 3 run(s), US$ 0.50');
    expect(d.body).not.toContain('idle');
  });

  it('returns the due slot once, in the team time zone', () => {
    const at = (iso: string) => Date.parse(iso);
    // 12:05 UTC = 09:05 BRT
    expect(dueDigestSlot(at('2026-11-16T12:05:00Z'), BRT, TIMES, undefined)).toBe('2026-11-16 09:00');
    expect(dueDigestSlot(at('2026-11-16T12:05:00Z'), BRT, TIMES, '2026-11-16 09:00')).toBeNull();
    // 16:30 UTC = 13:30 BRT
    expect(dueDigestSlot(at('2026-11-16T16:30:00Z'), BRT, TIMES, '2026-11-16 09:00')).toBe('2026-11-16 13:00');
    // next day, 08:00 BRT: nothing yet
    expect(dueDigestSlot(at('2026-11-17T11:00:00Z'), BRT, TIMES, '2026-11-16 17:00')).toBeNull();
  });

  it('skips stale slots and invalid times', () => {
    expect(dueDigestSlot(Date.parse('2026-11-16T23:30:00Z'), BRT, TIMES, undefined)).toBeNull(); // 20:00 BRT, 17:00 is over 3h old
    expect(dueDigestSlot(Date.parse('2026-11-16T12:05:00Z'), BRT, ['9h', '09:00'], undefined)).toBe('2026-11-16 09:00');
    expect(dueDigestSlot(Date.parse('2026-11-16T12:05:00Z'), BRT, [], undefined)).toBeNull();
  });
});
