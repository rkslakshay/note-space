// @vitest-environment node
// The page CSP lives in two places: vercel.json (Vercel) and backend/src/app.js (standalone server).
// These checks keep both strict and in step, so a later edit can't quietly loosen one of them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const vercel = JSON.parse(fs.readFileSync(path.join(repo, 'vercel.json'), 'utf8'));
const csp = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
const directives = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
const appJs = fs.readFileSync(path.join(repo, 'backend', 'src', 'app.js'), 'utf8');

describe('production CSP (vercel.json)', () => {
  it('allows scripts, styles and fonts only from the app itself', () => {
    expect(directives['script-src']).toEqual(["'self'"]);
    expect(directives['style-src']).toEqual(["'self'"]);
    expect(directives['font-src']).toEqual(["'self'"]);
    expect(directives['default-src']).toEqual(["'self'"]);
  });

  it('contains no unsafe keywords and no third-party font or image hosts', () => {
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic/);
    expect(csp).not.toMatch(/googleapis|gstatic/);
    expect(directives['img-src']).not.toContain('https:');
    expect(directives['img-src']).not.toContain('http:');
  });

  it('limits images and connections to the app and Supabase (narrowed to one project by the build)', () => {
    expect(directives['img-src']).toEqual(["'self'", 'data:', 'blob:', 'https://*.supabase.co']);
    expect(directives['connect-src']).toEqual(["'self'", 'https://*.supabase.co']);
  });

  it('forbids plugins, frames, framing and form posts elsewhere', () => {
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['frame-src']).toEqual(["'none'"]);
    expect(directives['frame-ancestors']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'self'"]);
    expect(directives['form-action']).toEqual(["'self'"]);
  });
});

describe('standalone server CSP (backend/src/app.js)', () => {
  it('matches the strict script, style and font rules, with no third-party hosts', () => {
    expect(appJs).toContain(`"script-src 'self'"`);
    expect(appJs).toContain(`"style-src 'self'"`);
    expect(appJs).toContain(`"font-src 'self'"`);
    expect(appJs).not.toMatch(/googleapis|gstatic|unsafe-inline|unsafe-eval/);
    expect(appJs).not.toMatch(/img-src 'self' data: https:/);
  });

  it('has exactly the same directives as vercel.json, with the storage origin instead of a wildcard', () => {
    const block = appJs.slice(appJs.indexOf('const csp = ['), appJs.indexOf("].join('; ')"));
    const names = [...block.matchAll(/["`]([a-z-]+) /g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(new Set(Object.keys(directives)));
    expect(block).not.toContain('*.supabase.co');
    expect(block).toContain('storage.publicOrigin');
  });
});
