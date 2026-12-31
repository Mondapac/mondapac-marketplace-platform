// Pack "admin": the two platform admins every other pack signs in as. The first admin is invited
// with the API's own operator command (identity-admin first-admin), the second, the reviewer who
// approves what waits for a second admin (System requests, maker-checker), with identity-admin
// second-admin; each invitation is read from Mailpit and accepted with a TOTP second factor, like a
// person would in the admin panel.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from '../guard.mjs';
import { Session, adminSignIn, mailLink, totp } from '../lib.mjs';
import { LOCAL } from '../state.mjs';

/**
 * Runs one identity-admin operator command; answers `{ status, out }` (0 done, 2 declined). Never
 * spawnSync: the command takes seconds, and a blocked loader does not see the API close its idle
 * connection, so the next request goes out on a dead one ("other side closed").
 */
async function runOperator(command, market, email) {
  const entry = resolve(ROOT, 'apps/api/dist/identity-admin.js');
  if (!existsSync(entry)) {
    throw new Error(
      'apps/api/dist/identity-admin.js is missing: build the API first (pnpm --filter @mondapac/api build)',
    );
  }
  // The API refuses to start with the migration role's or the worker's URL in its environment.
  const env = { ...process.env };
  delete env.MIGRATION_DATABASE_URL;
  delete env.WORKER_DATABASE_URL;
  delete env.OPERATOR_DATABASE_URL;
  const child = spawn(process.execPath, [entry, command, '--market', market, '--email', email], {
    env: {
      MARKET_CONFIG_DIR: resolve(LOCAL, 'markets'),
      SERVICE_AREA_CONFIG_DIR: resolve(LOCAL, 'service-areas'),
      ...env,
      APP_ROLE: 'api',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const run = { status: null, stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8').on('data', (text) => (run.stdout += text));
  child.stderr.setEncoding('utf8').on('data', (text) => (run.stderr += text));
  run.status = await new Promise((done, failed) => {
    child.on('error', failed);
    child.on('close', done);
  });
  const out = run.stdout.trim().split('\n').pop() ?? '';
  if (run.status === 0 || run.status === 2) return { status: run.status, out };
  throw new Error(
    `${command} failed (exit ${run.status}): ${run.stderr.split('\n').slice(-4).join(' | ')}`,
  );
}

/**
 * What an invitation command's answer means. `pending`: an earlier run issued the invitation and
 * stopped before accepting it, so its mail is still good.
 */
export function invitationOutcome({ status, out }) {
  if (status === 0) return 'issued';
  if (out.includes('invitation.already-pending')) return 'pending';
  return out.includes('first-admin.exists') ? 'exists' : `declined: ${out}`;
}

/** An operator command that must succeed, or be declined with `unless` (it was done before). */
export async function operatorCommand(command, market, email, { unless }) {
  const { status, out } = await runOperator(command, market, email);
  if (status !== 0 && !out.includes(unless)) throw new Error(`${command} declined: ${out}`);
}

/**
 * Ensures one admin exists (`key` admin or reviewer in the state); answers a signed-in session.
 * The operator command issues the invitation; the loader accepts it from Mailpit.
 */
export async function ensureAdmin({ key, command, person, market, state, save, password, log }) {
  const { email, displayName } = person;
  if (state[key]?.accepted) {
    try {
      return await adminSignIn(email, password, state[key].secret, market);
    } catch (error) {
      throw new Error(
        `${key} sign-in failed (${error.message}). If the database was rebuilt, the state file is ` +
          'stale: delete .local/ops-data/ and run the loader again.',
        { cause: error },
      );
    }
  }
  let enrolment = state[key]?.enrolment;
  let token;
  if (enrolment === undefined) {
    const earlier = state[key]?.invitingSince;
    // Saved before inviting: a run that died after the invitation was issued finds its mail again,
    // not one of an earlier build (the state is emptied with the database).
    const since = earlier ?? Date.now() - 2000;
    state[key] = { email, invitingSince: since, accepted: false };
    save();
    const outcome = invitationOutcome(await runOperator(command, market, email));
    if (outcome === 'exists') {
      throw new Error(
        'The database already has an admin that the loader did not create, so its authenticator ' +
          'secret is unknown. Was its invitation opened in Mailpit before the loader was done? ' +
          'Rebuild the database and run the loader again.',
      );
    }
    if (outcome !== 'issued' && outcome !== 'pending') throw new Error(`${command}: ${outcome}`);
    // A run from before `invitingSince` left no time: the newest invitation is then the one.
    token = await mailLink(email, /#(mi1_\S+)/, {
      since: outcome === 'pending' ? (earlier ?? 0) : since,
    });
    enrolment = await new Session('admin', market).okLink(
      'POST',
      '/identity/admin/invitation/enrolment',
      { token, displayName, password },
    );
    // Saved before accepting, so a run that dies in between can finish on the next run.
    state[key] = { email, enrolment, accepted: false };
    save();
  } else {
    token = await mailLink(email, /#(mi1_\S+)/);
  }
  await new Session('admin', market).okLink('POST', '/identity/admin/invitation/accept', {
    token,
    displayName,
    password,
    secret: enrolment.secret,
    tag: enrolment.tag,
    expiresAt: enrolment.expiresAt,
    code: totp(enrolment.secret),
  });
  state[key] = { email, secret: enrolment.secret, accepted: true };
  save();
  log(`  ${key} ${email} created`);
  return adminSignIn(email, password, enrolment.secret, market);
}

/** Ensures both admins exist; answers `{ admin, reviewer }`, two signed-in sessions. */
export async function adminPack({ scenario, state, save, password, log }) {
  const common = { market: scenario.market, state, save, password, log };
  const admin = await ensureAdmin({
    key: 'admin',
    command: 'first-admin',
    person: scenario.admin,
    ...common,
  });
  const reviewer = await ensureAdmin({
    key: 'reviewer',
    command: 'second-admin',
    person: scenario.reviewer,
    ...common,
  });
  return { admin, reviewer };
}
