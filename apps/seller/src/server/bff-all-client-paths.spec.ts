import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// The seller panel's browser code reaches the API only through the relay's allowlist, and the
// page specs mock `callApi`, so a route missing from the allowlist passed every test and failed
// only in the browser (Accept order and Reject order got the relay's own 404). This walks ALL of
// the panel's code, reads every literal `callApi` / `callGuarded` / `guarded` call, and sends each
// through the real relay. The admin panel has the same guard (apps/admin bff-all-client-paths).
const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [
    { origin: 'http://seller.localhost:3001', host: 'seller.localhost:3001', marketId: 'AU' },
  ],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Australia',
  locale: 'en-AU',
  supportEmail: 'support@example.com',
  storefrontAddress: null,
  storefrontOrigin: null,
  clientAddressKey: null,
};
const ID = '0190a000-0000-7000-8000-000000000001';
const src = path.join(import.meta.dirname, '..');

const CODE = 'AB12-CD34';

/**
 * A path whose last part is a runtime value (`${action}`, `${current.step}`, `${path}`): the
 * values its caller can send, by the fixed part before it and the placeholder. A runtime last
 * part not listed here fails the test, so a new one is added on purpose.
 */
const RUNTIME_LAST: Readonly<Record<string, readonly string[]>> = {
  // order-detail.tsx step() and orders-row-actions.tsx: the steps of one order.
  [`ordering/seller/orders/${ID} action`]: ['accept', 'ready', 'deliver'],
  [`ordering/seller/orders/${ID} current.step`]: ['accept', 'ready', 'deliver'],
  // two-step-panel.tsx call(): the second-factor steps of the signed-in member.
  ['identity/seller path']: [
    'second-factor/enrolment',
    'second-factor/enrolment/confirm',
    'second-factor/remove',
    'second-factor/recovery-codes',
  ],
  // change-report.tsx: "This wasn't me" about one change of the payout account, and taking it back.
  [`payments/seller/payout-account/changes/${ID} current`]: ['report', 'withdraw'],
  // address-lookup.ts ask(): the address search of the setup.
  ['shipping/seller-address-search route']: ['streets', 'keep'],
};

/** Placeholders that are not ids: a customer code is a short code, never a UUID. */
const fill = (template: string): string =>
  template
    .replace(/\$\{encodeURIComponent\(code\)\}|\$\{code\}/g, CODE)
    .replace(/\$\{encodeURIComponent\([^}]*\)\}|\$\{[^}]*\}/g, ID);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.tsx?$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name) ? [full] : [];
  });
}

const CALL =
  /(?:callApi|callGuarded|guarded)(?:<[^(]*>)?\(\s*'(GET|PUT|POST|PATCH|DELETE)',\s*(['`])([^'`]+)\2/g;
/** The last part is a placeholder that is not an id (an id placeholder names an id). */
const RUNTIME_TAIL = /\/\$\{((?!encodeURIComponent)[^}]*)\}$/;
const ID_NAME = /(id|Id|ID)$/;

interface Call {
  readonly method: string;
  readonly target: string;
  readonly file: string;
}

function calls(): Call[] {
  const found: Call[] = [];
  for (const file of walk(src)) {
    if (file.includes(`${path.sep}test${path.sep}`)) continue;
    for (const match of readFileSync(file, 'utf8').matchAll(CALL)) {
      const template = (match[3] ?? '').split('?')[0]!;
      // A path that starts with a placeholder is built elsewhere; its own spec checks it.
      if (template.startsWith('${')) continue;
      const method = match[1]!;
      const where = path.relative(src, file);
      const tail = RUNTIME_TAIL.exec(template);
      if (tail !== null && !ID_NAME.test(tail[1]!)) {
        const base = fill(template.slice(0, tail.index));
        const values = RUNTIME_LAST[`${base} ${tail[1]}`];
        if (values === undefined) {
          found.push({ method, target: `${base}/<unlisted \${${tail[1]}}>`, file: where });
          continue;
        }
        for (const value of values) found.push({ method, target: `${base}/${value}`, file: where });
        continue;
      }
      found.push({ method, target: fill(template), file: where });
    }
  }
  return found;
}

async function status(method: string, target: string): Promise<number> {
  const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
  const request = new Request(`http://seller.localhost:3001/api/${target}`, {
    method,
    headers: {
      host: 'seller.localhost:3001',
      origin: 'http://seller.localhost:3001',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    },
    ...(method === 'GET' ? {} : { body: '{}' }),
  });
  return (await relay(config, request, target.split('/'), upstream)).status;
}

describe('every literal path the seller panel calls passes the relay allowlist', () => {
  const found = calls();

  it('finds the order steps, including the runtime verbs', () => {
    const keys = new Set(
      found.map((c) => `${c.method} ${c.target.replaceAll(ID, ':id').replaceAll(CODE, ':code')}`),
    );
    for (const key of [
      'POST ordering/seller/orders/:id/accept',
      'POST ordering/seller/orders/:id/ready',
      'POST ordering/seller/orders/:id/deliver',
      'POST ordering/seller/orders/:id/reject',
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  it('relays every call (no 404 for a route a page uses)', async () => {
    const refused: string[] = [];
    for (const call of found) {
      if ((await status(call.method, call.target)) !== 200) {
        refused.push(
          `${call.method} ${call.target.replaceAll(ID, ':id').replaceAll(CODE, ':code')} (${call.file})`,
        );
      }
    }
    expect([...new Set(refused)]).toEqual([]);
  });
});
