// In-process bus of deck events (PR merged, deploy done, incident opened, infra alert) plus webhook events.
// The deck emits where it already detects a state change; the office decides what to do with it.
// Emitting never throws and never waits: with no listener it does nothing.
import { createHash } from 'node:crypto';

export const DECK_EVENT_KINDS = ['pr_merged', 'deploy_done', 'incident_opened', 'infra_alert'] as const;
export type DeckEventKind = (typeof DECK_EVENT_KINDS)[number];

const WEBHOOK_KIND = /^webhook:[a-z0-9_-]{1,40}(:[a-z0-9_.-]{1,40})?$/i;

/** True for a kind a card may subscribe to: a deck event or `webhook:<source>[:<event>]`. */
export function isKnownEventKind(kind: string): boolean {
  return (DECK_EVENT_KINDS as readonly string[]).includes(kind) || WEBHOOK_KIND.test(kind);
}

/** A card subscribed to `webhook:github` also receives `webhook:github:pull_request`; other kinds match exactly. */
export function eventMatches(subscribed: string, emitted: string): boolean {
  return subscribed === emitted || (emitted.startsWith('webhook:') && emitted.startsWith(`${subscribed}:`));
}

export interface DeckEvent {
  kind: string;
  /** Stable id of the thing that happened (PR url, incident id, delivery id). Dedup key together with `kind`. */
  id: string;
  /** When it happened (epoch ms); the office ignores events older than a day. */
  at: number;
  payload: Record<string, unknown>;
}

export type EventListener = (e: DeckEvent) => void | Promise<void>;

export class OfficeEvents {
  private readonly listeners = new Set<EventListener>();

  /** Subscribes; returns the unsubscribe function. */
  on(fn: EventListener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  get listening(): boolean { return this.listeners.size > 0; }

  emit(kind: string, payload: { id: string; at?: number | undefined } & Record<string, unknown>): void {
    if (!this.listeners.size || !payload.id) return;
    const { id, at, ...rest } = payload;
    const e: DeckEvent = { kind, id: String(id), at: at ?? Date.now(), payload: rest };
    for (const fn of this.listeners) {
      try { void Promise.resolve(fn(e)).catch(() => undefined); } catch { /* a listener must not break the deck */ }
    }
  }
}

const SAFE_KEY = /^[\w-]{1,60}$/;
const MAX_LINES = 40;
const MAX_VALUE = 300;
const MAX_TOTAL = 3000;

/** Flat `key: value` lines of an event payload (scalars and scalar lists, nesting up to 3 levels), bounded in size. Not masked. */
export function renderPayload(kind: string, id: string, payload: Record<string, unknown>): string {
  const lines = [`event: ${kind}`, `id: ${id}`];
  const walk = (obj: Record<string, unknown>, prefix: string, depth: number) => {
    for (const [k, v] of Object.entries(obj)) {
      if (lines.length >= MAX_LINES) return;
      if (!SAFE_KEY.test(k)) continue;
      const key = prefix ? `${prefix}.${k}` : k;
      if (v === null || v === undefined) continue;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') lines.push(`${key}: ${String(v).replace(/\s+/g, ' ').slice(0, MAX_VALUE)}`);
      else if (Array.isArray(v)) {
        const items = v.filter(x => ['string', 'number', 'boolean'].includes(typeof x)).slice(0, 10);
        if (items.length) lines.push(`${key}: ${items.map(x => String(x)).join(', ').replace(/\s+/g, ' ').slice(0, MAX_VALUE)}`);
      } else if (typeof v === 'object' && depth < 3) walk(v as Record<string, unknown>, key, depth + 1);
    }
  };
  walk(payload, '', 1);
  return lines.join('\n').slice(0, MAX_TOTAL);
}

/** Short stable id for payloads that carry none. */
export const hashId = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex').slice(0, 24);
