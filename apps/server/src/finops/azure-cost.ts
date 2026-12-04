// Azure Cost Management, read-only: one query returns 6 months, monthly, in the billing currency.
// Needs the Cost Management Reader (or Reader) role; Monitoring Reader is not enough.
import { z } from 'zod';
import { azureAuth } from '../infra/azure.js';
import { postJson, type Fetcher } from '../util/http.js';

const ARM = 'https://management.azure.com';
const Query = z.object({
  properties: z.object({
    columns: z.array(z.object({ name: z.string() })).default([]),
    rows: z.array(z.array(z.unknown())).default([]),
  }),
});
export type AzureQuery = z.infer<typeof Query>;

export interface AzureMonth { month: string; amount: number; currency: string }

/** Columns + rows → one amount per month (rows of the same month and currency are added). */
export function parseAzureRows(q: AzureQuery): AzureMonth[] {
  const cols = q.properties.columns.map(c => c.name.toLowerCase());
  const cost = cols.findIndex(c => c === 'cost' || c === 'pretaxcost' || c === 'totalcost');
  const when = cols.findIndex(c => c === 'billingmonth' || c === 'usagedate');
  const cur = cols.indexOf('currency');
  if (cost < 0 || when < 0) return [];
  const acc = new Map<string, AzureMonth>();
  for (const row of q.properties.rows) {
    const amount = Number(row[cost]);
    const raw = String(row[when] ?? '');
    const month = /^\d{4}-\d{2}/.test(raw) ? raw.slice(0, 7) : /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}` : '';
    if (!month || !Number.isFinite(amount)) continue;
    const currency = cur >= 0 && typeof row[cur] === 'string' ? String(row[cur]).toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(currency)) continue;
    const key = `${month}|${currency}`;
    const prev = acc.get(key);
    if (prev) prev.amount += amount; else acc.set(key, { month, amount, currency });
  }
  return [...acc.values()];
}

/** Body of the query: ActualCost, monthly, from the 1st of the month `months - 1` months back until today (UTC). */
export function azureQueryBody(nowMs: number, months: number) {
  const now = new Date(nowMs);
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
  return {
    type: 'ActualCost', timeframe: 'Custom',
    timePeriod: { from: `${from.toISOString().slice(0, 10)}T00:00:00Z`, to: `${now.toISOString().slice(0, 10)}T23:59:59Z` },
    dataset: { granularity: 'Monthly', aggregation: { totalCost: { name: 'Cost', function: 'Sum' } } },
  };
}

export interface AzureCostOpts { tenantId: string; clientId: string; clientSecret: string; subscriptionId: string; apiVersion: string }

/** Throws HttpError: 401/403 = missing role, 429 = rate limit (the caller keeps the last snapshot). */
export function azureCostFetcher(opts: AzureCostOpts, fetcher: Fetcher): (nowMs: number, months: number) => Promise<AzureMonth[]> {
  const auth = azureAuth(opts, fetcher);
  const url = `${ARM}/subscriptions/${encodeURIComponent(opts.subscriptionId)}/providers/Microsoft.CostManagement/query?api-version=${encodeURIComponent(opts.apiVersion)}`;
  return async (nowMs, months) => {
    const h = { Authorization: `Bearer ${await auth()}` };
    return parseAzureRows(await postJson(fetcher, url, h, azureQueryBody(nowMs, months), Query));
  };
}
