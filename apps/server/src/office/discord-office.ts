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
  // `me` is true when the bot itself added that reaction.
  reactions: z.array(z.object({ me: z.boolean().default(false), emoji: z.object({ name: z.string().nullish() }) })).optional(),
});
export type OfficeMessage = z.infer<typeof Msg>;
const Channel = z.object({ id: z.string() });
const User = z.object({ id: z.string(), username: z.string().optional() });

type Fetcher = typeof fetch;

export interface OfficeButton { customId: string; label: string; /** 1 primary, 2 secondary, 3 success, 4 danger */ style: 1 | 2 | 3 | 4 }

export class OfficeDiscord {
  private readonly threads = new Set<string>();
  /** The single DM channel with the owner (set by `openDm`); no other DM is ever writable. */
  private dmChannelId: string | undefined;

  constructor(
    private readonly token: string,
    private readonly allowedChannelIds: Set<string>,
    private readonly fetcher: Fetcher = fetch,
    private readonly ownerId?: string,
  ) {}

  /** Lets the office write to a thread it knows is its own (e.g. after a restart). */
  allowThread(id: string): void {
    this.threads.add(id);
  }

  private assertWritable(channelId: string): void {
    if (!this.allowedChannelIds.has(channelId) && !this.threads.has(channelId) && channelId !== this.dmChannelId) {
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

  /** Opens (or reuses) the DM with the owner. Any other recipient is denied. The DM channel becomes writable. */
  async openDm(userId: string): Promise<string> {
    if (!this.ownerId || userId !== this.ownerId) throw new OfficeWriteDenied('Direct messages are only allowed with the owner');
    const ch = Channel.parse(await this.call('POST', `${API}/users/@me/channels`, { recipient_id: userId }, true));
    this.dmChannelId = ch.id;
    return ch.id;
  }

  /** Sends a message with buttons (action row of type 2 components). */
  async sendWithButtons(channelId: string, content: string, buttons: OfficeButton[]): Promise<{ id: string }> {
    this.assertWritable(channelId);
    const components = [{
      type: 1,
      components: buttons.slice(0, 5).map(b => ({ type: 2, style: b.style, label: b.label.slice(0, 80), custom_id: b.customId.slice(0, 100) })),
    }];
    const m = Msg.pick({ id: true }).parse(
      await this.call('POST', `${API}/channels/${channelId}/messages`, { content, components, allowed_mentions: NO_MENTIONS }, true),
    );
    return { id: m.id };
  }

  /** Answers an interaction (button press). The interaction token is a credential: it only goes into the URL, never into errors. */
  async respondInteraction(interactionId: string, interactionToken: string, body: { type: 4 | 7; content: string; ephemeral?: boolean; clearButtons?: boolean }): Promise<void> {
    if (!/^\d+$/.test(interactionId) || !/^[\w-]+$/.test(interactionToken)) throw new OfficeWriteDenied('Invalid interaction');
    const data: Record<string, unknown> = { content: body.content, allowed_mentions: NO_MENTIONS };
    if (body.ephemeral) data.flags = 64;
    if (body.clearButtons) data.components = [];
    await this.call('POST', `${API}/interactions/${interactionId}/${interactionToken}/callback`, { type: body.type, data }, false);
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
