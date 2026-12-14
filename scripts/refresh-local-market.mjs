#!/usr/bin/env node
// Local development only: keeps the local copy of each Market's configuration (written by
// scripts/dev-panels-market.mjs under MARKET_CONFIG_DIR) in step with the committed file. Run
// before the API and the worker start (`pnpm dev`, `pnpm dev:worker`).
//
// Why: the API reads only the local copy. After a pull that changes config/markets/<CODE>.json,
// a restart without running dev-panels-market.mjs again kept the old copy, and a feature whose
// switch lives in the Market file stayed off without a word (5 Dec 2026: the buyer sign-in code
// answered `email-code.unavailable`, so "Log in or create account" fell back to the password form).
//
// For each <CODE>.json in MARKET_CONFIG_DIR with a committed file: when dev-panels-market.mjs
// recorded its options (market-options/<CODE>.json beside that folder), the copy is written again
// with the same options into a temporary folder; if it differs from the one in use (the Market file,
// or the service-area file in SERVICE_AREA_CONFIG_DIR), the old one is kept as
// <CODE>.json.bak-<time> and the new one takes its place. Without a record, a copy that lacks
// settings of the committed file is reported with the command that writes it again; nothing is
// changed. Unset MARKET_CONFIG_DIR, or the committed folder itself: nothing to do. It never stops
// the start: a problem is printed and the API starts as before.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GENERATOR = join(ROOT, 'scripts', 'dev-panels-market.mjs');
// The options dev-panels-market.mjs reads; a value left in this shell must not change the copy.
const OPTION_NAMES = [
  'SELLER_PANEL_ORIGIN',
  'ADMIN_PANEL_ORIGIN',
  'AGENT_PANEL_ORIGIN',
  'STOREFRONT_ORIGIN',
  'LOCAL_MAIL_ORIGIN_LIMIT',
  'LOCAL_SIGN_IN_ORIGIN_LIMIT',
  'LOCAL_REQUEST_ORIGIN_LIMIT',
  'LOCAL_REFUND_CREDIT',
  'LOCAL_FAKE_TEST_FLEET',
];

/** Paths of every setting in `value` ("identity.emailCode.resendSeconds"); arrays count as one. */
function settingPaths(value, prefix = '') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    settingPaths(child, prefix === '' ? key : `${prefix}.${key}`),
  );
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/**
 * Brings each local Market copy in step. `env` is the API's environment (MARKET_CONFIG_DIR and
 * SERVICE_AREA_CONFIG_DIR resolve against `cwd`, as in the API). Returns what it did, per Market.
 */
export function refreshLocalMarkets({
  env = process.env,
  cwd = process.cwd(),
  log = console,
} = {}) {
  const results = [];
  if (env.MARKET_CONFIG_DIR === undefined || env.MARKET_CONFIG_DIR === '') return results;
  const marketsDir = resolve(cwd, env.MARKET_CONFIG_DIR);
  const committedDir = join(ROOT, 'config', 'markets');
  if (marketsDir === committedDir || !existsSync(marketsDir)) return results;
  const areasDir =
    env.SERVICE_AREA_CONFIG_DIR === undefined || env.SERVICE_AREA_CONFIG_DIR === ''
      ? null
      : resolve(cwd, env.SERVICE_AREA_CONFIG_DIR);

  for (const name of readdirSync(marketsDir)) {
    const match = /^([A-Z]{2})\.json$/.exec(name);
    if (match === null) continue;
    const code = match[1];
    const committedFile = join(committedDir, name);
    if (!existsSync(committedFile)) continue;
    const localFile = join(marketsDir, name);
    const optionsFile = join(marketsDir, '..', 'market-options', name);

    if (!existsSync(optionsFile)) {
      const local = new Set(settingPaths(readJson(localFile)));
      const missing = settingPaths(readJson(committedFile)).filter((path) => !local.has(path));
      if (missing.length === 0) {
        results.push({ code, outcome: 'unchecked' });
        continue;
      }
      log.warn(
        `\n!! ${localFile} is older than config/markets/${name}: it lacks ${missing.length} ` +
          `setting(s), for example ${missing.slice(0, 5).join(', ')}.\n` +
          `!! Features switched on there stay off locally. Write it again with the options you ` +
          `used (for example STOREFRONT_ORIGIN) and restart:\n!!   node scripts/dev-panels-market.mjs ${code}\n`,
      );
      results.push({ code, outcome: 'stale', missing });
      continue;
    }

    // Only the generator's own options pass from the record into its environment: anything else
    // in the file (NODE_OPTIONS, say) is dropped (Hassan, PR 1686).
    const recorded = readJson(optionsFile).options ?? {};
    const options = Object.fromEntries(
      OPTION_NAMES.filter((option) => typeof recorded[option] === 'string').map((option) => [
        option,
        recorded[option],
      ]),
    );
    const out = mkdtempSync(join(tmpdir(), 'local-market-'));
    try {
      const childEnv = { ...env };
      for (const option of OPTION_NAMES) delete childEnv[option];
      const run = spawnSync(process.execPath, [GENERATOR, code], {
        cwd: ROOT,
        env: {
          ...childEnv,
          ...options,
          DEV_MARKETS_OUT_DIR: join(out, 'markets'),
          DEV_SERVICE_AREAS_OUT_DIR: join(out, 'service-areas'),
        },
        encoding: 'utf8',
      });
      if (run.status !== 0) {
        log.warn(
          `!! Could not write ${code}.json again (${(run.stderr || '').trim()}); the API starts with the copy it has.`,
        );
        results.push({ code, outcome: 'failed' });
        continue;
      }
      const pairs = [[join(out, 'markets', name), localFile]];
      if (areasDir !== null) pairs.push([join(out, 'service-areas', name), join(areasDir, name)]);
      const changed = pairs.filter(
        ([fresh, used]) =>
          !existsSync(used) || readFileSync(fresh, 'utf8') !== readFileSync(used, 'utf8'),
      );
      for (const [fresh, used] of changed) {
        if (existsSync(used)) copyFileSync(used, `${used}.bak-${stamp()}`);
        copyFileSync(fresh, used);
        log.log(
          `Local Market file ${used} was behind the committed one: written again (old copy kept as .bak).`,
        );
      }
      results.push({ code, outcome: changed.length > 0 ? 'refreshed' : 'current' });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }
  return results;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    refreshLocalMarkets();
  } catch (error) {
    console.warn(
      `!! Local Market files not checked: ${error instanceof Error ? error.message : error}`,
    );
  }
}
