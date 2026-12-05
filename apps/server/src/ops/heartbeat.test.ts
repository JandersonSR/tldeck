import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Heartbeat, parseHeartbeatUrl } from './heartbeat.js';

const URL_WITH_TOKEN = 'https://push.example.com/api/push/secret-token-123';

const setup = (raw: string | undefined, results: Array<'ok' | 'fail' | 'throw'>) => {
  const warns: Array<{ obj: object; msg?: string }> = [];
  const infos: string[] = [];
  const log = { warn: (obj: object, msg?: string) => { warns.push({ obj, msg }); }, info: (_o: object, msg?: string) => { infos.push(msg ?? ''); } };
  const calls: string[] = [];
  const fetcher = (async (url: URL | string) => {
    calls.push(String(url));
    const r = results[Math.min(calls.length - 1, results.length - 1)]!;
    if (r === 'throw') throw new Error(`connect failed for ${String(url)}`);
    return { ok: r === 'ok', status: r === 'ok' ? 200 : 500 } as Response;
  }) as typeof fetch;
  return { hb: new Heartbeat(raw, 60, log, fetcher), warns, infos, calls };
};

describe('parseHeartbeatUrl', () => {
  it('accepts https only', () => {
    expect(parseHeartbeatUrl(URL_WITH_TOKEN)?.hostname).toBe('push.example.com');
    expect(parseHeartbeatUrl('http://push.example.com/x')).toBeUndefined();
    expect(parseHeartbeatUrl('ftp://push.example.com/x')).toBeUndefined();
    expect(parseHeartbeatUrl('not a url')).toBeUndefined();
    expect(parseHeartbeatUrl(undefined)).toBeUndefined();
  });
});

describe('Heartbeat', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('does nothing without a valid URL, and warns without printing it', () => {
    const off = setup(undefined, ['ok']);
    off.hb.start();
    expect(off.hb.active).toBe(false);
    expect(off.calls).toHaveLength(0);
    const bad = setup('http://insecure.example.com/token-abc', ['ok']);
    expect(bad.hb.active).toBe(false);
    expect(JSON.stringify(bad.warns)).not.toContain('token-abc');
    expect(bad.warns).toHaveLength(1);
  });

  it('beats at once and then every interval until stopped', async () => {
    const t = setup(URL_WITH_TOKEN, ['ok']);
    t.hb.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls).toEqual([URL_WITH_TOKEN]);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.calls).toHaveLength(3);
    t.hb.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.calls).toHaveLength(3);
  });

  it('warns once per failure streak, never logs the URL, and reports recovery', async () => {
    const t = setup(URL_WITH_TOKEN, ['throw', 'fail', 'fail', 'ok', 'fail']);
    for (let i = 0; i < 5; i++) await t.hb.beat();
    expect(t.warns).toHaveLength(2); // first streak (3 failures) and the later failure
    expect(t.infos).toEqual(['heartbeat recovered']);
    const logged = JSON.stringify([t.warns, t.infos]);
    expect(logged).not.toContain('secret-token-123');
    expect(logged).not.toContain('push.example.com');
  });
});
