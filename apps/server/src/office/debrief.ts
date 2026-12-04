// Debrief: what the agent learned in a run, written as a YAML file in the knowledge inbox (masked).
import { stringify } from 'yaml';
import type { LedgerEntry, MaskFn } from './types.js';

const safeId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64);

export function debriefFileName(date: Date, agentId: string, ledgerId: string): string {
  return `${date.toISOString().slice(0, 10)}-${safeId(agentId)}-${safeId(ledgerId)}.yaml`;
}

function maskDeep(v: unknown, mask: MaskFn): unknown {
  if (typeof v === 'string') return mask(v).text;
  if (Array.isArray(v)) return v.map(x => maskDeep(x, mask));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, maskDeep(x, mask)]));
  return v;
}

export function renderDebrief(entry: Pick<LedgerEntry, '_id' | 'agentId' | 'createdAt' | 'status' | 'titleMasked'>, debrief: Record<string, unknown>, mask: MaskFn): string {
  return stringify({
    agent: entry.agentId,
    ledger: entry._id,
    at: entry.createdAt.toISOString(),
    status: entry.status,
    title: mask(entry.titleMasked).text,
    debrief: maskDeep(debrief, mask),
  });
}
