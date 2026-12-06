import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// scripts/refresh-local-market.mjs (runs before `pnpm dev` and `pnpm dev:worker`): a local Market
// copy written before a config change is written again with the options it was made with, so a
// feature switched on in config/markets/ is not left off locally (5 Dec 2026: the buyer sign-in
// code answered `email-code.unavailable` on a laptop whose copy predated it).

const REPO_ROOT = path.resolve(__dirname, '../../..');
const MARKET_SCRIPT = path.join(REPO_ROOT, 'scripts/dev-panels-market.mjs');
const REFRESH_SCRIPT = path.join(REPO_ROOT, 'scripts/refresh-local-market.mjs');

/** A local folder like dev-local.bat's: `<root>/markets`, `<root>/service-areas`. */
function localCopy(env: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'local-'));
  execFileSync(process.execPath, [MARKET_SCRIPT, 'AU'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      ...env,
      DEV_MARKETS_OUT_DIR: path.join(root, 'markets'),
      DEV_SERVICE_AREAS_OUT_DIR: path.join(root, 'service-areas'),
    },
    stdio: 'pipe',
  });
  return root;
}

function refresh(root: string, env: Record<string, string> = {}): string {
  return execFileSync(process.execPath, [REFRESH_SCRIPT], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      MARKET_CONFIG_DIR: path.join(root, 'markets'),
      SERVICE_AREA_CONFIG_DIR: path.join(root, 'service-areas'),
      ...env,
    },
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

/** The parts of a Market file these tests read. */
interface MarketFile {
  identity: { emailCode?: unknown; mailThrottles: { origin: { limit: number } } };
  allowedOrigins: { customer: string[] };
}

const readJson = (file: string): MarketFile => JSON.parse(readFileSync(file, 'utf8')) as MarketFile;

/** The copy as it was before PR 1615: no sign-in code. */
function dropEmailCode(root: string): void {
  const file = path.join(root, 'markets/AU.json');
  const config = readJson(file);
  delete config.identity.emailCode;
  writeFileSync(file, JSON.stringify(config, null, 2));
}

describe('scripts/refresh-local-market.mjs', () => {
  it('writes an outdated copy again with the options it was made with, keeping the old one', () => {
    const root = localCopy({
      STOREFRONT_ORIGIN: 'http://storefront.localhost:3003',
      LOCAL_MAIL_ORIGIN_LIMIT: '200',
    });
    dropEmailCode(root);

    // A value left in this shell does not change the copy: the recorded options do.
    refresh(root, { LOCAL_MAIL_ORIGIN_LIMIT: '999', STOREFRONT_ORIGIN: '' });

    const market = readJson(path.join(root, 'markets/AU.json'));
    expect(market.identity.emailCode).toEqual(
      readJson(path.join(REPO_ROOT, 'config/markets/AU.json')).identity.emailCode,
    );
    expect(market.identity.mailThrottles.origin.limit).toBe(200);
    expect(market.allowedOrigins.customer).toEqual(['http://storefront.localhost:3003']);
    expect(
      readdirSync(path.join(root, 'markets')).some((name) => name.startsWith('AU.json.bak-')),
    ).toBe(true);
  });

  it('passes only the generator options from the record to the generator', () => {
    const root = localCopy({ LOCAL_MAIL_ORIGIN_LIMIT: '200' });
    dropEmailCode(root);
    writeFileSync(
      path.join(root, 'market-options/AU.json'),
      JSON.stringify({
        options: { LOCAL_MAIL_ORIGIN_LIMIT: '200', NODE_OPTIONS: '--require /nonexistent.js' },
      }),
    );

    // NODE_OPTIONS from the record would stop the generator; dropped, the copy is written.
    refresh(root);

    const market = readJson(path.join(root, 'markets/AU.json'));
    expect(market.identity.emailCode).toBeDefined();
    expect(market.identity.mailThrottles.origin.limit).toBe(200);
  });

  it('leaves a current copy untouched', () => {
    const root = localCopy({});
    const before = readFileSync(path.join(root, 'markets/AU.json'), 'utf8');

    refresh(root);

    expect(readFileSync(path.join(root, 'markets/AU.json'), 'utf8')).toBe(before);
    expect(readdirSync(path.join(root, 'markets'))).toEqual(['AU.json']);
  });

  it('without recorded options, names what the copy lacks and changes nothing', () => {
    const root = localCopy({});
    dropEmailCode(root);
    rmSync(path.join(root, 'market-options'), { recursive: true });
    const before = readFileSync(path.join(root, 'markets/AU.json'), 'utf8');

    const run = spawnSync(process.execPath, [REFRESH_SCRIPT], {
      cwd: REPO_ROOT,
      env: { ...process.env, MARKET_CONFIG_DIR: path.join(root, 'markets') },
      encoding: 'utf8',
    });

    expect(run.status).toBe(0);
    expect(run.stderr).toContain('identity.emailCode');
    expect(run.stderr).toContain('node scripts/dev-panels-market.mjs AU');
    expect(readFileSync(path.join(root, 'markets/AU.json'), 'utf8')).toBe(before);
  });

  it('does nothing without MARKET_CONFIG_DIR', () => {
    expect(() =>
      execFileSync(process.execPath, [REFRESH_SCRIPT], {
        cwd: REPO_ROOT,
        env: { ...process.env, MARKET_CONFIG_DIR: '' },
        stdio: 'pipe',
      }),
    ).not.toThrow();
  });
});
