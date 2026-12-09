// Discord write path for the office. Narrow on purpose: only allowed channels and threads
// created by the office itself are writable, and no message may ever ping anyone.
// Errors never carry the bot token or webhook URLs. `sources/discord.ts` stays read-only.
import { z } from 'zod';

const API = 'https://discord.com/api/v10';
const WEBHOOK_RE = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/;
const NO_MENTIONS = { parse: [] as string[] };

export class OfficeWriteDenied extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OfficeWriteDenied';
  }
}

const Me = z.object({ id: z.string(), username: z.string() });
const Msg = z.object({
  id: z.string(),
  channel_id: z.string(),
  content: z.string().default(''),
  author: z.object({ id: z.string(), username: z.string().optional(), bot: z.boolean().optional() }),
});
export type OfficeMessage = z.infer<typeof Msg>;
const Reactions = z.object({
  reactions: z.array(z.object({ emoji: z.object({ name: z.string().nullable().optional() }), count: z.number() })).default([]),
});
const Channel = z.object({ id: z.string() });
const GuildOf = z.object({ guild_id: z.string().optional() });
const Roles = z.array(z.object({ id: z.string(), tags: z.object({ bot_id: z.string().optional() }).optional() }));
const User = z.object({ id: z.string(), username: z.string().optional() });

type Fetcher = typeof fetch;

export class OfficeDiscord {
  private readonly threads = new Set<string>();

  constructor(
    private readonly token: string,
    private readonly allowedChannelIds: Set<string>,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  /** Lets the office write to a thread it knows is its own (e.g. after a restart). */
  allowThread(id: string): void {
    this.threads.add(id);
  }

  private assertWritable(channelId: string): void {
    if (!this.allowedChannelIds.has(channelId) && !this.threads.has(channelId)) {
      throw new OfficeWriteDenied(`Channel ${channelId} is not writable by the office`);
    }
  }

  private async call(method: string, url: string, body: unknown, auth: boolean, attempt = 0): Promise<unknown> {
    const headers: Record<string, string> = { 'User-Agent': 'tldeck-office' };
    if (auth) headers.Authorization = `Bot ${this.token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetcher(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      // Network errors can embed the URL (webhook secret); keep only the error name.
      throw new Error(`Discord request failed (${e instanceof Error ? e.name : 'error'})`);
    }
    if (res.status === 429 && attempt < 2) {
      const b = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise(r => setTimeout(r, Math.min(10_000, (b.retry_after ?? 1) * 1000)));
      return this.call(method, url, body, auth, attempt + 1);
    }
    if (res.status === 401) throw new Error('Discord refused the credentials (401)');
    if (res.status === 403) throw new Error('Bot lacks permission for this Discord action (403)');
    if (!res.ok) throw new Error(`Discord HTTP ${res.status}`);
    if (res.status === 204) return null;
    return res.json().catch(() => null);
  }

  async me(): Promise<{ id: string; username: string }> {
    return Me.parse(await this.call('GET', `${API}/users/@me`, undefined, true));
  }

  /** The managed role(s) Discord created for this bot in the servers of these channels (read-only). */
  async botRoleIds(channelIds: string[], botId: string): Promise<string[]> {
    const guilds = new Set<string>();
    for (const ch of channelIds) {
      const g = GuildOf.parse(await this.call('GET', `${API}/channels/${ch}`, undefined, true)).guild_id;
      if (g) guilds.add(g);
    }
    const out: string[] = [];
    for (const g of guilds) {
      for (const r of Roles.parse(await this.call('GET', `${API}/guilds/${g}/roles`, undefined, true))) if (r.tags?.bot_id === botId) out.push(r.id);
    }
    return out;
  }

  async getMessage(channelId: string, messageId: string): Promise<OfficeMessage> {
    return Msg.parse(await this.call('GET', `${API}/channels/${channelId}/messages/${messageId}`, undefined, true));
  }

  async react(channelId: string, messageId: string, emoji: string): Promise<void> {
    this.assertWritable(channelId);
    await this.call(
      'PUT',
      `${API}/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`,
      undefined,
      true,
    );
  }

  /** Starts a thread on a message; the new thread becomes writable. Returns its id. */
  async startThread(channelId: string, messageId: string, name: string): Promise<string> {
    this.assertWritable(channelId);
    const ch = Channel.parse(
      await this.call(
        'POST',
        `${API}/channels/${channelId}/messages/${messageId}/threads`,
        { name: name.slice(0, 100), auto_archive_duration: 1440 },
        true,
      ),
    );
    this.allowThread(ch.id);
    return ch.id;
  }

  async send(channelId: string, content: string): Promise<{ id: string }> {
    this.assertWritable(channelId);
    const m = Msg.pick({ id: true }).parse(
      await this.call('POST', `${API}/channels/${channelId}/messages`, { content, allowed_mentions: NO_MENTIONS }, true),
    );
    return { id: m.id };
  }

  async sendAsPersona(
    webhookUrl: string,
    threadId: string,
    msg: { content: string; username: string; avatarUrl?: string },
  ): Promise<{ id: string }> {
    if (!WEBHOOK_RE.test(webhookUrl)) throw new OfficeWriteDenied('Invalid persona webhook URL');
    this.assertWritable(threadId);
    const payload: Record<string, unknown> = {
      content: msg.content,
      username: msg.username.slice(0, 80),
      allowed_mentions: NO_MENTIONS,
    };
    if (msg.avatarUrl) payload.avatar_url = msg.avatarUrl;
    const m = Msg.pick({ id: true }).parse(
      await this.call('POST', `${webhookUrl}?wait=true&thread_id=${encodeURIComponent(threadId)}`, payload, false),
    );
    return { id: m.id };
  }

  /** Edits a message the bot sent (allowed channels only); still never pings anyone. */
  async editMessage(channelId: string, messageId: string, content: string): Promise<void> {
    this.assertWritable(channelId);
    await this.call(
      'PATCH',
      `${API}/channels/${channelId}/messages/${messageId}`,
      { content, allowed_mentions: NO_MENTIONS },
      true,
    );
  }

  /** Reaction counts of a message (the `Msg` schema drops them, so this parses them on its own). */
  async reactionCounts(channelId: string, messageId: string): Promise<Array<{ emoji: string; count: number }>> {
    const m = Reactions.parse(await this.call('GET', `${API}/channels/${channelId}/messages/${messageId}`, undefined, true));
    return m.reactions.map(r => ({ emoji: r.emoji.name ?? '', count: r.count })).filter(r => r.emoji);
  }

  async reactionUsers(channelId: string, messageId: string, emoji: string): Promise<string[]> {
    const users = z
      .array(User)
      .parse(
        await this.call(
          'GET',
          `${API}/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}?limit=100`,
          undefined,
          true,
        ),
      );
    return users.map(u => u.id);
  }
}
