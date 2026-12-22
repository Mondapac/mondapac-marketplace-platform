// Pack "handover" (pilot profile only): turns the finished set-up into a database one person runs.
//   1. every open request is approved by the set-up reviewer, so the Admin Inbox starts empty;
//   2. the scenario's review areas are switched off: with one admin nobody could approve a change;
//   3. the set-up reviewer is disabled, which leaves one admin account that can sign in;
//   4. the admin's authenticator is reset with the operator's own command, and the admin and the
//      seller are each mailed a link to choose a password (Mailpit, on this machine).
// The passwords and the authenticator secret of the set-up were random and local; they are removed
// from the state file at the end, so nobody can sign in with them. Runs once: afterwards the loader
// refuses to run again on this database.
import { Session, adminSignIn, freshCode } from '../lib.mjs';
import { operatorCommand } from './admin.mjs';
import { approveOpen } from './requests.mjs';

const POLICY_STEP_UP = 'system-requests.policy.change';
const DECIDE_STEP_UP = 'system-requests.request.decide-high';

async function stepUp(session, secret, actionKey) {
  const verified = await session.request('POST', '/identity/admin/step-up/verify', {
    actionKey,
    code: await freshCode(secret),
  });
  if (verified.status >= 300)
    throw new Error(`step-up ${actionKey}: ${verified.status} ${JSON.stringify(verified.body)}`);
}

/** The open requests of every area. */
async function openRequests(admin) {
  const list = await admin.ok('GET', '/system-requests/admin/requests?status=open&pageSize=100');
  return list.rows.filter((row) => row.status === 'open');
}

async function switchReviewsOff({ admin, reviewer, scenario, state, log }) {
  const policy = await admin.ok('GET', '/system-requests/admin/review-policy');
  let changed = 0;
  for (const area of scenario.reviewsOff) {
    const row = policy.areas.find((item) => item.area === area);
    if (row === undefined) throw new Error(`the API has no review area ${area}`);
    if (!row.enabled) continue;
    await stepUp(admin, state.admin.secret, POLICY_STEP_UP);
    await admin.ok('PUT', `/system-requests/admin/review-policy/areas/${area}`, {
      enabled: false,
      risk: row.risk,
      expectedVersion: row.version,
      note: 'One admin runs the first launch; switch on again when a second admin joins.',
    });
    changed += 1;
  }
  log(`  ${changed} review areas switched off (one admin)`);
  // The policy changes are themselves high-risk requests: one fresh code each.
  for (const row of await openRequests(admin)) {
    await stepUp(reviewer, state.reviewer.secret, DECIDE_STEP_UP);
    await reviewer.ok('POST', `/system-requests/admin/requests/${row.id}/approve`, {});
  }
  const left = await openRequests(admin);
  if (left.length > 0) throw new Error(`${left.length} system requests are still open`);
}

async function adminAccounts(admin) {
  const rows = [];
  let after;
  do {
    const page = await admin.ok(
      'GET',
      `/identity/admin/team?limit=50${after === undefined ? '' : `&after=${after}`}`,
    );
    rows.push(...page.items);
    after = page.next ?? undefined;
  } while (after !== undefined);
  return rows;
}

/** Disables the set-up reviewer and checks that one admin account is left. */
async function disableReviewer({ admin, scenario, log }) {
  const team = await adminAccounts(admin);
  const helper = team.find((row) => row.email === scenario.reviewer.email);
  if (helper === undefined) throw new Error('the set-up reviewer is not in the admin team');
  if (helper.status === 'active')
    await admin.ok('POST', `/identity/admin/accounts/${helper.accountId}/disable`, {});
  const active = (await adminAccounts(admin)).filter((row) => row.status === 'active');
  if (active.length !== 1 || active[0].email !== scenario.admin.email)
    throw new Error(`expected one active admin account, found ${active.length}`);
  log('  the set-up reviewer is disabled; one admin account is active');
}

/** Hands the accounts over: a new authenticator, links to choose a password, no secret left. */
async function handAccountsOver({ scenario, state, save, log }) {
  await operatorCommand('reset-admin-second-factor', scenario.market, scenario.admin.email, {
    unless: 'second-factor.none',
  });
  await new Session('admin', scenario.market).ok('POST', '/identity/admin/password-reset-email', {
    email: scenario.admin.email,
  });
  for (const seller of scenario.sellers)
    await new Session('seller', scenario.market).ok(
      'POST',
      '/identity/seller/password-reset-email',
      { email: seller.email },
    );
  delete state.password;
  delete state.finishing;
  for (const key of ['admin', 'reviewer']) state[key] = { accepted: true };
  state.handedOver = new Date().toISOString();
  save();
  log('  links to choose a password are in Mailpit (http://localhost:8025), valid for 60 minutes');
  log('  a link that ran out: use "Forgot password" on the sign-in page');
}

export async function handoverPack({ admin, reviewer, scenario, state, save, log }) {
  for (const area of scenario.reviewsOff) await approveOpen(reviewer, area, log);
  await switchReviewsOff({ admin, reviewer, scenario, state, log });
  // From here the packs cannot run again (their two admins stop signing in), so a rerun goes on
  // with finishHandover from the step saved here.
  state.finishing = 'reviewer';
  save();
  await finishHandover({ admin, scenario, state, save, log });
}

/** The last steps, each safe to repeat. `admin` is signed in here when a rerun has no session. */
export async function finishHandover({ admin, scenario, state, save, log }) {
  if (state.finishing === 'reviewer') {
    const session =
      admin ??
      (await adminSignIn(
        scenario.admin.email,
        state.password,
        state.admin.secret,
        scenario.market,
      ));
    await disableReviewer({ admin: session, scenario, log });
    state.finishing = 'accounts';
    save();
  }
  await handAccountsOver({ scenario, state, save, log });
}
