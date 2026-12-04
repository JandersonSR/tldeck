// One list of "what needs attention" gathered from the process-signal services (risk, merge, flow, CI, SLO).
import type { FastifyInstance } from 'fastify';
import type { AttentionItem, AttentionSource } from '../insights/contracts.js';

export async function attentionRoutes(app: FastifyInstance, opts: { sources: AttentionSource[] }): Promise<void> {
  app.get('/api/attention', async () => {
    const settled = await Promise.allSettled(opts.sources.map(s => s.attention()));
    const items: AttentionItem[] = settled.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
    // danger first; stable inside each tone
    return { items: [...items.filter(i => i.tone === 'danger'), ...items.filter(i => i.tone !== 'danger')] };
  });
}
