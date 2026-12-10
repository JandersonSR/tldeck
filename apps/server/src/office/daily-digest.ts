// Team daily digest asked through the office, on request only (never scheduled). Input: the dailies pasted in the request,
// else the day's messages of the daily channel (DISCORD_DAILY_CHANNEL_ID). The model only condenses; it never asks anything.
import { startOfLocalDay } from '../agents/limits.js';
import type { Config } from '../config.js';
import type { OfficeReader } from './service.js';
import { chunkForDiscord } from './output.js';

const NO_NAME = '(sem nome)';
const MAX_INPUT = 40_000;

/** Output format when the kit has no `dailyDigest` skill (SKILL_NAMES). The kit's skill, when present, wins. */
export const DIGEST_FALLBACK_FORMAT = [
  'Condense the dailies of several people into a short digest in Portuguese. Names in CAPS (bold); cut filler; keep issue numbers and PR links.',
  '',
  'Output format (mandatory):',
  '',
  '**NOME**',
  '- <Dia> (DD/MM): item / item / item',
  '- Hoje (DD/MM): ...',
  '- Bloqueios: #issue descrição (desde HH:MM) — depende de @pessoa   (only when not "nenhum")',
  '- Confiança: N/5   (only when it is in the input)',
  '',
  '### Notas',
  '- Atenção: <NOMES> com confiança ≤2 ou bloqueio aberto   (when there is such a case)',
  '- Tema: cross-cutting summary (1-3 bullets per product/theme)',
].join('\n');

/** A request that carries the dailies itself: 3 or more lines, or 200 or more characters. */
export function looksLikePastedDailies(text: string): boolean {
  const t = text.trim();
  return t.split('\n').length >= 3 || t.length >= 200;
}

export interface DigestInput { text: string; source: 'pasted' | 'daily-channel' }

/** What to digest: the pasted text, else the day's messages of the daily channel; undefined when there is nothing. */
export async function collectDigestInput(opts: {
  text: string; reader: OfficeReader; cfg: Pick<Config, 'discord' | 'team'>; now: number; mask: (s: string) => { text: string };
}): Promise<DigestInput | undefined> {
  const { cfg } = opts;
  if (looksLikePastedDailies(opts.text)) return { text: opts.mask(opts.text.trim()).text.slice(0, MAX_INPUT), source: 'pasted' };
  const channel = cfg.discord.dailyChannelId;
  if (!channel) return undefined;
  const msgs = (await opts.reader.messagesSince(channel, startOfLocalDay(opts.now, cfg.team.tzOffsetMin).getTime(), 200)).filter(m => !m.isBot && m.text.trim());
  if (!msgs.length) return undefined;
  const blocks = msgs.map(m => `--- ${cfg.discord.team.find(t => t.id === m.authorId)?.name ?? NO_NAME} ---\n${opts.mask(m.text.trim()).text}`);
  return { text: blocks.join('\n\n').slice(0, MAX_INPUT), source: 'daily-channel' };
}

/** Pieces for Discord, each one inside its own ```md fence (copy-paste friendly; "@equipe" never pings inside a code block). */
export function wrapCode(text: string): string[] {
  return chunkForDiscord(text.replace(/```/g, "'''"), 1880).map(c => `\`\`\`md\n${c}\n\`\`\``);
}
