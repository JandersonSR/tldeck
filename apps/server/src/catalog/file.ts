// Service catalog file (JSON, see docs/catalog.example.json). Owners are teams/roles, never people.
// An invalid file never throws: loadCatalog returns a short error (path: message), never the content.
import fs from 'node:fs';
import { z } from 'zod';
import type { CatalogService } from '../insights/contracts.js';

const Owner = z.object({
  team: z.string().min(1).max(80),
  role: z.string().min(1).max(80).optional(),
  contact: z.string().url().optional(),
}).strict();

const Service = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'id: lowercase letters, digits, ".", "_" or "-"'),
  name: z.string().min(1).max(120),
  repos: z.array(z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be "owner/name"')).max(50).default([]),
  owner: Owner,
  runbook: z.string().url().optional(),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(3),
  dependsOn: z.array(z.string().min(1)).default([]),
  aliases: z.array(z.string().min(1)).default([]),
  slos: z.array(z.string().min(1)).default([]),
}).strict();

export const CatalogFile = z.object({ services: z.array(Service).max(500) }).strict().superRefine((f, ctx) => {
  const ids = new Set<string>();
  f.services.forEach((s, i) => {
    if (ids.has(s.id)) ctx.addIssue({ code: 'custom', path: ['services', i, 'id'], message: `duplicate id "${s.id}"` });
    ids.add(s.id);
  });
  f.services.forEach((s, i) => s.dependsOn.forEach((d, j) => {
    if (!ids.has(d)) ctx.addIssue({ code: 'custom', path: ['services', i, 'dependsOn', j], message: `unknown service "${d}"` });
  }));
});

type Parsed = z.infer<typeof Service>;
const toService = (s: Parsed): CatalogService => ({
  id: s.id, name: s.name, repos: s.repos,
  owner: { team: s.owner.team, ...(s.owner.role ? { role: s.owner.role } : {}), ...(s.owner.contact ? { contact: s.owner.contact } : {}) },
  ...(s.runbook ? { runbook: s.runbook } : {}),
  tier: s.tier, dependsOn: s.dependsOn, aliases: s.aliases, slos: s.slos,
});

/** Warnings: a dependsOn cycle and a repo claimed by two services. */
function warningsFor(services: CatalogService[]): string[] {
  const warnings: string[] = [];
  const byId = new Map(services.map(s => [s.id, s]));
  const state = new Map<string, 1 | 2>();
  const cycles = new Set<string>();
  const visit = (id: string, stack: string[]): void => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      const loop = [...stack.slice(stack.indexOf(id)), id];
      cycles.add(loop.join(' -> '));
      return;
    }
    state.set(id, 1);
    for (const d of byId.get(id)?.dependsOn ?? []) visit(d, [...stack, id]);
    state.set(id, 2);
  };
  for (const s of services) visit(s.id, []);
  for (const c of cycles) warnings.push(`dependsOn cycle: ${c}`);
  const owners = new Map<string, string>();
  for (const s of services) {
    for (const r of s.repos) {
      const prev = owners.get(r);
      if (prev && prev !== s.id) warnings.push(`repo ${r} is listed in both "${prev}" and "${s.id}"`);
      else owners.set(r, s.id);
    }
  }
  return warnings;
}

export interface LoadedCatalog { catalog?: { services: CatalogService[] }; error?: string; warnings: string[] }

export function parseCatalog(text: string): LoadedCatalog {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { error: 'catalog file is not valid JSON', warnings: [] }; }
  const r = CatalogFile.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0]!;
    return { error: `${i.path.join('.') || 'root'}: ${i.message}`, warnings: [] };
  }
  const services = r.data.services.map(toService);
  return { catalog: { services }, warnings: warningsFor(services) };
}

export function loadCatalog(file: string): LoadedCatalog {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { error: 'catalog file is not readable', warnings: [] }; }
  return parseCatalog(text);
}

/** Union per service (catalog + env pairs); aliases map to the same repos. */
export function mergeServiceRepos(
  services: Array<Pick<CatalogService, 'id' | 'aliases' | 'repos'>>,
  envPairs: Array<{ service: string; repos: string[] }>,
): Array<{ service: string; repos: string[] }> {
  const out = new Map<string, Set<string>>();
  const canon = new Map<string, string>();
  for (const s of services) {
    canon.set(s.id.toLowerCase(), s.id);
    for (const a of s.aliases) canon.set(a.toLowerCase(), s.id);
    const set = out.get(s.id) ?? new Set<string>();
    s.repos.forEach(r => set.add(r));
    out.set(s.id, set);
  }
  for (const p of envPairs) {
    const key = canon.get(p.service.toLowerCase()) ?? p.service;
    const set = out.get(key) ?? new Set<string>();
    p.repos.forEach(r => set.add(r));
    out.set(key, set);
  }
  return [...out].map(([service, repos]) => ({ service, repos: [...repos] }));
}
