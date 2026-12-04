import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSloFile, parseSloFile } from './file.js';

const mask = (s: string) => ({ text: s.replace(/secret-\w+/g, '***'), total: 0 });
const valid = { slos: [
  { id: 'api', name: 'API', objective: 99.9, source: { type: 'incidents' } },
  { id: 'web', name: 'Web', objective: 99.5, windowDays: 7, source: { type: 'prometheus', errorRatio: 'sum(rate(e[$window]))/sum(rate(t[$window]))' } },
  { id: 'inf', name: 'Infra', objective: 99, source: { type: 'infra', resourceRe: '^api-' } },
] };

describe('parseSloFile', () => {
  it('accepts the three sources and applies defaults', () => {
    const r = parseSloFile(JSON.stringify(valid));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.slos[0]!.windowDays).toBe(28);
      expect(r.slos[0]!.source).toEqual({ type: 'incidents', services: [], severities: ['sev1', 'sev2'] });
    }
  });
  it('rejects invalid JSON, objective out of range, window out of range, duplicate ids, bad regex', () => {
    expect(parseSloFile('{nope')).toEqual({ ok: false, error: 'SLO file is not valid JSON' });
    const bad = (patch: object) => parseSloFile(JSON.stringify({ slos: [{ ...valid.slos[0], ...patch }] })).ok;
    expect(bad({ objective: 89 })).toBe(false);
    expect(bad({ objective: 99.9999 })).toBe(false);
    expect(bad({ windowDays: 91 })).toBe(false);
    expect(bad({ windowDays: 0 })).toBe(false);
    expect(bad({ source: { type: 'infra', resourceRe: '(' } })).toBe(false);
    expect(bad({ source: { type: 'other' } })).toBe(false);
    expect(parseSloFile(JSON.stringify({ slos: [valid.slos[0], valid.slos[0]] })).ok).toBe(false);
  });
  it('error does not echo the file content', () => {
    const r = parseSloFile(JSON.stringify({ slos: [{ id: 'a', name: 'secret-123', objective: 1, source: { type: 'incidents' } }] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).not.toContain('secret-123');
  });
});

describe('loadSloFile', () => {
  it('reads from disk; unreadable file is an error, not a throw', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-slo-'));
    const f = path.join(dir, 'slo.json');
    fs.writeFileSync(f, JSON.stringify(valid));
    expect(loadSloFile(f, mask).ok).toBe(true);
    expect(loadSloFile(path.join(dir, 'missing.json'), mask)).toEqual({ ok: false, error: 'SLO file is not readable' });
  });
});
