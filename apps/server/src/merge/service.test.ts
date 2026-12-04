import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../config.js';
import { DeckStore } from '../store/store.js';
import { MergeRefused, MergeService } from './service.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-merge-'));
const URL = 'https://github.com/o/r/pull/7';
const SHA = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
let store: DeckStore;

beforeAll(async () => { store = new DeckStore(parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'd.db') }).mongo); await store.connect(); });
afterAll(async () => { await store.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function fakeGh(opts: { sha?: () => string; restError?: Error } = {}) {
  const puts: Array<{ method: string; path: string; body: unknown }> = [];
  const gh = {
    graphql: async (_q: string, _v: unknown, schema: { parse(x: unknown): unknown }) => {
      const oid = (opts.sha ?? (() => SHA))();
      return schema.parse({ repository: {
        viewerDefaultMergeMethod: 'SQUASH', squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true,
        pullRequest: {
          url: URL, title: 'Add x', state: 'OPEN', isDraft: false, baseRefName: 'main', headRefName: 'feat', headRefOid: oid,
          mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', author: { login: 'ann' },
          reviews: { nodes: [] }, commits: { nodes: [{ commit: { oid, statusCheckRollup: { state: 'SUCCESS' } } }] },
        },
      } });
    },
    rest: async (method: string, p: string, schema: { parse(x: unknown): unknown }, body: unknown) => {
      puts.push({ method, path: p, body });
      if (opts.restError) throw opts.restError;
      return schema.parse({ sha: 'c'.repeat(40), merged: true, message: 'ok' });
    },
  };
  return { gh: gh as never, puts };
}

function svc(enabled: boolean, gh: never) {
  const cfg = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'd.db'), ...(enabled ? { MERGE_AUTHORIZE: 'on' } : {}) });
  const hub = { send: vi.fn(async () => true) };
  const onMerged = vi.fn();
  const log = { warn: vi.fn(), error: vi.fn() };
  return { s: new MergeService(cfg, store, gh, t => ({ text: t, total: 0 }), log, hub, onMerged), hub, onMerged };
}
const audits = async () => (await store.collection('deck_merge_audit').find({}).toArray()) as unknown as Array<{ result: string; reasons: string[] }>;
const clear = async () => { await store.collection('deck_merge_audit').deleteMany({}); };

describe('MergeService', () => {
  it('merges with a PUT carrying exactly {sha, merge_method}, audits and notifies', async () => {
    await clear();
    const { gh, puts } = fakeGh();
    const { s, hub, onMerged } = svc(true, gh);
    const c = await s.check(URL);
    expect(c.ready).toBe(true);
    const r = await s.merge({ url: URL, sha: SHA, method: c.method!, token: c.token! });
    expect(r.merged).toBe(true);
    expect(puts).toEqual([{ method: 'PUT', path: '/repos/o/r/pulls/7/merge', body: { sha: SHA, merge_method: 'squash' } }]);
    expect(onMerged).toHaveBeenCalledTimes(1);
    expect(hub.send).toHaveBeenCalledTimes(1);
    expect((await audits()).map(a => a.result)).toEqual(['merged']);
  });

  it('refuses a reused token (single use) without a second PUT', async () => {
    const { gh, puts } = fakeGh();
    const { s } = svc(true, gh);
    const c = await s.check(URL);
    await s.merge({ url: URL, sha: SHA, method: c.method!, token: c.token! });
    await expect(s.merge({ url: URL, sha: SHA, method: c.method!, token: c.token! })).rejects.toMatchObject({ statusCode: 403 });
    expect(puts).toHaveLength(1);
  });

  it('refuses a token used for another sha or method', async () => {
    const { gh, puts } = fakeGh();
    const { s } = svc(true, gh);
    const c = await s.check(URL);
    await expect(s.merge({ url: URL, sha: NEW, method: c.method!, token: c.token! })).rejects.toMatchObject({ statusCode: 403 });
    await expect(s.merge({ url: URL, sha: SHA, method: 'rebase', token: c.token! })).rejects.toMatchObject({ statusCode: 403 });
    expect(puts).toHaveLength(0);
  });

  it('head moved after the check: no PUT, audited as refused, 409 with reasons', async () => {
    await clear();
    let oid = SHA;
    const { gh, puts } = fakeGh({ sha: () => oid });
    const { s } = svc(true, gh);
    const c = await s.check(URL);
    oid = NEW;
    const err = await s.merge({ url: URL, sha: SHA, method: c.method!, token: c.token! }).catch(e => e);
    expect(err).toBeInstanceOf(MergeRefused);
    expect(err.reasons).toContain('sha_mismatch');
    expect(puts).toHaveLength(0);
    expect((await audits()).map(a => a.result)).toEqual(['refused']);
  });

  it('disabled: check gives no token and merge is 403', async () => {
    const { gh, puts } = fakeGh();
    const { s } = svc(false, gh);
    const c = await s.check(URL);
    expect(c.ready).toBe(false);
    expect(c.token).toBeUndefined();
    await expect(s.merge({ url: URL, sha: SHA, method: 'squash', token: 'x'.repeat(20) })).rejects.toMatchObject({ statusCode: 403 });
    expect(puts).toHaveLength(0);
  });

  it('audits an error from GitHub', async () => {
    await clear();
    const { gh } = fakeGh({ restError: new Error('GitHub 500: boom') });
    const { s } = svc(true, gh);
    const c = await s.check(URL);
    await expect(s.merge({ url: URL, sha: SHA, method: c.method!, token: c.token! })).rejects.toThrow('boom');
    expect((await audits()).map(a => a.result)).toEqual(['error']);
  });

  it('audits a GitHub 409 as refused', async () => {
    await clear();
    const { gh } = fakeGh({ restError: Object.assign(new Error('GitHub 409: Head branch was modified'), { statusCode: 409 }) });
    const { s } = svc(true, gh);
    const c = await s.check(URL);
    await expect(s.merge({ url: URL, sha: SHA, method: c.method!, token: c.token! })).rejects.toBeInstanceOf(MergeRefused);
    expect((await audits()).map(a => a.result)).toEqual(['refused']);
  });

  it('rejects an invalid URL with 400', async () => {
    const { s } = svc(true, fakeGh().gh);
    await expect(s.check('https://example.com/x')).rejects.toMatchObject({ statusCode: 400 });
  });
});
