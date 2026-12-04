// Read-only feed for the shared PR deploy panel (it reads the deck over HTTP, never the database).
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { PrsRepo, type TrackedIssue } from '../store/prs-repo.js';
import type { DeckStore } from '../store/store.js';

export interface PanelPrDto {
  url: string; title: string; owner: string; author?: string; status: string; state: string; repo?: string; base?: string;
}
export interface PanelIssueDto {
  id: string; title: string; reference?: string; key: string; owner: string; team?: string;
  deployDate: string; status: string; mergedAt: string | null; createdAt: string; updatedAt: string; panelSharedAt: string | null;
  prs: PanelPrDto[];
}

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const sha = (s: string) => crypto.createHash('sha256').update(s).digest();

export function toPanelIssue(d: TrackedIssue): PanelIssueDto {
  return {
    id: String(d._id), title: d.title, ...(d.reference ? { reference: d.reference } : {}), key: d.key, owner: d.owner,
    ...(d.team ? { team: d.team } : {}), deployDate: d.deployDate!, status: d.status,
    mergedAt: iso(d.mergedAt), createdAt: iso(d.createdAt)!, updatedAt: iso(d.updatedAt)!, panelSharedAt: iso(d.panelSharedAt),
    prs: d.prs.map(p => ({
      url: p.url, title: p.title, owner: p.owner, ...(p.author ? { author: p.author } : {}), status: p.status, state: p.state,
      ...(p.repo ? { repo: p.repo } : {}), ...(p.base ? { base: p.base } : {}),
    })),
  };
}

export async function panelRoutes(app: FastifyInstance, opts: { store: DeckStore; token: string | undefined }): Promise<void> {
  const { store, token } = opts;
  const repo = new PrsRepo(store);

  app.get('/api/panel/issues', async (req, reply) => {
    if (token) {
      const given = req.headers['x-panel-token'];
      const ok = typeof given === 'string' && crypto.timingSafeEqual(sha(given), sha(token));
      if (!ok) return reply.code(401).send({ error: 'invalid panel token' });
    }
    reply.header('Cache-Control', 'no-store');
    const generatedAt = new Date().toISOString();
    if (!store.configured) return { items: [], generatedAt };
    await store.connect();
    return { items: (await repo.listPanelShared()).map(toPanelIssue), generatedAt };
  });
}
