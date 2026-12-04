import { describe, expect, it } from 'vitest';
import { HttpError } from '../util/http.js';
import { azureCostFetcher, azureQueryBody, parseAzureRows } from './azure-cost.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const opts = { tenantId: 't', clientId: 'c', clientSecret: 'shh', subscriptionId: 's', apiVersion: '2023-03-01' };
const result = { properties: { columns: [{ name: 'Cost' }, { name: 'BillingMonth' }, { name: 'Currency' }], rows: [[10.5, '2026-11-01T00:00:00', 'USD'], [3, '2026-12-01T00:00:00', 'USD']] } };

function fake(status: number) {
  const calls: Array<{ url: string; method?: string }> = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init?.method ? { method: init.method } : {}) });
    if (url.includes('login.microsoftonline.com')) return json({ access_token: 'tok', expires_in: 3600 });
    return json(result, status);
  };
  return { fetcher, calls };
}

describe('azure cost', () => {
  it('parses columns into one amount per month and currency', () => {
    expect(parseAzureRows(result)).toEqual([{ month: '2026-11', amount: 10.5, currency: 'USD' }, { month: '2026-12', amount: 3, currency: 'USD' }]);
    expect(parseAzureRows({ properties: { columns: [{ name: 'Other' }], rows: [[1]] } })).toEqual([]);
  });

  it('query covers 6 months from the first day', () => {
    const b = azureQueryBody(Date.UTC(2026, 11, 4), 6);
    expect(b.timePeriod.from).toBe('2026-07-01T00:00:00Z');
    expect(b.dataset.granularity).toBe('Monthly');
  });

  it('fetches with a fake fetcher (POST only to the query endpoint)', async () => {
    const f = fake(200);
    const rows = await azureCostFetcher(opts, f.fetcher)(Date.UTC(2026, 11, 4), 6);
    expect(rows).toHaveLength(2);
    const q = f.calls.find(c => c.url.includes('CostManagement'))!;
    expect(q.url).toContain('api-version=2023-03-01');
    expect(q.method).toBe('POST');
  });

  it('403 is a scope error and 429 carries status 429', async () => {
    const e403 = await azureCostFetcher(opts, fake(403).fetcher)(0, 6).catch((e: unknown) => e);
    expect((e403 as HttpError).status).toBe(403);
    expect((e403 as Error).message).not.toContain('shh');
    const e429 = await azureCostFetcher(opts, fake(429).fetcher)(0, 6).catch((e: unknown) => e);
    expect((e429 as HttpError).status).toBe(429);
  });
});
