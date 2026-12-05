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
  it('getMessage exposes whether the bot itself reacted', async () => {
    const { fetcher } = fake([{ json: { id: '5', channel_id: '1', content: 'x', author: { id: 'u' }, reactions: [{ count: 2, me: true, emoji: { id: null, name: '👀' } }, { count: 1, emoji: { name: '👍' } }] } }, { json: { id: '6', channel_id: '1', author: { id: 'u' } } }]);
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    expect((await d.getMessage('1', '5')).reactions).toEqual([{ me: true, emoji: { name: '👀' } }, { me: false, emoji: { name: '👍' } }]);
    expect((await d.getMessage('1', '6')).reactions).toBeUndefined();
  });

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

  it('opens only the DM with the owner and writes only there; other DMs and users are denied', async () => {
    const { calls, fetcher } = fake([{ json: { id: 'DM1' } }, { json: { id: 'm1' } }]);
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher, 'owner-1');
    await expect(d.sendWithButtons('DM1', 'x', [])).rejects.toBeInstanceOf(OfficeWriteDenied);
    await expect(d.openDm('someone-else')).rejects.toBeInstanceOf(OfficeWriteDenied);
    expect(calls).toHaveLength(0);
    expect(await d.openDm('owner-1')).toBe('DM1');
    expect(calls[0]).toMatchObject({ method: 'POST', body: { recipient_id: 'owner-1' } });
    await d.sendWithButtons('DM1', 'item', [{ customId: 'needs:a:done', label: 'Done', style: 3 }, { customId: 'needs:a:dismissed', label: 'Dismiss', style: 2 }]);
    expect(calls[1]!.body).toMatchObject({ allowed_mentions: { parse: [] }, components: [{ type: 1, components: [{ type: 2, style: 3, custom_id: 'needs:a:done' }, { type: 2, style: 2, custom_id: 'needs:a:dismissed' }] }] });
    await expect(d.send('DM2', 'x')).rejects.toBeInstanceOf(OfficeWriteDenied);
    const noOwner = new OfficeDiscord('tok', new Set(['1']), fetcher);
    await expect(noOwner.openDm('owner-1')).rejects.toBeInstanceOf(OfficeWriteDenied);
  });

  it('answers interactions without the bot token and never leaks the interaction token in errors', async () => {
    const { calls, fetcher } = fake([{ json: {} }, { status: 500 }]);
    const d = new OfficeDiscord('tok', new Set(['1']), fetcher);
    await d.respondInteraction('42', 'abc-DEF_1', { type: 7, content: 'ok', clearButtons: true });
    expect(calls[0]).toMatchObject({ url: expect.stringContaining('/interactions/42/abc-DEF_1/callback'), auth: undefined, body: { type: 7, data: { components: [] } } });
    await d.respondInteraction('42', 'abc-DEF_1', { type: 4, content: 'no', ephemeral: true }).catch(e => expect(String(e.message)).not.toContain('abc-DEF_1'));
    expect(calls[1]!.body).toMatchObject({ type: 4, data: { flags: 64 } });
    await expect(d.respondInteraction('x/../y', 't', { type: 4, content: 'x' })).rejects.toBeInstanceOf(OfficeWriteDenied);
  });
});
