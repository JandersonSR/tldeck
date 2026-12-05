import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { OfficeEvents, type DeckEvent } from '../office/events.js';
import { DeckStore } from '../store/store.js';
import { InfraService } from './service.js';
import type { InfraProvider, InfraSnapshot } from './types.js';

const MIN = 60_000;
const T0 = Date.parse('2026-11-16T12:00:00Z');
const api = (cpu: number) => ({ id: 'heroku:app:1', provider: 'heroku' as const, kind: 'app', name: 'api-prod', status: 'ok' as const, metrics: { cpu } });

describe('InfraService office events', () => {
  it('emits deploy_done, infra_alert and incident_opened once, masked, with stable ids', async () => {
    const store = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
    await store.connect();
    let snap: InfraSnapshot = {
      resources: [api(95)],
      alerts: [{ fingerprint: 'g:lat', provider: 'heroku', title: 'Latency high for ana@example.com', severity: 'critical', startedAt: new Date(T0).toISOString(), resourceName: 'api-prod' }],
      deploys: [{ key: 'heroku:1:v42', provider: 'heroku', resourceId: 'heroku:app:1', resourceName: 'api-prod', version: 'v42', status: 'succeeded', at: new Date(T0 - MIN).toISOString() },
        { key: 'heroku:1:v43', provider: 'heroku', resourceId: 'heroku:app:1', resourceName: 'api-prod', version: 'v43', status: 'failed', at: new Date(T0 - MIN).toISOString() }],
    };
    const p: InfraProvider = { id: 'heroku', label: 'Fake', poll: async () => snap };
    const bus = new OfficeEvents();
    const got: DeckEvent[] = [];
    bus.on(e => { got.push(e); });
    const svc = new InfraService(parseConfig({ STORAGE: 'sqlite' }), store, s => ({ text: s.replace(/\S+@\S+/g, '[email]') }), { warn: () => undefined, error: () => undefined }, [p], bus);
    await svc.pollOnce(T0);
    snap = { ...snap, resources: [api(96)] };
    await svc.pollOnce(T0 + MIN);
    const kinds = got.map(e => e.kind).sort();
    expect(kinds).toEqual(['deploy_done', 'incident_opened', 'infra_alert']); // the failed deploy emits nothing; nothing repeats on the next read
    const alert = got.find(e => e.kind === 'infra_alert')!;
    expect(alert.payload).toMatchObject({ severity: 'critical', resource: 'api-prod', title: 'Latency high for [email]' });
    expect(got.find(e => e.kind === 'deploy_done')!.payload).toMatchObject({ version: 'v42', resource: 'api-prod' });
    expect(got.find(e => e.kind === 'incident_opened')!.payload).toMatchObject({ severity: 'sev2', source: 'infra' });
    await store.close();
  });
});
