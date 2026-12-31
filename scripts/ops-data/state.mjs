// The loader's local state: `.local/ops-data/<MARKET>.json` (never in the repository). It holds the
// data version the database was built with, the packs that finished, and the admin's
// authenticator secret, which the API never shows again.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from './guard.mjs';

export const LOCAL = resolve(ROOT, '.local');
export const STATE_DIR = resolve(LOCAL, 'ops-data');

export const stateFile = (market) => resolve(STATE_DIR, `${market}.json`);

export function readState(market) {
  const file = stateFile(market);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

export function writeState(market, state) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(stateFile(market), `${JSON.stringify(state, null, 2)}\n`);
}

/**
 * A set-up goes on only as the profile it began with: another one would add its own data to a
 * database that is half built, and the handover would close the mixture. `profile` is undefined for
 * the full scenario; a state of before 31 Dec 2026 does not name its profile.
 */
export function assertSameProfile(state, profile = 'full') {
  if (state.dataVersion === undefined) return;
  if (state.profile === profile) return;
  // The older states of the full scenario and of ci go on as before; a set-up must say what it is.
  if (state.profile === undefined && ['full', 'ci'].includes(profile)) return;
  throw new Error(
    `This database was begun with ${state.profile === undefined ? 'a profile it does not name' : `the ${state.profile} profile`}, not with ${profile}. ` +
      'Go on with the same one, or start over on an empty database.',
  );
}

/**
 * The version of the scenario data. A database built with another version is not topped up: the
 * loader stops and asks for a rebuild, so a run never mixes two scenario shapes. Raise it when a
 * change to a scenario would not converge on an existing database (a renamed slug or code).
 */
export const DATA_VERSION = 1;
