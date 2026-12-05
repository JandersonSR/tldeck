// Agent cards: Markdown with YAML front matter (keys in Portuguese, as in docs/agent-office/agentes).
// The card is validated and mapped to English types; permissions are enforced by code, not asked of the model.
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { parseCron } from './cron.js';
import { isKnownEventKind } from './events.js';
import type { AgentCard } from './types.js';

type Env = Record<string, string | undefined>;

export const MVP_BUILTIN_TOOLS = ['Read', 'Grep', 'Glob'];

class CardError extends Error {}

/** Replaces ${OFFICE_*} in the YAML code part (comments are left alone). Empty or unset → null. */
function interpolate(yaml: string, env: Env): string {
  return yaml.split('\n').map(line => {
    const quoted = line.search(/["']/);
    const hash = line.search(/(^|\s)#/);
    const codeEnd = hash >= 0 && (quoted < 0 || quoted > hash) ? hash : line.length;
    const code = line.slice(0, codeEnd).replace(/\$\{([^}]*)\}/g, (_m, name: string) => {
      if (!/^OFFICE_[A-Z0-9_]+$/.test(name)) throw new CardError(`variable not allowed in card: \${${name}} (only OFFICE_*)`);
      const v = (env[name] ?? '').trim();
      if (!v) return 'null';
      return /^-?\d+(\.\d+)?$/.test(v) ? v : JSON.stringify(v);
    });
    return code + line.slice(codeEnd);
  }).join('\n');
}

/** String items, or one-key maps ("k: v" written without quotes in YAML). */
const text = z.preprocess(v => {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const e = Object.entries(v as Record<string, unknown>);
    if (e.length === 1) return `${e[0]![0]}: ${String(e[0]![1] ?? '')}`.trim();
  }
  return v;
}, z.string());
const textList = z.array(text).nullish().transform(v => v ?? []);
const nameList = z.array(z.string()).nullish().transform(v => v ?? []);

const optionalNumber = z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().min(0).optional());

const McpEntry = z.object({ allow: nameList, deny: nameList }).nullish().transform(v => v ?? { allow: [], deny: [] });

const CardSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'id must be lowercase letters, digits and hyphens'),
  nome: z.string().trim().min(1),
  cargo: z.string().trim().min(1),
  nivel: z.string(),
  objetivo_continuo: z.string().trim().min(1),
  areas: z.array(z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, 'an area is letters, digits, hyphens or underscores (max 40)')).max(20).nullish().transform(v => [...new Set((v ?? []).map(a => a.toLowerCase()))]),
  persona: z.object({ avatar: z.string().nullish(), tom: z.string().nullish() }).nullish(),
  gatilhos: z.object({
    canais: nameList,
    mencao: z.boolean().nullish(),
    agenda: z.array(z.object({
      cron: z.string().trim().min(1).superRefine((v, ctx) => {
        try { parseCron(v); } catch (e) { ctx.addIssue({ code: 'custom', message: `invalid cron "${v}": ${(e as Error).message}` }); }
      }),
      pedido: z.string().trim().min(1).max(2000),
    })).max(20).nullish().transform(v => v ?? []),
    eventos: z.array(z.object({
      evento: z.string().trim().superRefine((v, ctx) => {
        if (!isKnownEventKind(v)) ctx.addIssue({ code: 'custom', message: `unknown event "${v}" (use pr_merged, deploy_done, incident_opened, infra_alert or webhook:<source>)` });
      }),
      pedido: z.string().trim().min(1).max(2000),
    })).max(20).nullish().transform(v => v ?? []),
  }).nullish(),
  ferramentas: z.object({
    builtin: nameList,
    mcp: z.record(z.string().regex(/^[A-Za-z0-9_-]+$/, 'invalid MCP server name'), McpEntry).nullish(),
  }).nullish(),
  permissoes: z.object({ escrita: textList, propor: textList, proibido: textList }).nullish(),
  credenciais: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'credentials are environment variable names')).nullish(),
  orcamento: z.object({
    modelo: z.string().nullish(),
    max_execucoes_dia: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(1).max(1000).optional()),
    max_usd_mes: optionalNumber,
    timeout_min: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().min(1).max(60).optional()),
  }).nullish(),
  dados: z.object({ links_permitidos: nameList }).nullish(),
  andon: textList,
});

