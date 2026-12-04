import { describe, expect, it } from 'vitest';
import { chunkForDiscord, filterOutput, OfficeAnswer, officeOutputSchema } from './output.js';

const mask = (s: string) => ({ text: s.replace(/\d{11}/g, '[CPF]') });

describe('output', () => {
  it('validates the answer shape', () => {
    expect(OfficeAnswer.safeParse({ answer: 'a', confidence: 'high', andon: { raised: false } }).success).toBe(true);
    expect(OfficeAnswer.safeParse({ answer: 'a', confidence: 'maybe', andon: { raised: false } }).success).toBe(false);
    expect(OfficeAnswer.safeParse({ answer: 'a', confidence: 'low', andon: { raised: true, reason: 'x' }, debrief: null }).success).toBe(true);
    expect(officeOutputSchema.required).toContain('andon');
  });

  it('removes images and links outside the allowlist, keeps allowed hosts and subdomains', () => {
    const out = filterOutput(
      '![x](http://evil.test/a.png) <img src="http://e/x"> see https://docs.example.com/a and https://example.com/b and https://notexample.com/c and https://evil.test/x',
      { allowedLinks: ['example.com'], mask },
    );
    expect(out).toContain('https://docs.example.com/a');
    expect(out).toContain('https://example.com/b');
    expect(out).not.toContain('notexample.com');
    expect(out).not.toContain('evil.test');
    expect(out).not.toContain('<img');
    expect(out.match(/\[link removed\]/g)!.length).toBe(2);
  });

  it('removes every link when the allowlist is empty and masks the result', () => {
    const out = filterOutput('doc 12345678901 https://example.com/x', { allowedLinks: [], mask });
    expect(out).toBe('doc [CPF] [link removed]');
  });

  it('chunks long text at boundaries', () => {
    const text = Array.from({ length: 60 }, (_, i) => `line ${i} ${'x'.repeat(60)}`).join('\n');
    const chunks = chunkForDiscord(text, 500);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(c => c.length > 0 && c.length <= 500)).toBe(true);
    expect(chunks.join('\n').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''));
    expect(chunkForDiscord('short')).toEqual(['short']);
    expect(chunkForDiscord('x'.repeat(2500)).map(c => c.length)).toEqual([1900, 600]);
  });
});
