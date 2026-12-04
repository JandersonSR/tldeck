// DigitalOcean billing, read-only: GET /v2/customers/my/balance (month to date) and /invoices (closed months).
// Needs the billing:read scope; without it the source is shown as not available.
import { z } from 'zod';
import { getJson, type Fetcher } from '../util/http.js';

const API = 'https://api.digitalocean.com';
const Balance = z.object({ month_to_date_usage: z.string(), generated_at: z.string().optional() });
const Invoices = z.object({ invoices: z.array(z.object({ invoice_period: z.string().optional(), amount: z.string().optional() })).default([]) });

export interface MonthAmount { month: string; amount: number }

export const parseAmount = (s: string | undefined): number | null => {
  const n = s === undefined ? NaN : Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function parseBalance(raw: z.infer<typeof Balance>, fallbackMonth: string): MonthAmount | null {
  const amount = parseAmount(raw.month_to_date_usage);
  if (amount === null) return null;
  const month = /^\d{4}-\d{2}/.test(raw.generated_at ?? '') ? raw.generated_at!.slice(0, 7) : fallbackMonth;
  return { month, amount };
}

export function parseInvoices(raw: z.infer<typeof Invoices>): MonthAmount[] {
  const out: MonthAmount[] = [];
  for (const i of raw.invoices) {
    const amount = parseAmount(i.amount);
    if (amount !== null && /^\d{4}-\d{2}$/.test(i.invoice_period ?? '')) out.push({ month: i.invoice_period!, amount });
  }
  return out;
}

/** Month to date plus the closed months from the invoices. Throws HttpError (403 = missing billing:read). */
export async function fetchDigitalOceanCosts(fetcher: Fetcher, token: string, fallbackMonth: string): Promise<{ mtd: MonthAmount | null; invoices: MonthAmount[] }> {
  const h = { Authorization: `Bearer ${token}` };
  const mtd = parseBalance(await getJson(fetcher, `${API}/v2/customers/my/balance`, h, Balance), fallbackMonth);
  const invoices = parseInvoices(await getJson(fetcher, `${API}/v2/customers/my/invoices`, h, Invoices).catch(() => ({ invoices: [] })));
  return { mtd, invoices };
}
