import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import type { Alert } from '../notify/alert-hub.js';
import { DeckStore } from '../store/store.js';
import { FinOpsService } from './service.js';

const log = { warn: () => undefined, error: () => undefined };
const mask = (s: string) => ({ text: s, total: 0 });
const NOW = Date.UTC(2026, 11, 10, 12);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function store() {
  const s = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
  await s.connect();
  return s;
}
const base = { STORAGE: 'sqlite', TEAM_TZ_OFFSET_MIN: '0' };
const mk = async (env: Record<string, string>, fetcher: (u: string, i?: RequestInit) => Promise<Response>, st?: DeckStore) => {
  const sent: Alert[] = [];
  const s = st ?? await store();
  const svc = new FinOpsService(parseConfig({ ...base, ...env }), s, { send: async a => { sent.push(a); return true; } }, mask, log, fetcher, () => NOW);
  return { svc, sent, s };
};
const noNet = async (): Promise<Response> => { throw new Error('network must not be used'); };

describe('FinOpsService', () => {
  it('AI cost from runs and the office ledger; no network with billing off', async () => {
    const { svc, s } = await mk({ FINOPS_AI_BUDGET_USD_MONTH: '10' }, noNet);
    await s.collection('deck_runs').insertOne({ kind: 'review', startedAt: new Date(NOW - 86_400_000), usage: { costUsd: 4 } } as never);
    await s.collection('deck_runs').insertOne({ kind: 'review', startedAt: new Date(NOW - 86_400_000), evalCaseId: 'e1', usage: { costUsd: 1 } } as never);
    await s.collection('deck_office_ledger').insertOne({ _id: 'l1', createdAt: new Date(NOW - 3_600_000), costUsd: 2, status: 'answered' } as never);
    await svc.refresh();
    const sum = await svc.summary();
    expect(sum.ai.usd).toBe(7);
    expect(sum.ai.byKind).toMatchObject({ review: 4, eval: 1, office: 2, task: 0 });
    expect(sum.ai.pct).toBe(70);
    expect(sum.trend).toHaveLength(6);
    expect(sum.cloud.lines).toEqual([]);
  });

  it('manual costs appear as lines and sum; other currencies are not mixed', async () => {
    const { svc } = await mk({ FINOPS_MANUAL_COSTS: 'heroku=12.5;other=3', FINOPS_CURRENCY: 'USD' }, noNet);
    const sum = await svc.summary();
    expect(sum.cloud.amount).toBe(15.5);
    expect(sum.cloud.lines.map(l => [l.source, l.kind])).toEqual([['heroku', 'manual'], ['other', 'manual']]);
  });

  it('cloud billing: DigitalOcean saved; 403 becomes unavailable with a hint', async () => {
    const ok = async (u: string) => (u.endsWith('/balance') ? json({ month_to_date_usage: '20.00', generated_at: '2026-12-10T00:00:00Z' }) : json({ invoices: [{ invoice_period: '2026-11', amount: '30.00' }] }));
    const { svc, s } = await mk({ FINOPS_CLOUD_BILLING: 'on', DIGITALOCEAN_TOKEN: 'tok' }, ok);
    await svc.refresh();
    let sum = await svc.summary();
    expect(sum.cloud.amount).toBe(20);
    expect(sum.trend.find(t => t.month === '2026-11')?.cloud).toBe(30);

    const denied = new FinOpsService(parseConfig({ ...base, FINOPS_CLOUD_BILLING: 'on', DIGITALOCEAN_TOKEN: 'tok' }), await store(), { send: async () => true }, mask, log, async () => json({}, 403), () => NOW);
    await denied.refresh();
    sum = await denied.summary();
    expect(sum.cloud.lines[0]).toMatchObject({ source: 'digitalocean', state: 'unavailable', amount: null });
    expect(sum.cloud.lines[0]!.hint).toContain('billing:read');
    expect(s).toBeDefined();
  });

  it('429 keeps the last snapshot', async () => {
    let status = 200;
    const f = async (u: string) => (status === 429 ? json({}, 429) : u.endsWith('/balance') ? json({ month_to_date_usage: '8.00', generated_at: '2026-12-10T00:00:00Z' }) : json({ invoices: [] }));
    const { svc } = await mk({ FINOPS_CLOUD_BILLING: 'on', DIGITALOCEAN_TOKEN: 'tok' }, f);
    await svc.refresh();
    status = 429;
    await svc.refresh();
    const sum = await svc.summary();
    expect(sum.cloud.amount).toBe(8);
    expect(sum.cloud.lines[0]!.state).toBe('ok');
  });

  it('budget alert fires once per threshold, even after a restart; attention reflects the level', async () => {
    const st = await store();
    const env = { FINOPS_AI_BUDGET_USD_MONTH: '10', FINOPS_ALERT_PCTS: '80,100' };
    const first = await mk(env, noNet, st);
    await st.collection('deck_runs').insertOne({ kind: 'task', startedAt: new Date(NOW - 86_400_000), usage: { costUsd: 8.5 } } as never);
    await first.svc.refresh();
    expect(first.sent).toHaveLength(1);
    expect(first.sent[0]).toMatchObject({ kind: 'finops_budget', tag: 'finops:ai:2026-12:80' });
    const again = await mk(env, noNet, st);
    await again.svc.refresh();
    expect(again.sent).toHaveLength(0);
    expect(await again.svc.attention()).toEqual([expect.objectContaining({ kind: 'budget_warn', tone: 'warning', vars: { scope: 'ai', pct: 85 }, to: 'metrics' })]);

    await st.collection('deck_runs').insertOne({ kind: 'task', startedAt: new Date(NOW - 3_600_000), usage: { costUsd: 2 } } as never);
    await again.svc.refresh();
    expect(again.sent.map(a => a.tag)).toEqual(['finops:ai:2026-12:100']);
    expect((await again.svc.attention())[0]).toMatchObject({ kind: 'budget_exceeded', tone: 'danger' });
  });

  it('start does nothing harmful and stop clears the timer', async () => {
    const { svc } = await mk({}, noNet);
    svc.start(); svc.stop();
  });
});
