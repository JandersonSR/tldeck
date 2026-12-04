// Phone approvals: the owner's reactions on a private Discord channel (polled over REST, no gateway, no public endpoint).
// Safe actions only: resolve/dismiss a Needs you item, pause an agent. merge_ready is a notice with a link; reactions on it are ignored.
// The merge dependency is typed as `candidates` only: nothing here can call MergeService.merge.
import { createHash } from 'node:crypto';
import type { Collection, Document } from 'mongodb';
import type { Config } from '../config.js';
import { pick } from '../domain/lang.js';
import type { Log, Mask } from '../insights/contracts.js';
import type { MergeService } from '../merge/service.js';
import type { OfficeService } from '../office/service.js';
import type { DeckStore } from '../store/store.js';
import { ACTION_EMOJIS, actionOf, expired, mergeReadyMessage, needsMessage, normEmoji, ownerAction, type ApprovalAction } from './rules.js';

export interface ApprovalsStatus {
  enabled: boolean; state: 'on' | 'off' | 'error'; reason?: string; pending: number;
  recent: Array<{ kind: string; status: string; action?: string; createdAt: string }>;
}

type Status = 'pending' | 'acted' | 'stale' | 'expired' | 'info';
interface ApprovalDoc {
  _id: string; target: string; kind: 'needs' | 'merge_ready'; needsId?: string; agentId?: string;
  channelId: string; messageId: string; content: string; status: Status; action?: ApprovalAction;
  ambiguousNoted?: boolean; createdAt: Date; actedAt?: Date;
}

