import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// bff-client-paths.spec.ts audits a hand-picked list of folders, so a page that is not on that
// list can call a route the relay refuses (the security summary did: BUG-004, the critical badge
// on every page got a 404 and stayed hidden). This walks ALL of the panel's browser code, reads
// every literal `callApi` / `guarded` call, and sends each through the real relay.
const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'AU' }],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Australia',
  locale: 'en-AU',
  supportEmail: 'support@example.com',
  clientAddressKey: null,
};
const ID = '0190a000-0000-7000-8000-000000000001';
const src = path.join(import.meta.dirname, '..');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.tsx?$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name) ? [full] : [];
  });
}

const CALL = /(?:callApi|guarded)(?:<[^(]*>)?\(\s*'(GET|PUT|POST|DELETE)',\s*(['`])([^'`]+)\2/g;

function calls(): { method: string; target: string; file: string }[] {
  const found: { method: string; target: string; file: string }[] = [];
  for (const file of walk(src)) {
    if (file.includes(`${path.sep}test${path.sep}`)) continue;
    for (const match of readFileSync(file, 'utf8').matchAll(CALL)) {
      const template = (match[3] ?? '').split('?')[0]!;
      // A path that starts with a placeholder is built elsewhere; its own spec checks it.
      if (template.startsWith('${')) continue;
      // A trailing choice (`${kind}`, `${action}`) is a runtime verb; bff-client-paths.spec.ts
      // tries each verb for the folders it lists, so only the fixed part is checked here.
      if (
        /\/\$\{[^}]*\}$/.test(template) &&
        /\$\{(kind|action|decision|path|verb)\}$/.test(template)
      )
        continue;
      found.push({
        method: match[1]!,
        target: template.replace(
          /\$\{encodeURIComponent\([^}]*\)\}|\$\{[^}]*\}/g,
          // An event of Stripe goes by its own id, a month end package by its month.
          template.startsWith('payments/admin/stripe-events/')
            ? 'evt_1AbCdEf'
            : template.startsWith('reporting/admin/month-ends/')
              ? '2026-11'
              : ID,
        ),
        file: path.relative(src, file),
      });
    }
  }
  return found;
}

async function status(method: string, target: string): Promise<number> {
  const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
  const request = new Request(`http://admin.localhost:3002/api/${target}`, {
    method,
    headers: {
      host: 'admin.localhost:3002',
      origin: 'http://admin.localhost:3002',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    },
    ...(method === 'GET' ? {} : { body: '{}' }),
  });
  return (await relay(config, request, target.split('/'), upstream)).status;
}

describe('every literal path the panel code calls passes the relay allowlist', () => {
  const found = calls();

  it('finds the security centre calls (the folder the older audit never listed)', () => {
    const keys = new Set(found.map((c) => `${c.method} ${c.target.replaceAll(ID, ':id')}`));
    for (const key of [
      'GET security/admin/summary',
      'GET security/admin/on-call',
      'GET security/admin/alerts/:id',
      'POST security/admin/alerts/:id/acknowledge',
      'POST security/admin/alerts/:id/resolve',
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  it('relays every call (no 404 for a route a page uses)', async () => {
    const refused: string[] = [];
    for (const call of found) {
      if ((await status(call.method, call.target)) !== 200) {
        refused.push(`${call.method} ${call.target.replaceAll(ID, ':id')} (${call.file})`);
      }
    }
    expect([...new Set(refused)]).toEqual([]);
  });
});
