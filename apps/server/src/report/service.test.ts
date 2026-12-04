import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import type { Alert } from '../notify/alert-hub.js';
import { DeckStore } from '../store/store.js';
import { ReportService, type ReportDeps } from './service.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-report-svc-'));
const empty = {
  risk: { summary: async () => ({ open: 0, high: 0, items: [] }) },
  flow: { summary: async () => ({ wipLimit: null, overLimit: [], stale: [] }) },
  ci: { summary: async () => ({ configured: false, workflows: 0, failureRate: null, flakyRuns: 0, p85DurationMs: null, worst: [] }) },
  slo: { summary: async () => ({ configured: false, items: [] }) },
  infra: {},
} as unknown as ReportDeps;

let store: DeckStore;
beforeAll(async () => {
  store = new DeckStore(parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'd.db') }).mongo);
  await store.connect();
});
afterAll(async () => { await store.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('ReportService.tick', () => {
  const sent: Alert[] = [];
  const hub = { send: async (a: Alert) => { sent.push(a); return true; } };
  const svc = (at: string | undefined) => new ReportService(parseConfig({ AGENT_BOARD_DB: 'x', ...(at ? { REPORT_NOTIFY_AT: at } : {}), TEAM_TZ_OFFSET_MIN: '0' }), store, hub, empty);

  it('off without REPORT_NOTIFY_AT', async () => {
    expect(await svc(undefined).tick(Date.parse('2026-11-30T10:00:00Z'))).toBe(false);
  });

  it('only on Monday, after the time, and once per week', async () => {
    const s = svc('09:00');
    expect(await s.tick(Date.parse('2026-12-01T10:00:00Z'))).toBe(false); // Tuesday
    expect(await s.tick(Date.parse('2026-11-30T08:00:00Z'))).toBe(false); // Monday, too early
    expect(await s.tick(Date.parse('2026-11-30T09:30:00Z'))).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'weekly_report', tag: 'report:2026-11-23' });
    expect(await s.tick(Date.parse('2026-11-30T10:00:00Z'))).toBe(false);
    expect(sent).toHaveLength(1);
  });
});
