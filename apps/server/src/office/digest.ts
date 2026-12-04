// "Needs you" digest: a few windows per day, deterministic (no model).
import { pick, type ContentLang } from '../domain/lang.js';

export interface DigestItem { kind: string; agentId: string; title: string; detail?: string | undefined }
export interface DigestStat { agentId: string; runs: number; costUsd: number; up: number; down: number; andons: number }

const MAX_ITEMS = 15;

export function buildDigest(openItems: DigestItem[], stats: DigestStat[], lang: ContentLang): { title: string; body: string } | null {
  if (!openItems.length) return null;
  const title = pick(lang, `Office: ${openItems.length} item(s) need you`, `Office: ${openItems.length} item(ns) precisam de você`);
  const lines = openItems.slice(0, MAX_ITEMS).map((i, n) => `${n + 1}. [${i.agentId}] ${i.title}${i.detail ? ` — ${i.detail}` : ''}`);
  if (openItems.length > MAX_ITEMS) lines.push(pick(lang, `… and ${openItems.length - MAX_ITEMS} more`, `… e mais ${openItems.length - MAX_ITEMS}`));
  const active = stats.filter(s => s.runs > 0);
  if (active.length) {
    lines.push('', pick(lang, 'Agents:', 'Agentes:'));
    for (const s of active) lines.push(`- ${s.agentId}: ${s.runs} run(s), US$ ${s.costUsd.toFixed(2)}, 👍 ${s.up} 👎 ${s.down}, andon ${s.andons}`);
  }
  return { title, body: lines.join('\n') };
}

const MAX_LATE_MIN = 180;

/** Latest slot ('YYYY-MM-DD HH:MM' in the team time zone) that is due, after `lastSlot` and at most 3 h old; else null. */
export function dueDigestSlot(nowMs: number, tzOffsetMin: number, times: string[], lastSlot: string | undefined): string | null {
  const local = new Date(nowMs + tzOffsetMin * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  const nowMin = local.getUTCHours() * 60 + local.getUTCMinutes();
  let best: { slot: string; min: number } | undefined;
  for (const t of [...times].sort()) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t);
    if (!m) continue;
    const min = Number(m[1]) * 60 + Number(m[2]);
    if (min <= nowMin) best = { slot: `${date} ${t}`, min };
  }
  if (!best || nowMin - best.min > MAX_LATE_MIN) return null;
  return !lastSlot || best.slot > lastSlot ? best.slot : null;
}