/** Splits the optional leading `---`, the YAML and the body. */
function splitCard(raw: string): { yaml: string; body: string } {
  const lines = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length && lines[i]!.trim() === '') i++;
  if (lines[i]?.trim() === '---') i++;
  const start = i;
  while (i < lines.length && lines[i]!.trim() !== '---') i++;
  return { yaml: lines.slice(start, i).join('\n'), body: lines.slice(i + 1).join('\n').trim() };
}

export type ParseCardResult = { ok: true; card: AgentCard } | { ok: false; error: string };

export function parseCard(raw: string, file: string, env: Env = {}): ParseCardResult {
  const name = path.basename(file);
  try {
    const { yaml, body } = splitCard(raw);
    let data: unknown;
    try {
      data = parseYaml(interpolate(yaml, env));
    } catch (e) {
      if (e instanceof CardError) throw e;
      throw new CardError(`invalid YAML: ${(e as Error).message.split('\n')[0]}`);
    }
    const p = CardSchema.safeParse(data);
    if (!p.success) {
      throw new CardError(p.error.issues.map(i => `${i.path.join('.') || 'card'}: ${i.message}`).join('; '));
    }
    const d = p.data;
    if (d.nivel.trim() !== 'estagiario') throw new CardError(`nivel "${d.nivel}" is not supported yet (MVP: estagiario)`);
    const schedules = (d.gatilhos?.agenda ?? []).map(a => ({ cron: a.cron, request: a.pedido }));
    const events = (d.gatilhos?.eventos ?? []).map(e => ({ event: e.evento, request: e.pedido }));
    if ((schedules.length || events.length) && !(d.gatilhos?.canais ?? []).length) {
      throw new CardError('gatilhos.agenda/eventos need at least one channel in gatilhos.canais (the answer is posted there)');
    }
    const builtin = d.ferramentas?.builtin ?? [];
    const bad = builtin.filter(t => !MVP_BUILTIN_TOOLS.includes(t));
    if (bad.length) throw new CardError(`built-in tool not allowed in the MVP: ${bad.join(', ')} (allowed: ${MVP_BUILTIN_TOOLS.join(', ')})`);
    const mcp: AgentCard['tools']['mcp'] = {};
    for (const [srv, v] of Object.entries(d.ferramentas?.mcp ?? {})) mcp[srv] = { allow: v.allow, deny: v.deny };
    return {
      ok: true,
      card: {
        id: d.id,
        name: d.nome,
        role: d.cargo,
        persona: { avatar: d.persona?.avatar ?? undefined, tone: d.persona?.tom ?? undefined },
        level: 'intern',
        goal: d.objetivo_continuo,
        areas: d.areas,
        triggers: { channels: d.gatilhos?.canais ?? [], mention: d.gatilhos?.mencao ?? true, schedules, events },
        tools: { builtin, mcp },
        permissions: { write: d.permissoes?.escrita ?? [], propose: d.permissoes?.propor ?? [], forbidden: d.permissoes?.proibido ?? [] },
        credentials: d.credenciais ?? [],
        budget: {
          model: d.orcamento?.modelo?.trim() || 'sonnet',
          maxRunsDay: d.orcamento?.max_execucoes_dia,
          maxUsdMonth: d.orcamento?.max_usd_mes,
          timeoutMin: d.orcamento?.timeout_min ?? 5,
        },
        data: { allowedLinks: d.dados?.links_permitidos ?? [] },
        andon: d.andon,
        prompt: body,
        file,
      },
    };
  } catch (e) {
    if (e instanceof CardError) return { ok: false, error: `${name}: ${e.message}` };
    throw e;
  }
}

export interface Roster { cards: AgentCard[]; errors: Array<{ file: string; error: string }> }

/** Loads every `*.md` card in the directory (a missing directory means an empty roster). */
export function loadRoster(dir: string, env: Env = {}): Roster {
  const roster: Roster = { cards: [], errors: [] };
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.md') && f.toLowerCase() !== 'readme.md' && !f.startsWith('_')).sort();
  } catch {
    return roster;
  }
  for (const f of files) {
    const file = path.join(dir, f);
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (e) {
      roster.errors.push({ file, error: `${f}: ${(e as Error).message}` });
      continue;
    }
    const r = parseCard(raw, file, env);
    if (!r.ok) roster.errors.push({ file, error: r.error });
    else if (roster.cards.some(c => c.id === r.card.id)) roster.errors.push({ file, error: `${f}: duplicate agent id "${r.card.id}"` });
    else roster.cards.push(r.card);
  }
  return roster;
}
