import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { OfficeEvents, type DeckEvent } from '../office/events.js';
import { DeckStore } from '../store/store.js';
import { SyncService } from './service.js';

const node = (state: 'OPEN' | 'MERGED', mergedAt: string | null) => ({
  id: 'p1', number: 7, title: 'Fix billing for ana@example.com', url: 'https://github.com/acme/api/pull/7', body: '', state, isDraft: false,
  createdAt: '2026-11-15T10:00:00Z', updatedAt: '2026-11-16T10:00:00Z', mergedAt, baseRefName: 'main', headRefName: 'fix', reviewDecision: null,
  additions: 1, deletions: 1, author: { login: 'ana' }, repository: { nameWithOwner: 'acme/api' },
  reviews: { totalCount: 0, nodes: [] }, labels: { nodes: [] }, commits: { nodes: [] }, timelineItems: { nodes: [] }, closingIssuesReferences: { nodes: [] },
});

describe('SyncService office events', () => {
  it('announces pr_merged for merged PRs only, masked, with the PR url as id', () => {
    const store = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'none' });
    const bus = new OfficeEvents();
    const got: DeckEvent[] = [];
    bus.on(e => { got.push(e); });
    const sync = new SyncService(parseConfig({ STORAGE: 'none' }), store, s => ({ text: s.replace(/\S+@\S+/g, '[email]') }) as never, { warn: () => undefined, error: () => undefined }, { events: bus });
    const toSynced = (sync as unknown as { toSyncedPr(pr: unknown, names: Map<string, string>): unknown }).toSyncedPr.bind(sync);
    toSynced(node('OPEN', null), new Map());
    toSynced(node('MERGED', '2026-11-16T11:00:00Z'), new Map());
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'pr_merged', id: 'https://github.com/acme/api/pull/7', at: Date.parse('2026-11-16T11:00:00Z') });
    expect(got[0]!.payload).toMatchObject({ repo: 'acme/api', number: 7, title: 'Fix billing for [email]', base: 'main' });
  });
});