const MAX_PUBLISH = 10;
const MAX_CHECK = 25;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 300);
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');
const hhmm = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)} UTC`;

export class ApprovalsService {
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;
  private lastError: string | undefined;

  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly office: OfficeService,
    readonly merge: Pick<MergeService, 'candidates'>, readonly mask: Mask, readonly log: Log,
    private readonly now: () => number = Date.now,
  ) {}

  private get a() { return this.cfg.office.approvals; }
  private get approvals() { return this.store.collection('deck_office_approvals') as unknown as Collection<Document>; }
  private get state() { return this.store.collection('deck_office_state') as unknown as Collection<Document>; }
  private get active(): boolean { return this.a.enabled && !!this.a.channelId && !!this.cfg.office.ownerId && !this.cfg.demo.on && this.store.configured; }

  start(): void {
    if (this.timer || !this.active) return;
    const ms = Math.max(30, this.cfg.office.pollSec) * 1000;
    this.timer = setInterval(() => void this.tick().catch(e => this.fail(e)), ms);
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  private fail(e: unknown): void {
    this.lastError = errMsg(e);
    this.log.warn({ err: this.lastError }, 'phone approvals tick failed');
  }

  async tick(): Promise<void> {
    if (this.ticking || !this.active) return;
    const writer = this.office.chatWriter();
    if (!writer) return;
    this.ticking = true;
    try {
      await this.store.connect();
      const since = await this.sinceMark();
      await this.publish(writer, since);
      await this.check(writer);
      this.lastError = undefined;
    } catch (e) {
      this.fail(e);
    } finally {
      this.ticking = false;
    }
  }

  /** Needs created before the first start are never posted: the mark is written once. */
  private async sinceMark(): Promise<number> {
    const d = await this.state.findOne({ _id: 'approvals:since' } as Document);
    if (d) return Number((d.value as { at: number }).at);
    const at = this.now();
    await this.state.updateOne({ _id: 'approvals:since' } as Document, { $set: { value: { at }, updatedAt: new Date() } }, { upsert: true });
    return at;
  }

  private async publish(writer: NonNullable<ReturnType<OfficeService['chatWriter']>>, since: number): Promise<void> {
    const channelId = this.a.channelId!;
    const lang = this.cfg.contentLang;
    let budget = MAX_PUBLISH;
    for (const n of await this.office.needs('open')) {
      if (budget <= 0) return;
      if (new Date(n.createdAt).getTime() < since) continue;
      const target = `needs:${n._id}`;
      const _id = sha1(target);
      if (await this.approvals.findOne({ _id } as Document)) continue;
      budget--;
      const content = needsMessage(n, lang, this.mask);
      const sent = await writer.send(channelId, content);
      await this.approvals.insertOne({
        _id, target, kind: 'needs', needsId: n._id, agentId: n.agentId, channelId, messageId: sent.id, content, status: 'pending', createdAt: new Date(this.now()),
      } as unknown as Document);
      for (const e of ACTION_EMOJIS) {
        try { await writer.react(channelId, sent.id, e); } catch (err) { this.log.warn({ err: errMsg(err) }, 'phone approvals could not react'); break; }
      }
    }
    if (!this.a.mergeReady) return;
    for (const c of await this.merge.candidates()) {
      if (budget <= 0) return;
      const target = `merge:${c.url}`;
      const _id = sha1(target);
      if (await this.approvals.findOne({ _id } as Document)) continue;
      budget--;
      const content = mergeReadyMessage(c, lang, this.mask);
      const sent = await writer.send(channelId, content);
      await this.approvals.insertOne({
        _id, target, kind: 'merge_ready', channelId, messageId: sent.id, content, status: 'info', createdAt: new Date(this.now()),
      } as unknown as Document);
    }
  }

  private async check(writer: NonNullable<ReturnType<OfficeService['chatWriter']>>): Promise<void> {
    const ownerId = this.cfg.office.ownerId!;
    const pending = (await this.approvals.find({ status: 'pending', kind: 'needs' } as Document).sort({ createdAt: 1 }).limit(MAX_CHECK).toArray()) as unknown as ApprovalDoc[];
    for (const doc of pending) {
      try { await this.checkOne(writer, doc, ownerId); } catch (e) { this.log.warn({ err: errMsg(e) }, 'phone approvals could not check an item'); }
    }
  }

  private async claim(_id: string, to: Status, extra: Document = {}): Promise<boolean> {
    const r = await this.approvals.findOneAndUpdate({ _id, status: 'pending' } as Document, { $set: { status: to, ...extra } }, { returnDocument: 'after' });
    return !!r;
  }

  private async checkOne(writer: NonNullable<ReturnType<OfficeService['chatWriter']>>, doc: ApprovalDoc, ownerId: string): Promise<void> {
    const now = this.now();
    const lang = this.cfg.contentLang;
    const note = (s: string) => `${doc.content}\n— ${s}`.slice(0, 2000);
    if (expired(doc, now, this.a.ttlHours)) {
      if (await this.claim(doc._id, 'expired')) await writer.editMessage(doc.channelId, doc.messageId, note(pick(lang, 'expired, use the deck', 'expirado, use o deck')));
      return;
    }
    // Only the owner counts: the bot's own reaction and anyone else's are ignored.
    const counts = await writer.reactionCounts(doc.channelId, doc.messageId);
    const owner = new Set<string>();
    for (const r of counts) {
      if (!actionOf(r.emoji) || r.count <= 1) continue;
      if ((await writer.reactionUsers(doc.channelId, doc.messageId, r.emoji)).includes(ownerId)) owner.add(normEmoji(r.emoji));
    }
    const action = ownerAction(owner);
    if (!action) return;
    if (action === 'ambiguous') {
      const r = await this.approvals.findOneAndUpdate({ _id: doc._id, status: 'pending', ambiguousNoted: { $ne: true } } as Document, { $set: { ambiguousNoted: true } }, { returnDocument: 'after' });
      if (r) await writer.editMessage(doc.channelId, doc.messageId, note(pick(lang, 'keep only one reaction', 'mantenha só uma reação')));
      return;
    }
    // Claimed BEFORE the effect: a second tick finds nothing pending and does nothing.
    if (!(await this.claim(doc._id, 'acted', { action, actedAt: new Date(now) }))) return;
    let applied: boolean;
    if (action === 'pause') applied = !!doc.agentId && (await this.office.pause(doc.agentId, true, 'chat'));
    else applied = !!doc.needsId && !!(await this.office.resolve(doc.needsId, action, 'chat'));
    if (!applied) {
      await this.approvals.updateOne({ _id: doc._id } as Document, { $set: { status: 'stale' } });
      await writer.editMessage(doc.channelId, doc.messageId, note(pick(lang, 'already resolved on the deck', 'já resolvido no deck')));
      return;
    }
    await writer.editMessage(doc.channelId, doc.messageId, note(`${action} ${pick(lang, 'by the owner at', 'pelo dono às')} ${hhmm(now)}`));
  }

  async status(): Promise<ApprovalsStatus> {
    const enabled = this.a.enabled;
    if (!enabled) return { enabled, state: 'off', reason: 'OFFICE_APPROVALS is off', pending: 0, recent: [] };
    let reason: string | undefined;
    if (this.cfg.demo.on) reason = 'demo mode';
    else if (!this.a.channelId) reason = 'OFFICE_APPROVALS_CHANNEL_ID is not set';
    else if (!this.cfg.office.ownerId) reason = 'OFFICE_OWNER_CHAT_USER_ID is not set';
    else if (!this.store.configured) reason = 'no storage configured';
    else if (!this.office.chatWriter()) reason = 'the office is not running';
    else if (this.lastError) reason = this.lastError;
    let pending = 0;
    let recent: ApprovalsStatus['recent'] = [];
    if (this.store.configured) {
      try {
        await this.store.connect();
        pending = await this.approvals.countDocuments({ status: 'pending' } as Document);
        const docs = (await this.approvals.find({}).sort({ createdAt: -1 }).limit(20).toArray()) as unknown as ApprovalDoc[];
        recent = docs.map(d => ({ kind: d.kind, status: d.status, ...(d.action ? { action: d.action } : {}), createdAt: new Date(d.createdAt).toISOString() }));
      } catch (e) { reason ??= errMsg(e); }
    }
    const state: ApprovalsStatus['state'] = reason ? 'error' : this.timer ? 'on' : 'off';
    return { enabled, state, ...(reason ? { reason } : this.timer ? {} : { reason: 'not started' }), pending, recent };
  }
}
