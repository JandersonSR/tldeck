import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRoster, parseCard } from './roster.js';

const EXAMPLES = path.resolve(import.meta.dirname, '../../../../docs/agent-office/agentes');
const read = (f: string) => fs.readFileSync(path.join(EXAMPLES, f), 'utf8');

const MIN = (extra = '') => `---
id: ${extra.includes('id:') ? 'x' : 'bot-a'}
nome: A
cargo: Role
nivel: estagiario
objetivo_continuo: Do things
${extra}
---
Body`;

describe('roster', () => {
  it('loads the real support example (leading comments, one-key andon maps, interpolation)', () => {
    const r = parseCard(read('suporte-n1.example.md'), 'suporte-n1.example.md', { OFFICE_MAX_USD_PER_AGENT_MONTH: '12.5' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.card;
    expect(c.id).toBe('suporte-n1');
    expect(c.level).toBe('intern');
    expect(c.triggers).toEqual({ channels: ['support'], mention: true, schedules: [], events: [] });
    expect(c.tools.builtin).toEqual([]);
    expect(c.tools.mcp.knowledge!.allow).toContain('kb_lookup');
    expect(c.tools.mcp.knowledge!.deny).toEqual(['code_read_at_ref', 'code_grep_at_ref']);
    expect(c.budget).toMatchObject({ model: 'sonnet', maxRunsDay: 60, maxUsdMonth: 12.5, timeoutMin: 4 });
    expect(c.andon.length).toBe(6);
    expect(c.permissions.forbidden.length).toBe(3);
    expect(c.prompt).toMatch(/^# Papel/);
  });

  it('empty variable becomes null (no monthly cap)', () => {
    const r = parseCard(read('suporte-n1.example.md'), 'suporte-n1.example.md', {});
    expect(r.ok && r.card.budget.maxUsdMonth).toBeUndefined();
  });

  it('loads the real sentinel example, with andon written as one-key maps', () => {
    const r = parseCard(read('sentinela.example.md'), 'sentinela.example.md', {});
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.card.id).toBe('sentinela');
      expect(Object.keys(r.card.tools.mcp)).toEqual(['tldeck', 'panels', 'knowledge']);
      expect(r.card.andon[0]).toMatch(/^fonte indisponível/);
    }
  });

  it('loads every example card that is valid for the MVP; the Read/Grep/Glob ones too', () => {
    const roster = loadRoster(EXAMPLES, {});
    expect(roster.cards.map(c => c.id)).toEqual(expect.arrayContaining(['suporte-n1', 'sentinela', 'revisor', 'cartografo', 'secretario', 'chefe-de-gabinete']));
    expect(roster.errors).toEqual([]);
  });

  it('refuses a variable outside OFFICE_*', () => {
    const r = parseCard(MIN('credenciais: [${GITHUB_TOKEN}]'), 'a.md', { GITHUB_TOKEN: 'x' });
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).not.toContain('"x"');
  });

  it('does not interpolate inside comments', () => {
    expect(parseCard(MIN('# ${SECRET} here'), 'a.md', {}).ok).toBe(true);
  });

  it('rejects Bash and other built-in tools', () => {
    const r = parseCard(MIN('ferramentas:\n  builtin: [Read, Bash]'), 'a.md', {});
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toMatch(/Bash/);
  });

  it('rejects levels other than estagiario', () => {
    const r = parseCard(MIN().replace('estagiario', 'pleno'), 'a.md', {});
    expect(r).toMatchObject({ ok: false });
  });

  it('rejects missing required keys and unknown keys are ignored', () => {
    expect(parseCard('---\nid: a\n---\n', 'a.md', {})).toMatchObject({ ok: false });
    expect(parseCard(MIN('whatever: 1'), 'a.md', {}).ok).toBe(true);
  });

  it('maps agenda and eventos (Portuguese keys) to schedules and events', () => {
    const r = parseCard(MIN(`gatilhos:
  canais: [support]
  agenda:
    - cron: "0 9 * * 1-5"
      pedido: "Summarize yesterday."
  eventos:
    - evento: pr_merged
      pedido: "Update the map."
    - evento: webhook:ci:push
      pedido: "Check the build."`), 'a.md', {});
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.card.triggers.schedules).toEqual([{ cron: '0 9 * * 1-5', request: 'Summarize yesterday.' }]);
      expect(r.card.triggers.events).toEqual([{ event: 'pr_merged', request: 'Update the map.' }, { event: 'webhook:ci:push', request: 'Check the build.' }]);
    }
    const plain = parseCard(MIN('gatilhos:\n  canais: [support]'), 'a.md', {});
    expect(plain.ok && plain.card.triggers).toEqual({ channels: ['support'], mention: true, schedules: [], events: [] });
  });

  it('areas: optional list of names, lowercased and deduplicated; invalid names are rejected', () => {
    const none = parseCard(MIN(), 'a.md', {});
    expect(none.ok && none.card.areas).toEqual([]);
    const ok = parseCard(MIN('areas: [Billing, docs_1, billing]'), 'a.md', {});
    expect(ok.ok && ok.card.areas).toEqual(['billing', 'docs_1']);
    const bad = parseCard(MIN('areas: ["a b"]'), 'a.md', {});
    expect(!bad.ok && bad.error).toMatch(/a\.md: areas\.0/);
    expect(parseCard(MIN('areas: billing'), 'a.md', {}).ok).toBe(false);
  });

  it('invalid cron, unknown event kinds and missing channels make the card invalid with a clear error', () => {
    const bad = (g: string) => { const r = parseCard(MIN(`gatilhos:\n${g}`), 'a.md', {}); return r.ok ? '' : r.error; };
    expect(bad('  canais: [s]\n  agenda:\n    - cron: "61 9 * * *"\n      pedido: x')).toMatch(/a\.md: gatilhos\.agenda\.0\.cron: invalid cron "61 9 \* \* \*": minute out of range/);
    expect(bad('  canais: [s]\n  agenda:\n    - cron: "* * *"\n      pedido: x')).toMatch(/expected 5 fields/);
    expect(bad('  canais: [s]\n  agenda:\n    - cron: "0 9 * * *"')).toMatch(/gatilhos\.agenda\.0\.pedido/);
    expect(bad('  canais: [s]\n  eventos:\n    - evento: pr_opened\n      pedido: x')).toMatch(/unknown event "pr_opened"/);
    expect(bad('  canais: [s]\n  eventos:\n    - evento: "webhook:"\n      pedido: x')).toMatch(/unknown event/);
    expect(bad('  agenda:\n    - cron: "0 9 * * *"\n      pedido: x')).toMatch(/need at least one channel/);
    expect(bad('  canais: [s]\n  eventos: [pr_merged]')).toMatch(/gatilhos\.eventos/);
  });

  it('duplicate id is an error on the second file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-'));
    try {
      fs.writeFileSync(path.join(dir, 'a.md'), MIN());
      fs.writeFileSync(path.join(dir, 'b.md'), MIN());
      const r = loadRoster(dir, {});
      expect(r.cards.length).toBe(1);
      expect(r.errors[0]!.error).toMatch(/duplicate/);
      expect(loadRoster(path.join(dir, 'missing'), {})).toEqual({ cards: [], errors: [] });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
