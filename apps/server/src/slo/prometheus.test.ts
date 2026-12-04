import { describe, expect, it } from 'vitest';
import { queryRatio, withWindow } from './prometheus.js';

const ok = (value: string | null) => async () => new Response(JSON.stringify({ status: 'success', data: { resultType: 'vector', result: value === null ? [] : [{ metric: {}, value: [1, value] }] } }), { status: 200 });

describe('prometheus', () => {
  it('replaces every $window', () => {
    expect(withWindow('a[$window]/b[$window]', '28d')).toBe('a[28d]/b[28d]');
  });
  it('queries directly with an optional Bearer and encodes the expression', async () => {
    const calls: Array<{ url: string; auth?: string }> = [];
    const f = async (url: string, init?: RequestInit) => { calls.push({ url, auth: (init?.headers as Record<string, string>).Authorization }); return ok('0.002')(); };
    expect(await queryRatio(f, { url: 'http://prom:9090', token: 'tok' }, 'sum(a)/sum(b)')).toBe(0.002);
    expect(calls[0]).toEqual({ url: 'http://prom:9090/api/v1/query?query=sum(a)%2Fsum(b)', auth: 'Bearer tok' });
    await queryRatio(f, { url: 'http://prom:9090' }, 'x');
    expect(calls[1]!.auth).toBeUndefined();
  });
  it('goes through the Grafana datasource proxy when a uid is given', async () => {
    let seen = '';
    const f = async (url: string) => { seen = url; return ok('0')(); };
    await queryRatio(f, { url: 'http://g', token: 't', proxyUid: 'abc' }, 'x');
    expect(seen).toBe('http://g/api/datasources/proxy/uid/abc/api/v1/query?query=x');
  });
  it('empty result and NaN give null', async () => {
    expect(await queryRatio(ok(null), { url: 'http://p' }, 'x')).toBeNull();
    expect(await queryRatio(ok('NaN'), { url: 'http://p' }, 'x')).toBeNull();
  });
  it('errors never carry the token', async () => {
    const f = async () => new Response('denied tok-SECRET', { status: 403 });
    await expect(queryRatio(f, { url: 'http://p:9090', token: 'tok-SECRET' }, 'x')).rejects.toThrow(/p:9090: token without permission/);
    await expect(queryRatio(f, { url: 'http://p:9090', token: 'tok-SECRET' }, 'x')).rejects.not.toThrow(/tok-SECRET/);
  });
});
