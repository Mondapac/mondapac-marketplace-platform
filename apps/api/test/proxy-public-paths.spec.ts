import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// scripts/deploy/Caddyfile passes only the routes that are called from outside without the apps:
// those that name their Market in the path (@MarketFromPath). A new one must be added there, or
// left out here with the reason.
const REPO_ROOT = path.resolve(__dirname, '../../..');
const LEFT_OUT = new Set([
  'GET /notifications/unsubscribe/', // The storefront's own page asks this through the storefront.
  'POST /shipping/carriers/fake-test/webhook/', // Only for tests.
]);

/** `GET /catalog/public-images/` for each route of a controller marked @MarketFromPath(). */
function routes(): string[] {
  const root = path.join(REPO_ROOT, 'apps/api/src/modules');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('.controller.ts'),
  );
  const texts = files.map((file) => readFileSync(path.join(root, file), 'utf8'));
  const marked = texts.join('\n').match(/^ *@MarketFromPath\(\)$/gm)!.length;
  let read = 0;
  const found = texts.flatMap((text) =>
    text
      .split(/^@RoutePopulation\(/m)
      .slice(1)
      .filter((part) => /^@MarketFromPath\(\)$/m.test(part))
      .flatMap((part) => {
        read += 1;
        const base = /^@Controller\('([^']+)'\)/m.exec(part)![1]!;
        return [...part.matchAll(/^ {2}@(Get|Post|Put|Patch|Delete)\('([^']*)'\)/gm)].map(
          ([, method, route]) =>
            `${method!.toUpperCase()} /${base}/${route!.slice(0, route!.indexOf(':market'))}`,
        );
      }),
  );
  // One that stands above @RoutePopulation, or on a method, would be missed: read it here too.
  expect(read).toBe(marked);
  return found;
}

describe('the public paths of the production proxy', () => {
  const caddyfile = readFileSync(path.join(REPO_ROOT, 'scripts/deploy/Caddyfile'), 'utf8');
  const passed = [...caddyfile.matchAll(/method (GET HEAD|POST)\n\s*path (.+)\n/g)].flatMap(
    ([, methods, paths]) =>
      paths!.split(' ').map((each) => `${methods!.split(' ')[0]} ${each.replace(/\*$/, '')}`),
  );

  it('are exactly the API routes that are called without the apps', () => {
    const expected = routes().filter((route) => !LEFT_OUT.has(route));
    expect(expected.length).toBeGreaterThan(10);
    expect([...passed].sort()).toEqual([...new Set(expected)].sort());
  });

  it('let a mail program unsubscribe at the address the Market file gives it', () => {
    const market = readFileSync(path.join(REPO_ROOT, 'config/markets/AU.json'), 'utf8');
    const address = /"oneClickUnsubscribeUrl": "([^"]+)"/.exec(market)![1]!;
    const { pathname } = new URL(address);
    expect(passed.some((each) => `POST ${pathname}`.startsWith(each))).toBe(true);
  });

  it('carry the address the proxy writes, never one a browser sent', () => {
    expect(caddyfile.match(/reverse_proxy/g)).toHaveLength(1);
    expect(caddyfile).toContain('header_up X-Edge-Client-Address {remote_host}');
  });

  it('put the access gate of a demo in front of the buyer site and both panels', () => {
    const block = (name: string) =>
      new RegExp(`^\\(${name}\\) \\{\\n([\\s\\S]*?)^\\}`, 'm').exec(caddyfile)![1]!;
    expect(block('app').trim().split('\n')[0]).toBe('import gate-{$SITE_GATE:off}');
    expect(block('gate-off').trim()).toBe('');
    expect(block('gate-on')).toContain('basic_auth bcrypt');
    expect(block('gate-on')).toContain('request_header -Authorization');
    for (const app of ['web:3003', 'seller:3001', 'admin:3002']) {
      expect(caddyfile).toContain(`import app ${app}`);
      expect(caddyfile).not.toContain(`import to ${app}`);
    }
  });
});
