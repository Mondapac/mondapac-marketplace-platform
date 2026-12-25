// Shared helpers of the operational test data loader (and the demo seed it replaces): an HTTP
// client that behaves like a panel's server, a TOTP generator for the admin's second factor and a
// Mailpit reader. No dependencies, and nothing imported from apps/*.
import crypto from 'node:crypto';

export const API = process.env.OPS_API_URL ?? process.env.DEMO_API_URL ?? 'http://localhost:3000';
export const MAILPIT = process.env.MAIL_CATCHER_URL ?? 'http://localhost:8025';
/** The default Market of a Session; the loader passes the Market it runs for. */
export const MARKET = process.env.DEMO_MARKET ?? 'AU';
export const ORIGINS = {
  admin: process.env.ADMIN_PANEL_ORIGIN ?? 'http://admin.localhost:3002',
  seller: process.env.SELLER_PANEL_ORIGIN ?? 'http://seller.localhost:3001',
  customer: process.env.STOREFRONT_ORIGIN ?? 'http://storefront.localhost:3003',
};

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(text) {
  let bits = '';
  for (const ch of text.replace(/=+$/, '').toUpperCase())
    bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for a base32 secret. */
export function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[19] & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const lastStepUsed = new Map();

/**
 * A code the loader has not sent yet. The API accepts a code once and counts a replayed one as a
 * failure towards the account's lock (BUG-035), so when this secret's code for the current 30 s
 * step was already sent, wait for the next step instead of sending it again.
 */
export async function freshCode(secret) {
  const step = () => Math.floor(Date.now() / 30000);
  while (lastStepUsed.get(secret) === step()) await sleep(30000 - (Date.now() % 30000) + 1500);
  lastStepUsed.set(secret, step());
  return totp(secret);
}

// Step-up proofs stay valid for 5 minutes on the server (STEP_UP_PROOF_MINUTES); reuse one for 4.
const STEP_UP_REUSE_MS = 4 * 60_000;
const stepUpProofs = new WeakMap();

/** The answers a mailed token gets before the worker has stored its hash (see requestLink). */
const NOT_YET_STORED = new Set(['link.rejected', 'invitation.rejected']);

/** One signed-in (or anonymous) client of one route population. */
/** How long the loader waits for an API that restarts (a laptop compiles it again first). */
const RESTART_SECONDS = Number(process.env.OPS_API_RESTART_SECONDS ?? 600);

/**
 * `fetch` that waits while the API restarts: `nest start --watch` stops it whenever a source file or
 * a shared package changes. A refused connection never reached the API, so any request is safe to
 * send again. A connection that broke later may have been handled: only a read is repeated.
 */
export async function fetchThroughRestart(url, init = {}, seconds = RESTART_SECONDS) {
  const deadline = Date.now() + seconds * 1000;
  for (let told = false; ; told = true) {
    try {
      return await fetch(url, init);
    } catch (error) {
      const code = error.cause?.code;
      const read = (init.method ?? 'GET') === 'GET';
      const broken = code === 'ECONNRESET' || code === 'UND_ERR_SOCKET';
      if (code !== 'ECONNREFUSED' && !(read && broken)) throw error;
      if (Date.now() >= deadline)
        throw new Error(
          `the API did not come back within ${seconds} s: look at the "MondaPac API" window, then run ` +
            'the loader again (it goes on from here)',
          { cause: error },
        );
      if (!told) console.log('  the API is not answering (is it restarting?); waiting for it');
      await sleep(2000);
    }
  }
}

export class Session {
  constructor(population, market = MARKET) {
    this.population = population;
    this.market = market;
    this.cookie = undefined;
    this.csrf = undefined;
  }

  /**
   * `maxWait`: the longest Retry-After, in seconds, this call waits out before it gives up. A
   * `body` that must be new on every attempt (a two-step code) is a function that makes it.
   */
  async request(method, path, body, { maxWait = 90 } = {}) {
    // The API throttles sign-ins; wait out a short Retry-After instead of failing the seed.
    for (let attempt = 0; ; attempt += 1) {
      let answer = await this.#send(method, path, typeof body === 'function' ? await body() : body);
      // A read that met a short outage (502/503/504) is safe to repeat; a write is not, so it is
      // returned as it is and the next run resumes from what exists.
      for (
        let again = 0;
        method === 'GET' && again < 4 && [502, 503, 504].includes(answer.status);
        again += 1
      ) {
        await sleep(1000 * 2 ** again);
        answer = await this.#send(method, path, body);
      }
      const wait = answer.status === 429 ? answer.retryAfter : undefined;
      if (wait === undefined || attempt >= 5 || wait > maxWait) return answer;
      if (wait > 90)
        console.log(`  the API asks to wait ${Math.ceil(wait / 60)} min (rate limit); waiting`);
      await sleep((wait + 1) * 1000);
    }
  }

  async #send(method, path, body) {
    const headers = {
      'x-market-id': this.market,
      origin: ORIGINS[this.population],
      'sec-fetch-site': 'same-origin',
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf) headers['x-csrf-token'] = this.csrf;
    const response = await fetchThroughRestart(API + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { raw: text };
    }
    const set = response.headers.getSetCookie?.() ?? [];
    if (set.length > 0) this.cookie = set[0].split(';', 1)[0];
    if (parsed?.csrfToken) this.csrf = parsed.csrfToken;
    // Most throttled answers name the wait in the body; ordering's only in the Retry-After header.
    const header = Number(response.headers.get('retry-after') ?? NaN);
    const retryAfter =
      parsed?.details?.retryAfterSeconds ?? (Number.isFinite(header) ? header : undefined);
    return { status: response.status, body: parsed, retryAfter };
  }

  get = (path) => this.request('GET', path);
  post = (path, body = {}) => this.request('POST', path, body);
  put = (path, body = {}) => this.request('PUT', path, body);
  patch = (path, body = {}) => this.request('PATCH', path, body);

  /**
   * Uses a link from a mail (a token read out of Mailpit). The worker sends the mail first and
   * stores the link's hash in the unit after it (identity design 9: mail is at least once), so
   * for a moment the mail can be in Mailpit while the API still refuses the token: link.rejected
   * for a mailed link, invitation.rejected for an invitation's token (the admin invitation's
   * enrolment and acceptance; main dff6ecc failed on it). That answer is retried for up to 15 s,
   * with a growing pause (250 ms doubling to 2 s): a refused invitation token stays counted on
   * the Market's per-origin sign-in limit, so the loader must not spend that limit on a wait. Any
   * other answer, or the last one, is returned as it is.
   */
  async requestLink(method, path, body) {
    const deadline = Date.now() + 15000;
    for (let pause = 250; ; pause = Math.min(pause * 2, 2000)) {
      const answer = await this.request(method, path, body);
      if (!NOT_YET_STORED.has(answer.body?.code) || Date.now() >= deadline) return answer;
      await sleep(pause);
    }
  }

  /** Like requestLink, but throws unless the status is 2xx. */
  async okLink(method, path, body) {
    return Session.#checked(method, path, await this.requestLink(method, path, body));
  }

  /** Like request, but throws unless the status is 2xx. */
  async ok(method, path, body) {
    return Session.#checked(method, path, await this.request(method, path, body));
  }

  static #checked(method, path, answer) {
    if (answer.status < 200 || answer.status > 299) {
      throw new Error(
        `${method} ${path} -> ${answer.status} ${JSON.stringify(answer.body).slice(0, 400)}`,
      );
    }
    return answer.body;
  }
}

