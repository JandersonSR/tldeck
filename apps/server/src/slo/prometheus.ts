// Instant PromQL query, read-only. Direct (PROMETHEUS_URL) or through a Grafana datasource proxy (datasourceUid + GRAFANA_*).
// Errors come from getJson: host and a short reason only, never the token or the body.
import { z } from 'zod';
import { getJson, type Fetcher } from '../infra/http.js';

export interface PromTarget { url: string; token?: string | undefined; proxyUid?: string | undefined }

const Result = z.object({
  status: z.literal('success'),
  data: z.object({ result: z.array(z.object({ value: z.tuple([z.number(), z.string()]) }).passthrough()) }).passthrough(),
}).passthrough();

/** Replaces every `$window` in the expression (PromQL range such as 28d). */
export const withWindow = (expr: string, window: string): string => expr.replace(/\$window/g, window);

/** First sample of the instant vector as a number; empty or NaN → null. */
export async function queryRatio(fetcher: Fetcher, target: PromTarget, expr: string): Promise<number | null> {
  const q = encodeURIComponent(expr);
  const url = target.proxyUid
    ? `${target.url}/api/datasources/proxy/uid/${encodeURIComponent(target.proxyUid)}/api/v1/query?query=${q}`
    : `${target.url}/api/v1/query?query=${q}`;
  const headers: Record<string, string> = target.token ? { Authorization: `Bearer ${target.token}` } : {};
  const r = await getJson(fetcher, url, headers, Result);
  const v = r.data.result[0] ? Number(r.data.result[0].value[1]) : NaN;
  return Number.isFinite(v) ? v : null;
}
