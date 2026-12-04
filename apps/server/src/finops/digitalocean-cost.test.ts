import { describe, expect, it } from 'vitest';
import { HttpError } from '../util/http.js';
import { fetchDigitalOceanCosts, parseAmount, parseBalance, parseInvoices } from './digitalocean-cost.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('digitalocean cost', () => {
  it('parses strings into numbers', () => {
    expect(parseAmount('12.34')).toBe(12.34);
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount(undefined)).toBeNull();
  });

  it('balance month comes from generated_at', () => {
    expect(parseBalance({ month_to_date_usage: '5.50', generated_at: '2026-12-04T10:00:00Z' }, '2026-01')).toEqual({ month: '2026-12', amount: 5.5 });
  });

  it('invoices keep only valid periods', () => {
    expect(parseInvoices({ invoices: [{ invoice_period: '2026-11', amount: '20.00' }, { amount: '1' }, { invoice_period: '2026-10', amount: 'x' }] })).toEqual([{ month: '2026-11', amount: 20 }]);
  });

  it('fetches read-only with a fake fetcher and never needs the network', async () => {
    const calls: string[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      return url.endsWith('/balance') ? json({ month_to_date_usage: '3.00', generated_at: '2026-12-04T00:00:00Z' }) : json({ invoices: [{ invoice_period: '2026-11', amount: '9.00' }] });
    };
    const r = await fetchDigitalOceanCosts(fetcher, 'tok', '2026-12');
    expect(r.mtd?.amount).toBe(3);
    expect(r.invoices).toHaveLength(1);
    expect(calls.every(c => c.startsWith('GET '))).toBe(true);
  });

  it('403 surfaces as a scope error without the token in the message', async () => {
    const err = await fetchDigitalOceanCosts(async () => json({}, 403), 'secret-token', '2026-12').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(403);
    expect((err as Error).message).not.toContain('secret-token');
  });
});
