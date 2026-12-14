// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { storageCsp, storageMetaPolicy, storageOrigin } from './storageCsp.js';

describe('storageOrigin: only an exact Supabase project URL is accepted', () => {
  it.each([
    ['https://abcdefghijklmnopqrst.supabase.co', 'https://abcdefghijklmnopqrst.supabase.co'],
    ['https://abcdefghijklmnopqrst.supabase.co/', 'https://abcdefghijklmnopqrst.supabase.co'],
    ['https://ABCDEFGHIJKLMNOPQRST.supabase.co', 'https://abcdefghijklmnopqrst.supabase.co'],
  ])('accepts %s', (raw, origin) => {
    expect(storageOrigin(raw)).toBe(origin);
  });

  it.each([
    ['credentials', 'https://user:pass@abc.supabase.co', /credentials/],
    ['a path', 'https://abc.supabase.co/storage/v1', /no path/],
    ['a query string', 'https://abc.supabase.co/?x=1', /no path, query/],
    ['an empty query', 'https://abc.supabase.co/?', /no path, query/],
    ['a fragment', 'https://abc.supabase.co/#x', /no path, query/],
    ['plain http', 'http://abc.supabase.co', /must be https/],
    ['another scheme', 'ftp://abc.supabase.co', /must be https/],
    ['a port', 'https://abc.supabase.co:8443', /must be https/],
    ['a lookalike host', 'https://abc.supabase.co.evil.example', /must be https/],
    ['a suffix trick', 'https://evilsupabase.co', /must be https/],
    ['a wildcard', 'https://*.supabase.co', /not a valid URL|must be https/],
    ['the bare domain', 'https://supabase.co', /must be https/],
    ['garbage', 'not a url', /not a valid URL/],
    ['surrounding spaces', ' https://abc.supabase.co', /spaces/],
    ['javascript:', 'javascript:alert(1)', /must be https|no path/],
  ])('rejects %s', (_label, raw, message) => {
    expect(() => storageOrigin(raw)).toThrow(message);
  });

  it('never echoes the rejected value (it may hold credentials)', () => {
    try { storageOrigin('https://user:s3cr3t@abc.supabase.co'); } catch (err) { expect(err.message).not.toContain('s3cr3t'); }
  });

  it('accepts a local stand-in only when explicitly allowed', () => {
    expect(() => storageOrigin('http://localhost:54321')).toThrow();
    expect(storageOrigin('http://localhost:54321', { allowLocal: true })).toBe('http://localhost:54321');
    expect(() => storageOrigin('http://192.168.1.5:54321', { allowLocal: true })).toThrow();
  });
});

describe('storageCsp Vite plugin', () => {
  const run = (env) => storageCsp({ env }).transformIndexHtml();

  it('fails the build on Vercel without SUPABASE_URL', () => {
    expect(() => run({ VERCEL: '1' })).toThrow(/SUPABASE_URL must be set/);
  });

  it('fails the build on Vercel for a local URL', () => {
    expect(() => run({ VERCEL: '1', SUPABASE_URL: 'http://localhost:54321' })).toThrow();
  });

  it('adds nothing for a local build without storage (the server header governs)', () => {
    expect(run({})).toEqual([]);
  });

  it('emits a meta policy naming exactly the project, first in <head>', () => {
    const [tag] = run({ VERCEL: '1', SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' });
    expect(tag.injectTo).toBe('head-prepend');
    expect(tag.attrs['http-equiv']).toBe('Content-Security-Policy');
    expect(tag.attrs.content).toBe("connect-src 'self' https://abcdefghijklmnopqrst.supabase.co; img-src 'self' data: blob: https://abcdefghijklmnopqrst.supabase.co");
    expect(tag.attrs.content).not.toMatch(/\*|https:(?!\/\/abcdefghijklmnopqrst)/);
  });

  it('builds the policy text from the origin only', () => {
    expect(storageMetaPolicy('https://x.supabase.co')).toBe("connect-src 'self' https://x.supabase.co; img-src 'self' data: blob: https://x.supabase.co");
  });
});
