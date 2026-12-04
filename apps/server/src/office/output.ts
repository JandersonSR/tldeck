// Structured answer of an office agent, and the filter applied to everything sent back to chat.
import { z } from 'zod';
import type { MaskFn } from './types.js';

export const officeOutputSchema = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    sources: { type: 'array', items: { type: 'string' } },
    andon: {
      type: 'object',
      properties: { raised: { type: 'boolean' }, reason: { type: 'string' } },
      required: ['raised'],
    },
    debrief: { type: ['object', 'null'] },
  },
  required: ['answer', 'confidence', 'andon'],
} as const;

export const OfficeAnswer = z.object({
  answer: z.string(),
  confidence: z.enum(['high', 'medium', 'low']),
  sources: z.array(z.string()).optional(),
  andon: z.object({ raised: z.boolean(), reason: z.string().optional() }),
  debrief: z.record(z.string(), z.unknown()).nullish(),
});
export type OfficeAnswer = z.infer<typeof OfficeAnswer>;

const hostOf = (entry: string): string => entry.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');

function hostAllowed(host: string, allowed: string[]): boolean {
  const h = host.toLowerCase();
  return allowed.map(hostOf).filter(Boolean).some(a => h === a || h.endsWith(`.${a}`));
}

/** Removes images, replaces links outside the allowlist and masks personal data. */
export function filterOutput(text: string, opts: { allowedLinks: string[]; mask: MaskFn }): string {
  let out = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<img\b[^>]*>/gi, '');
  out = out.replace(/https?:\/\/[^\s<>)\]]+/gi, url => {
    try {
      return hostAllowed(new URL(url).hostname, opts.allowedLinks) ? url : '[link removed]';
    } catch {
      return '[link removed]';
    }
  });
  return opts.mask(out).text;
}

/** Splits for Discord (2000-character limit), preferring line and word boundaries. */
export function chunkForDiscord(text: string, max = 1900): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) chunks.push(rest);
  return chunks.filter(c => c.length > 0);
}
