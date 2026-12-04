import { describe, expect, it } from 'vitest';
import { listenHost, makeGuard } from './security.js';

const allowed = makeGuard([9999, 5173]);

describe('localhost guard', () => {
  it('accepts a GET from a local host', () => {
    expect(allowed({ method: 'GET', host: '127.0.0.1:9999', origin: undefined, marker: undefined })).toBe(true);
    expect(allowed({ method: 'GET', host: 'localhost:5173', origin: undefined, marker: undefined })).toBe(true);
  });

  it('refuses an external host (DNS rebinding)', () => {
    expect(allowed({ method: 'GET', host: 'evil.example:9999', origin: undefined, marker: undefined })).toBe(false);
    expect(allowed({ method: 'GET', host: '127.0.0.1:1234', origin: undefined, marker: undefined })).toBe(false);
  });

  it('requires the marker header on writes', () => {
    expect(allowed({ method: 'POST', host: '127.0.0.1:9999', origin: undefined, marker: undefined })).toBe(false);
    expect(allowed({ method: 'POST', host: '127.0.0.1:9999', origin: undefined, marker: '1' })).toBe(true);
  });

  it('refuses a write with an external Origin', () => {
    expect(allowed({ method: 'POST', host: '127.0.0.1:9999', origin: 'https://evil.example', marker: '1' })).toBe(false);
    expect(allowed({ method: 'POST', host: '127.0.0.1:9999', origin: 'http://localhost:5173', marker: '1' })).toBe(true);
  });
});

describe('listenHost', () => {
  it('binds 127.0.0.1 by default', () => {
    expect(listenHost({}, () => true)).toBe('127.0.0.1');
  });

  it('binds 127.0.0.1 when the env is set but there is no container marker', () => {
    expect(listenHost({ TLDECK_IN_CONTAINER: '1' }, () => false)).toBe('127.0.0.1');
  });

  it('binds 0.0.0.0 only with the env and a container marker', () => {
    expect(listenHost({ TLDECK_IN_CONTAINER: '1' }, p => p === '/.dockerenv')).toBe('0.0.0.0');
    expect(listenHost({ TLDECK_IN_CONTAINER: '1' }, p => p === '/run/.containerenv')).toBe('0.0.0.0');
  });
});