/** The newest mail to an address whose text matches a pattern, polled for up to 30 s. */
export async function mailLink(address, pattern, { since = 0 } = {}) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const list = await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`)
    ).json();
    for (const message of list.messages ?? []) {
      if (Date.parse(message.Created) < since) continue;
      const full = await (await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)).json();
      const found = pattern.exec(full.Text ?? '');
      if (found) return found[1];
    }
    await sleep(500);
  }
  throw new Error(`no mail to ${address} matching ${pattern} within 30 s (is the worker running?)`);
}

/**
 * Signs the admin in with password and TOTP code; returns the session. A code is accepted once,
 * so when the current one was used a moment ago the sign-in waits for the next 30 s step.
 */
export async function adminSignIn(email, password, secret, market = MARKET) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const session = new Session('admin', market);
    const first = await session.ok('POST', '/identity/admin/sign-in', { email, password });
    if (first.code !== 'second-factor-required')
      throw new Error(`admin sign-in: unexpected ${first.code}`);
    const done = await session.request('POST', '/identity/admin/second-factor', async () => ({
      challengeToken: first.challengeToken,
      code: await freshCode(secret),
    }));
    if (done.status === 200 && done.body.code === 'signed-in') return session;
    if (attempt === 1 || done.body?.code !== 'second-factor.invalid') {
      throw new Error(`admin second factor: ${done.status} ${JSON.stringify(done.body)}`);
    }
    await sleep(30000 - (Date.now() % 30000) + 1500);
  }
  throw new Error('unreachable');
}

/**
 * Gives an admin's session a fresh two-step proof for one action. The endpoint is rate limited, and
 * a code is stale after the wait the API asks for, so every attempt sends a new one.
 */
export async function stepUp(session, secret, actionKey) {
  const verified = await session.request('POST', '/identity/admin/step-up/verify', async () => ({
    actionKey,
    code: await freshCode(secret),
  }));
  if (verified.status >= 300)
    throw new Error(`step-up ${actionKey}: ${verified.status} ${JSON.stringify(verified.body)}`);
}

/**
 * The starter set of business activities (ADR-0040, business activities phase 1): each entry is
 * a code, a name and the department names it reaches. "General store" reaches every department
 * and is the activity the loader gives test sellers, looked up by its code so the sellers can
 * list a product in any department.
 */
export const STARTER_ACTIVITIES = [
  { code: 'butcher', name: 'Butcher', departments: ['Meat', 'Poultry'] },
  { code: 'fishmonger', name: 'Fishmonger', departments: ['Fish and seafood'] },
  { code: 'bakery', name: 'Bakery', departments: ['Bakery', 'Sweets and snacks'] },
  {
    code: 'grocery',
    name: 'Grocery',
    departments: [
      'Pantry',
      'Dairy and eggs',
      'Fresh produce',
      'Spices',
      'Sweets and snacks',
      'Drinks',
      'Household',
    ],
  },
  { code: 'ready-meals', name: 'Ready meals', departments: ['Ready meals'] },
  { code: 'general-store', name: 'General store', departments: null },
];
export const MAIN_ACTIVITY_CODE = 'general-store';

/**
 * Makes sure the starter set (or the scenario's own set) exists, creating what is missing by code,
 * and returns the activities by code. A "General" activity left by an older loader run is renamed to
 * "General store" so its sellers keep it.
 */
export async function ensureStarterActivities(admin, locale, activities = STARTER_ACTIVITIES) {
  const listed = await admin.ok('GET', '/catalog/admin/business-activities?limit=100');
  const byCode = new Map(listed.items.map((row) => [row.code, row]));
  const tree = await admin.ok('GET', '/catalog/admin/categories');
  const departments = tree.categories.filter((row) => row.depth === 0 && row.status === 'active');
  // A department is named by its name or, in a scenario with its own activities, by its slug.
  const idsByName = new Map(
    departments.flatMap((row) => [
      [row.name ?? row.names?.[locale], row.id],
      [row.slug, row.id],
    ]),
  );
  for (const entry of activities) {
    const categoryIds =
      entry.departments === null
        ? departments.map((row) => row.id)
        : entry.departments.map((name) => idsByName.get(name)).filter((id) => id !== undefined);
    // A scenario whose tree lacks the departments of a starter entry (the E2E seed) skips it;
    // "General store" always reaches every department the tree has.
    if (categoryIds.length === 0 && entry.code !== MAIN_ACTIVITY_CODE) continue;
    const existing = byCode.get(entry.code);
    if (existing !== undefined) {
      // Repairs an activity made before the catalog pack ran (no departments), or switched off.
      const detail = await admin.ok('GET', `/catalog/admin/business-activities/${existing.id}`);
      const row = detail.activity ?? detail;
      const empty = (row.categoryIds ?? []).length === 0;
      if (empty || row.status === 'inactive') {
        await admin.ok('PUT', `/catalog/admin/business-activities/${existing.id}`, {
          version: row.version,
          names: row.names,
          description: row.description ?? null,
          categoryIds: empty ? categoryIds : row.categoryIds,
          status: 'active',
        });
      }
      continue;
    }
    const legacy = entry.code === MAIN_ACTIVITY_CODE ? byCode.get('general') : undefined;
    if (legacy !== undefined) {
      const detail = await admin.ok('GET', `/catalog/admin/business-activities/${legacy.id}`);
      const saved = await admin.ok('PUT', `/catalog/admin/business-activities/${legacy.id}`, {
        version: (detail.activity ?? detail).version,
        names: { [locale]: entry.name },
        categoryIds,
      });
      byCode.set(entry.code, saved.activity ?? saved);
      continue;
    }
    const created = await admin.ok('POST', '/catalog/admin/business-activities', {
      names: { [locale]: entry.name },
      code: entry.code,
      categoryIds,
    });
    byCode.set(entry.code, created.activity);
  }
  return byCode;
}

/** The activity of a code, creating the starter set (or the scenario's own set) when it is missing. */
async function activityOf(
  admin,
  locale,
  { activities = STARTER_ACTIVITIES, code = MAIN_ACTIVITY_CODE },
) {
  const activity = (await ensureStarterActivities(admin, locale, activities)).get(code);
  if (activity === undefined) throw new Error(`no business activity ${code} for the seller`);
  return activity;
}

/**
 * The seller's own choice of its main business activity, which its application needs before it can
 * be submitted. The admin makes sure the Market has the activity.
 */
export async function chooseMainActivity(admin, session, locale, choice = {}) {
  const activity = await activityOf(admin, locale, choice);
  await session.ok('PUT', '/sellers/my-file/activities', {
    mainActivityId: activity.id,
    extraActivityIds: [],
  });
}

/**
 * The seller's answer to the indirect-tax question, which its application needs before it can be
 * submitted: registered since a day (`YYYY-MM-DD`), or not registered when none is given.
 */
export async function answerTaxRegistration(session, registeredFrom = null) {
  const file = await session.ok('GET', '/sellers/my-file');
  await session.ok('PUT', '/sellers/my-file/tax-registration', {
    registered: registeredFrom !== null,
    effectiveFrom: registeredFrom,
    expectedVersion: file.version,
  });
}

/**
 * Submits the seller's file: agrees to the versions on show now (the Seller terms, the licence
 * statement and that the details are true), as the seller does on the review step.
 */
export async function submitSellerFile(session, label) {
  const documents = await session.ok('GET', '/sellers/my-file/documents');
  const submitted = await session.post('/sellers/my-file/submit', {
    sellerTerms: documents.sellerTerms.versionNo,
    licenceStatement: documents.licenceStatement.versionNo,
    detailsStatement: documents.detailsStatement.versionNo,
  });
  if (submitted.status !== 200 && submitted.body?.code !== 'file.already-submitted') {
    throw new Error(`${label}: submit -> ${submitted.status} ${JSON.stringify(submitted.body)}`);
  }
}

/**
 * The business activities an approval names: the ones the seller asked for, which it then assigns.
 * An application submitted before the choice was mandatory has none: the admin sets the activity
 * first and the approval names nothing.
 */
export async function approvalActivities(admin, secret, sellerId, revisionId, locale, choice = {}) {
  const checklist = await admin.ok(
    'GET',
    `/sellers/admin/${sellerId}/review/checklist?revisionId=${revisionId}`,
  );
  if (checklist.source === 'requested') {
    const of = (main) =>
      checklist.activities.filter((row) => row.main === main).map((row) => row.activityId);
    return { requestedActivities: { mainActivityId: of(true)[0], extraActivityIds: of(false) } };
  }
  if (checklist.source === 'none') await setMainActivity(admin, secret, sellerId, locale, choice);
  return {};
}

/**
 * Gives a seller its main business activity (ADR-0040 decision 4: an approval needs one): the
 * "General store" activity, found by its code. The change needs a fresh two-step code for its
 * action, and a code is accepted once, so a code is never sent twice (freshCode), and one proof
 * serves every seller for 4 minutes.
 */
async function setMainActivity(admin, secret, sellerId, locale, choice) {
  const activityId = (await activityOf(admin, locale, choice)).id;
  const actionKey = 'sellers.business-activity.change';
  const proofs = stepUpProofs.get(admin) ?? new Map();
  stepUpProofs.set(admin, proofs);
  if (Date.now() - (proofs.get(actionKey) ?? 0) > STEP_UP_REUSE_MS) {
    await stepUp(admin, secret, actionKey);
    proofs.set(actionKey, Date.now());
  }
  await admin.ok('PUT', `/sellers/admin/${sellerId}/business-activities`, {
    mainActivityId: activityId,
    extraActivityIds: [],
    reason: 'Loader: main activity before approval',
  });
}

/**
 * Finds one Offer in the admin review queue, following the keyset cursor (`nextAfterId`) page by
 * page. The queue is oldest-first and holds every seller's waiting Offers, so a fixed first page
 * misses an Offer once more than 50 rows wait ahead of it (a rerun after a failed run). Returns
 * the row, or null when the Offer is not waiting.
 */
export async function findInReviewQueue(admin, offerId) {
  let afterId = null;
  for (;;) {
    const query = `limit=50${afterId === null ? '' : `&afterId=${encodeURIComponent(afterId)}`}`;
    const page = await admin.ok('GET', `/catalog/admin/review-queue?${query}`);
    const row = page.items.find((item) => item.offerId === offerId);
    if (row) return row;
    if (!page.nextAfterId || page.items.length === 0) return null;
    afterId = page.nextAfterId;
  }
}
