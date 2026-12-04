// SLO definitions file (JSON, see docs/slo.example.json). An invalid file never throws: it turns configured off with a masked reason.
import fs from 'node:fs';
import { z } from 'zod';
import type { Mask } from '../insights/contracts.js';

const Source = z.discriminatedUnion('type', [
  z.object({ type: z.literal('prometheus'), errorRatio: z.string().min(1).max(2000), datasourceUid: z.string().min(1).max(200).optional() }),
  z.object({ type: z.literal('incidents'), services: z.array(z.string().min(1)).default([]), severities: z.array(z.enum(['sev1', 'sev2', 'sev3', 'sev4'])).min(1).default(['sev1', 'sev2']) }),
  z.object({
    type: z.literal('infra'),
    resourceRe: z.string().min(1).max(300).refine(s => { try { new RegExp(s, 'i'); return true; } catch { return false; } }, 'invalid regular expression'),
  }),
]);

const Slo = z.object({
  id: z.string().regex(/^[\w.-]{1,60}$/, 'id: letters, digits, "_", "-" or "."'),
  name: z.string().min(1).max(120),
  service: z.string().min(1).max(64).optional(),
  objective: z.number().min(90).max(99.999),
  windowDays: z.number().int().min(1).max(90).default(28),
  source: Source,
});

export const SloFile = z.object({ slos: z.array(Slo).max(50) }).superRefine((f, ctx) => {
  const seen = new Set<string>();
  f.slos.forEach((s, i) => {
    if (seen.has(s.id)) ctx.addIssue({ code: 'custom', path: ['slos', i, 'id'], message: `duplicate id "${s.id}"` });
    seen.add(s.id);
  });
});
export type SloDef = z.infer<typeof Slo>;
export type SloSource = SloDef['source'];

export type LoadedSlos = { ok: true; slos: SloDef[] } | { ok: false; error: string };

/** Parses the file content. Errors are short and never echo the content. */
export function parseSloFile(text: string): LoadedSlos {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'SLO file is not valid JSON' }; }
  const r = SloFile.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0]!;
    return { ok: false, error: `SLO file: ${i.path.join('.') || 'root'}: ${i.message}` };
  }
  return { ok: true, slos: r.data.slos };
}

export function loadSloFile(file: string, mask: Mask): LoadedSlos {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { ok: false, error: 'SLO file is not readable' }; }
  const r = parseSloFile(text);
  return r.ok ? r : { ok: false, error: mask(r.error).text };
}
