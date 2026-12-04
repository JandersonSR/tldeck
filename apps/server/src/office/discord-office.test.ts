import { describe, expect, it } from 'vitest';
import { OfficeDiscord, OfficeWriteDenied } from './discord-office.js';

interface Call { url: string; method: string; body: Record<string, unknown> | undefined; auth: string | undefined }

function fake(responses: Array<{ status?: number; json?: unknown }> = []) {
  const calls: Call[] = [];
  let i = 0;
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: (init.headers as Record<string, string>).Authorization,
    });
    const r = responses[i++] ?? { json: { id: '999' } };
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

const HOOK = 'https://discord.com/api/webhooks/123456/abc-DEF_ghi';

describe('OfficeDiscord', () => {
  it('denies writes to channels that are not allowed', async () => {
    const { calls, fetcher } = fake();
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    await expect(d.send('2', 'hi')).rejects.toBeInstanceOf(OfficeWriteDenied);
    await expect(d.react('2', '5', '👀')).rejects.toBeInstanceOf(OfficeWriteDenied);
    await expect(d.startThread('2', '5', 'x')).rejects.toBeInstanceOf(OfficeWriteDenied);
    expect(calls).toHaveLength(0);
  });

  it('always sends empty allowed_mentions', async () => {
    const { calls, fetcher } = fake();
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    await d.send('1', '@everyone hi');
    d.allowThread('t1');
    await d.sendAsPersona(HOOK, 't1', { content: '@here', username: 'Bot' });
    expect(calls[0]!.body!.allowed_mentions).toEqual({ parse: [] });
    expect(calls[1]!.body!.allowed_mentions).toEqual({ parse: [] });
    expect(calls[1]!.url).toBe(`${HOOK}?wait=true&thread_id=t1`);
    expect(calls[1]!.auth).toBeUndefined();
  });

  it('url-encodes the emoji', async () => {
    const { calls, fetcher } = fake();
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    await d.react('1', '5', '👀');
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toContain(`/reactions/${encodeURIComponent('👀')}/@me`);
    expect(calls[0]!.auth).toBe('Bot tok');
  });

  it('makes a created thread writable and truncates its name', async () => {
    const { calls, fetcher } = fake([{ json: { id: 'th1' } }, { json: { id: 'm2' } }]);
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    const id = await d.startThread('1', '5', 'x'.repeat(300));
    expect(id).toBe('th1');
    expect((calls[0]!.body!.name as string).length).toBe(100);
    expect(calls[0]!.body!.auto_archive_duration).toBe(1440);
    await expect(d.send('th1', 'reply')).resolves.toEqual({ id: 'm2' });
  });

  it('refuses invalid webhook URLs without leaking them', async () => {
    const { calls, fetcher } = fake();
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    d.allowThread('t1');
    const bad = 'https://evil.example/api/webhooks/123/secret-part';
    const err = await d.sendAsPersona(bad, 't1', { content: 'x', username: 'u' }).catch(e => e as Error);
    expect(err).toBeInstanceOf(OfficeWriteDenied);
    expect((err as Error).message).not.toContain('secret-part');
    expect(calls).toHaveLength(0);
  });

  it('does not put the token or webhook in HTTP errors', async () => {
    const { fetcher } = fake([{ status: 500 }]);
    const d = new OfficeDiscord('tok-secret', new Set(['1']), fetcher);
    d.allowThread('t1');
    const err = await d.sendAsPersona(HOOK, 't1', { content: 'x', username: 'u' }).catch(e => e as Error);
    expect((err as Error).message).toBe('Discord HTTP 500');
  });

  it('reads reaction users', async () => {
    const { fetcher } = fake([{ json: [{ id: 'u1' }, { id: 'u2' }] }]);
    const d = new OfficeDiscord('tok', new Set(), fetcher);
    await expect(d.reactionUsers('1', '5', '👍')).resolves.toEqual(['u1', 'u2']);
  });
});

describe('OfficeDiscord approvals helpers', () => {
  it('editMessage on a channel that is not allowed throws OfficeWriteDenied', async () => {
    const { calls, fetcher } = fake();
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    await expect(d.editMessage('2', '5', 'x')).rejects.toBeInstanceOf(OfficeWriteDenied);
    expect(calls).toHaveLength(0);
  });

  it('editMessage patches with empty allowed_mentions', async () => {
    const { calls, fetcher } = fake();
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    await d.editMessage('1', '5', '@everyone done');
    expect(calls[0]).toMatchObject({ method: 'PATCH', body: { content: '@everyone done', allowed_mentions: { parse: [] } } });
    expect(calls[0]!.url).toContain('/channels/1/messages/5');
  });

  it('reactionCounts parses the reactions of a message', async () => {
    const { fetcher } = fake([{ json: { id: '5', reactions: [{ emoji: { name: '✅' }, count: 2 }, { emoji: { name: null }, count: 1 }] } }]);
    const d = new OfficeDiscord('tok', new Set(), fetcher);
    await expect(d.reactionCounts('1', '5')).resolves.toEqual([{ emoji: '✅', count: 2 }]);
  });

  it('reactionCounts defaults to no reactions', async () => {
    const { fetcher } = fake([{ json: { id: '5' } }]);
    const d = new OfficeDiscord('tok', new Set(), fetcher);
    await expect(d.reactionCounts('1', '5')).resolves.toEqual([]);
  });
});
