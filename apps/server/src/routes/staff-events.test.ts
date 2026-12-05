import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { OfficeEvents, type DeckEvent } from '../office/events.js';
import { DeckStore } from '../store/store.js';
import { staffRoutes } from './staff.js';

describe('incident creation emits incident_opened', () => {
  it('a manual incident reaches the office bus with a masked title', async () => {
    const store = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
    const bus = new OfficeEvents();
    const got: DeckEvent[] = [];
    bus.on(e => { got.push(e); });
    const app = Fastify();
    await app.register(staffRoutes, { config: parseConfig({ STORAGE: 'sqlite' }), store, mask: (s: string) => ({ text: s.replace(/\S+@\S+/g, '[email]'), total: 0 }) as never, events: bus });
    const r = await app.inject({ method: 'POST', url: '/api/incidents', payload: { title: 'Outage reported by ana@example.com', severity: 'sev2', startedAt: new Date().toISOString() } });
    expect(r.statusCode).toBe(200);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'incident_opened', id: r.json().id, payload: { severity: 'sev2', source: 'manual', title: 'Outage reported by [email]' } });
    await app.close();
    await store.close();
  });
});
