import { createECDH } from 'node:crypto';
import path from 'node:path';
import { parseMarketId } from '@mondapac/shared-kernel';
import type { MarketId } from '@mondapac/shared-kernel';
import { z } from 'zod';
import { isLiveStripeKey } from './stripe-mode';
import {
  parseClientAddressTrust,
  parseEdgeProxy,
  type ClientAddressTrust,
  type EdgeProxy,
} from '../http/client-address-trust';
import { STACK_SECRET_FORMAT } from './stack-secret-format';

// apps/api/{src|dist}/platform/config -> repository root
const DEFAULT_MARKET_CONFIG_DIR = path.resolve(__dirname, '../../../../../config/markets');
const DEFAULT_SERVICE_AREA_CONFIG_DIR = path.resolve(
  __dirname,
  '../../../../../config/service-areas',
);
const DEFAULT_SERVICE_AREA_BOUNDARY_DIR = path.resolve(
  __dirname,
  '../../../../../config/service-area-boundaries',
);
const DEFAULT_MARKET_MAP_DIR = path.resolve(__dirname, '../../../../../config/market-map');
const DEFAULT_POSTAL_AREA_DIR = path.resolve(__dirname, '../../../../../config/postal-areas');
const DEFAULT_LOCALE_CONFIG_DIR = path.resolve(__dirname, '../../../../../config/locales');

/** A Market code as used in `market_id` columns (ADR-0004), by the kernel's single rule. */
const marketCode = z.string().transform((value, context) => {
  const marketId = parseMarketId(value);
  if (marketId.ok) return marketId.value;
  context.addIssue('must be a market code such as "NZ"');
  return z.NEVER;
});

const WEBHOOK_SECRET = 'whsec_[A-Za-z0-9+/=_]{8,200}';
const MARKET_SECRET = `[A-Z][A-Z0-9_]{1,7}=${WEBHOOK_SECRET}`;
/** Also the pattern of the key when it is entered on the Connections page (ADR-0080), as the next two. */
export const API_KEY = '[A-Za-z0-9_-]{20,500}';
const HMAC_KEY = /^[A-Za-z0-9_+/=.-]{32,200}$/;
const HMAC_KEY_MESSAGE = 'must be 32 to 200 characters of A-Z a-z 0-9 _ + / = . -';
/** The keys `.env.example` shows with a `dev-only-` value: published, so refused in production. */
const EXAMPLE_KEYED = [
  'PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K1',
  'PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K2',
  'PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K3',
  'PROMOTIONS_CODE_PEPPER',
  'ASSISTANT_PREVIEW_TOKEN_KEY',
  'AGENTS_HMAC_KEY_K1',
  'AGENTS_HMAC_KEY_K2',
  'AGENTS_HMAC_KEY_K3',
  'IDENTITY_EMAIL_MARK_HMAC_KEY_K1',
  'IDENTITY_EMAIL_MARK_HMAC_KEY_K2',
  'IDENTITY_EMAIL_MARK_HMAC_KEY_K3',
] as const;
/** Exactly 32 random bytes as base64, such as `openssl rand -base64 32` prints. */
const RANDOM_KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;
const RANDOM_KEY_MESSAGE = 'must be 32 random bytes as base64 (openssl rand -base64 32)';
/** The AWS regions mail may be sent from; another one needs a data-residency decision first. */
const SES_REGIONS = ['ap-southeast-2'] as const;
const SES_TOPIC_ARN = new RegExp(
  `^arn:aws:sns:(${SES_REGIONS.join('|')}):(\\d{12}):[A-Za-z0-9_-]{1,256}$`,
);
export const BEDROCK_KEY = '[A-Za-z0-9+/=_-]{20,2000}';
/** The in-house route's key: at least 32 characters, so a short shared secret is refused. */
export const IN_HOUSE_KEY = '[A-Za-z0-9+/=_-]{32,500}';
const MARKET_VALUE = (value: string): string => `[A-Z][A-Z0-9_]{1,7}=${value}`;
/** A carrier key or webhook secret: long enough to be guessed by no one, in a URL-safe alphabet. */
const CARRIER_SECRET = '[A-Za-z0-9_-]{24,200}';
/** An external fleet's customer or client id: an identifier, not a secret, but still not logged. */
const FLEET_ID = '[A-Za-z0-9_-]{8,100}';

/** A Zoom2u API key (a bearer token): printable token characters, 20 to 500 of them. */
const ZOOM2U_KEY = '[A-Za-z0-9._~+/-]{20,500}';

/** A Mapbox access token: public (`pk.`) or secret (`sk.`). */
export const MAPBOX_SEARCH_TOKEN = /^[ps]k\.[A-Za-z0-9._-]{20,400}$/;

/** An access key of the ABN Lookup web services: the GUID the register emails after registration. */
const ABR_GUID = '[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}';

/** A KMS key by its full ARN, never an alias. */
const KMS_KEY_ARN =
  /^arn:aws[a-z-]*:kms:[a-z]{2}(-[a-z]+)+-\d:\d{12}:key\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KMS_KEY_ARN_MESSAGE =
  'must be a KMS key ARN such as arn:aws:kms:ap-southeast-2:111122223333:key/<uuid> (not an alias)';

/** An Australia Post API key or password: printable token characters, no colon (Basic auth). */
const AUSPOST_SECRET = '[A-Za-z0-9._~+/-]{8,200}';
/** An Australia Post account number (MyPost Business): letters and digits. */
const AUSPOST_ACCOUNT = '[A-Za-z0-9]{6,20}';

const hostedMarkets = z
  .string({ error: 'HOSTED_MARKETS is required; there is no default market (ADR-0003)' })
  .transform((value) =>
    value
      .split(',')
      .map((code) => code.trim())
      .filter((code) => code.length > 0),
  )
  .pipe(z.array(marketCode).min(1, 'HOSTED_MARKETS must list at least one market'))
  .refine((codes) => new Set(codes).size === codes.length, 'HOSTED_MARKETS has duplicates');

/**
 * The process roles (platform persistence design 8; ADR-0006 decision 4, ADR-0008 decision 1):
 * `api` serves HTTP, `worker` runs the relay and the scheduler, `photo-worker` runs the photo
 * studio jobs and nothing else (photo studio phase 1b; its own deployment unit of the same image).
 * `operator` runs one operator command on a server, with a database login of its own, and ends.
 */
export const APP_ROLES = ['api', 'worker', 'photo-worker', 'operator'] as const;
export type AppRole = (typeof APP_ROLES)[number];

const envSchema = z.object({
  // Required, no default (PA7): a worker that silently started as `api` would relay nothing.
  APP_ROLE: z.enum(APP_ROLES, {
    error:
      'APP_ROLE is required and must be "api", "worker", "photo-worker" or "operator"; there is no default',
  }),
  // Photo worker (photo studio phase 1b): photos processed at once (1 or 2) and the most time one
  // photo may take. Read only by the `photo-worker` role.
  PHOTO_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(2).default(1),
  PHOTO_WORKER_JOB_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(300_000).default(60_000),
  // Photo cutout engine (photo studio phase 2b); read only by the `photo-worker` role. `none` (the
  // default) = no cutout. `local-cpu` runs the model on this machine's CPU in a child process (about
  // 30 s and up to ~14 GB per photo): staging only until john decides otherwise, so in production
  // it is refused unless PHOTO_CUTOUT_ALLOW_IN_PRODUCTION is true.
  PHOTO_CUTOUT_ENGINE: z.enum(['none', 'local-cpu']).default('none'),
  PHOTO_CUTOUT_MODEL_PATH: z.string().min(1).optional(),
  PHOTO_CUTOUT_MODEL_SHA256: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters')
    .optional(),
  PHOTO_CUTOUT_MODEL_MEMORY_MB: z.coerce.number().int().min(512).max(65_536).default(14_336),
  PHOTO_CUTOUT_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(600_000).default(180_000),
  PHOTO_CUTOUT_ALLOW_IN_PRODUCTION: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // The worker's own brakes on the cutout (photo studio phase 2c-1): no cutout while more jobs than
  // this wait in the Market's queue, or while the 1-minute load per CPU is above this.
  PHOTO_CUTOUT_MAX_QUEUE: z.coerce.number().int().min(1).max(10_000).default(50),
  PHOTO_CUTOUT_MAX_LOAD_PER_CPU: z.coerce.number().min(0.1).max(8).default(0.85),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  HOSTED_MARKETS: hostedMarkets,
  API_DOCS_ENABLED: z.enum(['true', 'false']).default('false'),
  CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED: z.enum(['true', 'false']).default('false'),
  // The ceiling of the SEO indexing switch (SEO admin plan 3.1): `off` (the default) keeps every page
  // out of the index whatever the panel says; `on` lets the panel setting decide. The buyer app
  // reads the same two names; keep them in step. STOREFRONT_SAMPLE_DATA is `on` unless set `off`:
  // while it is on, the panel cannot turn indexing on.
  STOREFRONT_INDEXING: z.enum(['on', 'off']).default('off'),
  STOREFRONT_SAMPLE_DATA: z.enum(['on', 'off']).default('on'),
  // The local operational test environment (scripts/ops-data): the catalog seed jobs it switches
  // off, comma-separated, so the loader builds the category tree, attributes and cultures through
  // the admin API instead. Only the names in SWITCHABLE_SEED_JOBS; refused unless NODE_ENV is
  // explicitly development or test, so a production worker always runs every seed.
  CATALOG_SEED_JOBS_OFF: z.string().max(500).optional(),
  // The storefront end-to-end tests (scripts/e2e/start-stack.sh): the signing secret of the test
  // fleet's status webhook (`fake_test`, shipping), one for every hosted Market and made per run.
  // Refused unless NODE_ENV is explicitly development or test: production has no test fleet.
  FAKE_TEST_FLEET_WEBHOOK_SECRET: z
    .string()
    .regex(new RegExp(`^${CARRIER_SECRET}$`), 'must be 24 to 200 of A-Z a-z 0-9 _ -')
    .optional(),
  // ADR-0026 decision 8: the AI break-glass of this Region Stack. `true` forces every AI capability
  // off, never on; unset is `false`; any other value fails boot, so a typo never leaves AI running.
  AI_KILL_SWITCH: z.enum(['true', 'false']).default('false'),
  MARKET_CONFIG_DIR: z.string().min(1).default(DEFAULT_MARKET_CONFIG_DIR),
  SERVICE_AREA_CONFIG_DIR: z.string().min(1).default(DEFAULT_SERVICE_AREA_CONFIG_DIR),
  SERVICE_AREA_BOUNDARY_DIR: z.string().min(1).default(DEFAULT_SERVICE_AREA_BOUNDARY_DIR),
  MARKET_MAP_DIR: z.string().min(1).default(DEFAULT_MARKET_MAP_DIR),
  POSTAL_AREA_DIR: z.string().min(1).default(DEFAULT_POSTAL_AREA_DIR),
  LOCALE_CONFIG_DIR: z.string().min(1).default(DEFAULT_LOCALE_CONFIG_DIR),
  DATABASE_URL: z
    .string({ error: 'DATABASE_URL is required' })
    .regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgresql:// connection URL'),
  // Kazem, spike 6 decision 2: an explicit pool maximum per process, 10 unless set.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  // ADR-0054: the Redis of the per-origin rate-limit counters. Host, port and database only: the
  // user name and password are separate variables (K1 secrets), and a query string is refused, so
  // the URL can never switch certificate checks off. rediss:// (TLS) in production.
  REDIS_URL: z
    .string()
    .regex(
      /^rediss?:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::\d{1,5})?(?:\/\d{1,2})?$/,
      'must be redis://host[:port][/db] or rediss://host[:port][/db], with no user, password or query (they have their own variables)',
    )
    .optional(),
  REDIS_USERNAME: z
    .string()
    .regex(/^[A-Za-z0-9_.-]{1,64}$/, 'must be 1 to 64 characters of A-Z a-z 0-9 _ . -')
    .optional(),
  REDIS_PASSWORD: z.string().min(1).max(512).optional(),
  // ADR-0054 decision 5: the rollback switch. `postgres` counts every class in PostgreSQL again,
  // without a code revert; `redis` requires REDIS_URL. Unset: Redis when REDIS_URL is set.
  RATE_LIMIT_STORE: z.enum(['redis', 'postgres']).optional(),
  // Identity design 9: the local mail catcher's HTTP base URL (Mailpit's UI/API port).
  MAIL_CATCHER_URL: z
    .url({ protocol: /^https?$/, error: 'must be an http(s) URL such as http://localhost:8025' })
    .optional(),
  // Email through Amazon SES (docs/security/runbooks/amazon-ses.md): the SNS topic that tells us
  // of bounces and complaints, which also pins the AWS account and the region, the configuration set
  // that publishes to it, and the keys of the one-way marks of blocked addresses. All or none; without
  // them an Amazon SES key is refused in the panel. The access key itself is kept on the Connections page.
  MAIL_SES_EVENTS_TOPIC_ARN: z
    .string()
    .regex(
      SES_TOPIC_ARN,
      `must be an SNS topic ARN of ${SES_REGIONS.join(' or ')} such as arn:aws:sns:ap-southeast-2:111122223333:mail-events`,
    )
    .optional(),
  MAIL_SES_CONFIGURATION_SET: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be 1 to 64 characters of A-Z a-z 0-9 _ -')
    .optional(),
  MAIL_BLOCK_HMAC_KEY_K1: z.string().regex(RANDOM_KEY, RANDOM_KEY_MESSAGE).optional(),
  MAIL_BLOCK_HMAC_KEY_K2: z.string().regex(RANDOM_KEY, RANDOM_KEY_MESSAGE).optional(),
  MAIL_BLOCK_HMAC_KEY_K3: z.string().regex(RANDOM_KEY, RANDOM_KEY_MESSAGE).optional(),
  MAIL_BLOCK_HMAC_CURRENT_VERSION: z.coerce.number().int().min(1).max(3).optional(),
  // Object storage (file storage pilot F2). OBJECT_STORE_DRIVER picks the backend: `disk` (a
  // folder on the server, OBJECT_STORE_DIR) or `s3` (Amazon S3 or an S3-compatible server). Unset
  // with OBJECT_STORE_DIR set means `disk` (the earlier behaviour); unset with no directory means
  // uploads answer "unavailable". With `s3`, OBJECT_STORE_DIR is read only by the migration command.
  OBJECT_STORE_DRIVER: z.enum(['disk', 's3']).optional(),
  OBJECT_STORE_DIR: z.string().min(1).max(500).optional(),
  OBJECT_STORE_S3_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid S3 bucket name')
    .optional(),
  OBJECT_STORE_S3_REGION: z
    .string()
    .regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'must be an AWS region such as ap-southeast-2')
    .optional(),
  // Both or neither: with neither, the AWS default credential chain applies (an instance role).
  OBJECT_STORE_S3_ACCESS_KEY_ID: z.string().min(1).max(256).optional(),
  OBJECT_STORE_S3_SECRET_ACCESS_KEY: z.string().min(1).max(512).optional(),
  // The audit log's copy outside the server (platform-audit.md 8), for the worker only; how to make
  // it: docs/security/runbooks/audit-anchor.md. All six or none; none: anchors are log lines.
  AUDIT_ANCHOR_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid S3 bucket name')
    .optional(),
  AUDIT_ANCHOR_REGION: z
    .string()
    .regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'must be an AWS region such as ap-southeast-2')
    .optional(),
  AUDIT_ANCHOR_WRITE_ACCESS_KEY_ID: z.string().min(1).max(256).optional(),
  AUDIT_ANCHOR_WRITE_SECRET_ACCESS_KEY: z.string().min(1).max(512).optional(),
  AUDIT_ANCHOR_READ_ACCESS_KEY_ID: z.string().min(1).max(256).optional(),
  AUDIT_ANCHOR_READ_SECRET_ACCESS_KEY: z.string().min(1).max(512).optional(),
  // Where the operator log goes on a production server without that copy: `stderr`, only while it
  // holds no real data. Unset there, an operator command refuses (platform-audit.md 9.2).
  OPERATOR_LOG: z.enum(['stderr']).optional(),
  // Subject keys' regional wrapping key (platform-foundations design 4 row 10). `local` (the
  // default) is the stand-in of development and CI and refuses any other NODE_ENV; `kms` wraps
  // with an AWS KMS symmetric key, named by its full key ARN (never an alias), with the AWS
  // default credential chain only (an instance role; no key pair here).
  SUBJECT_KEY_WRAPPER: z.enum(['local', 'kms']).default('local'),
  SUBJECT_KEY_KMS_KEY_ARN: z.string().regex(KMS_KEY_ARN, KMS_KEY_ARN_MESSAGE).optional(),
  // The wrapping key of the keys an admin saves in Settings > Connections (ADR-0080). `none` (the
  // default): the panel can save and read no key, and the server's own variables count as before,
  // unless the database holds a connection, which is then off. `file`: a random key in a file outside
  // the database, for a pilot on one computer only. `kms`: an AWS KMS key of its own.
  CONNECTION_KEY_WRAPPER: z.enum(['none', 'file', 'kms']).default('none'),
  CONNECTION_KEY_FILE: z.string().min(1).max(1024).optional(),
  CONNECTION_KEY_KMS_KEY_ARN: z.string().regex(KMS_KEY_ARN, KMS_KEY_ARN_MESSAGE).optional(),
  // File storage pilot F12: the ClamAV daemon (clamd) that scans certificate files. Unset: no scan,
  // which is allowed only while CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED is false.
  CLAMD_HOST: z.string().min(1).max(255).optional(),
  CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  CLAMD_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
  // Which mode of Stripe this server uses (ADR-0086). `live` takes real money, so it is said here and
  // never guessed from a key: a live key without it, or a test key with it, stops the start.
  STRIPE_MODE: z.enum(['test', 'live']).default('test'),
  // Phase 5: the Stripe secret key of the card payment, of the mode STRIPE_MODE names
  // (stripeModeIssues). The value is never echoed.
  STRIPE_SECRET_KEY: z
    .string()
    .regex(
      /^(sk|rk)_(test|live)_[A-Za-z0-9_]{8,200}$/,
      'must be a Stripe secret or restricted key (sk_ or rk_)',
    )
    .optional(),
  // The platform's own Stripe account (acct_), named so that a key entered in the admin panel is refused
  // when it belongs to another account (ADR-0080 decision 9). Production keeps no Stripe key from the
  // panel without it. An id, not a secret, but never in the repository.
  STRIPE_ACCOUNT_ID: z
    .string()
    .regex(/^acct_[A-Za-z0-9]{8,64}$/, 'must be a Stripe account id (acct_)')
    .optional(),
  // The browser's half of STRIPE_SECRET_KEY, for the card fields of the checkout page. Optional: the
  // storefront may hold it itself.
  STRIPE_TEST_PUBLISHABLE_KEY: z.preprocess(
    // The start scripts of a local stack read the same line, and take a blank one as absent.
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .regex(
        /^pk_test_[A-Za-z0-9]{8,200}$/,
        'must be a Stripe test-mode publishable key (pk_test_)',
      )
      .optional(),
  ),
  // The same for STRIPE_MODE=live. A name of its own, so a line copied from a test stack never counts.
  STRIPE_LIVE_PUBLISHABLE_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .regex(
        /^pk_live_[A-Za-z0-9]{8,200}$/,
        'must be a Stripe live-mode publishable key (pk_live_)',
      )
      .optional(),
  ),
  // The Stripe payment method configuration (pmc_) the card payment's PaymentIntent names: cards
  // with Apple Pay and Google Pay only; the allowed methods live in this configuration
  // (scripts/stripe-test/ensure-card-only-config.mjs makes it). Unset: ordering starts no card
  // payment, rather than one open to every method of the account. An id, not a secret.
  STRIPE_PAYMENT_METHOD_CONFIGURATION: z
    .string()
    .regex(/^pmc_[A-Za-z0-9]{8,64}$/, 'must be a Stripe payment method configuration id (pmc_)')
    .optional(),
  // Phase 5 package 2: the signing secrets of the Stripe webhook endpoints (whsec_), one endpoint
  // per Market. Either one secret for every hosted Market (`stripe listen`, or one Market) or
  // `AU=whsec_...,NZ=whsec_...`. Unset for a Market, its webhook answers 503 and Stripe retries.
  // The value is never echoed; checked against HOSTED_MARKETS in parseStripeWebhookSecrets.
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .regex(
      new RegExp(`^(${WEBHOOK_SECRET}|${MARKET_SECRET}(,${MARKET_SECRET})*)$`),
      'must be a Stripe webhook signing secret (whsec_), or MARKET=whsec_ pairs separated by commas',
    )
    .optional(),
  // Phase 5 package 3: the signing secrets of the Stripe "Connect" webhook endpoints (events of
  // connected accounts), same format and rules as STRIPE_WEBHOOK_SECRET. Stripe signs those
  // events with their own secret, so the platform and Connect secrets are separate values.
  STRIPE_CONNECT_WEBHOOK_SECRET: z
    .string()
    .regex(
      new RegExp(`^(${WEBHOOK_SECRET}|${MARKET_SECRET}(,${MARKET_SECRET})*)$`),
      'must be a Stripe webhook signing secret (whsec_), or MARKET=whsec_ pairs separated by commas',
    )
    .optional(),
  // Phase 5 package 6c: the keys that make the keyed hash of a connected account's default external
  // account id (HP-1 condition 2), one per version, and the version new values are made with. A key
  // is long enough to be guessed by no one. Without a key for the current version no transfer is
  // made (payments.unavailable). Server secrets, never echoed; a key is retired only when no stored
  // hash carries its version (runbook).
  PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K1: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K2: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K3: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  // The root of the secrets this server derives (ADR-0084). Never echoed or logged.
  STACK_SECRET: z
    .string()
    .regex(STACK_SECRET_FORMAT, 'must be 32 random bytes in hex, 64 characters of 0-9 a-f')
    .optional(),
  // Promotions phase 2: the pepper that keys the HMAC of generated single-use codes. A server
  // secret, never stored in the database or echoed; without it no batch of codes is generated and
  // none is looked up.
  PROMOTIONS_CODE_PEPPER: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  // Buyer assistant stage 0 (B4): the key that signs the internal preview token an admin takes to
  // the storefront. A server secret, never echoed or logged; without it no preview token is issued
  // or accepted (the internal audience then reaches no storefront visitor).
  ASSISTANT_PREVIEW_TOKEN_KEY: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  /** The on-call roster file of the SOC (docs/design/data/security.md 5); a path, never in the repo. */
  SECURITY_ON_CALL_FILE: z.string().min(1).max(4096).optional(),
  PAYMENTS_EXTERNAL_ACCOUNT_HMAC_CURRENT_VERSION: z.coerce.number().int().min(1).max(3).optional(),
  // Agents phase 2 B1 (ADR-0045 decision 3; data design agents 1): the keys of the HMACs of join
  // codes and of the emails they were issued for (later the agents' contacts too), one per version,
  // and the version new rows use (else the highest set). Without a key no join code is issued
  // (access.unavailable). Server secrets, never echoed; a key is retired only when no open code
  // carries its id (runbook: rotate by adding the next version, then moving the current one).
  AGENTS_HMAC_KEY_K1: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  AGENTS_HMAC_KEY_K2: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  AGENTS_HMAC_KEY_K3: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  AGENTS_HMAC_CURRENT_VERSION: z.coerce.number().int().min(1).max(3).optional(),
  // Marketing 3.2 (R22): the keys of the one-way marks of erased customers' addresses, one per
  // version, and the version new marks use (else the highest set). Without a key no mark is made.
  // Server secrets, never echoed; a key is retired only when no mark was made with it.
  IDENTITY_EMAIL_MARK_HMAC_KEY_K1: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  IDENTITY_EMAIL_MARK_HMAC_KEY_K2: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  IDENTITY_EMAIL_MARK_HMAC_KEY_K3: z.string().regex(HMAC_KEY, HMAC_KEY_MESSAGE).optional(),
  IDENTITY_EMAIL_MARK_HMAC_CURRENT_VERSION: z.coerce.number().int().min(1).max(3).optional(),
  // SHP-02/03: the marketplace's merchant API key at Mondapac Drive and the secret Drive signs its
  // status webhooks with, each as MARKET=value pairs separated by commas (each Market at most once
  // and only hosted ones). A Market without both has its real-time carrier off (sellers ship
  // themselves) and its carrier webhook answers 503. Server secrets, never echoed; checked in
  // parseMarketValues below.
  MONDAPAC_DRIVE_API_KEY: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(CARRIER_SECRET)}(,${MARKET_VALUE(CARRIER_SECRET)})*$`),
      'must be MARKET=key pairs separated by commas (a key is 24 to 200 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  MONDAPAC_DRIVE_WEBHOOK_SECRET: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(CARRIER_SECRET)}(,${MARKET_VALUE(CARRIER_SECRET)})*$`),
      'must be MARKET=secret pairs separated by commas (a secret is 24 to 200 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  // Phase 6 package 5b, the external fleet Uber Direct: its customer id, OAuth client id and OAuth
  // client secret, each as MARKET=value pairs separated by commas (each Market at most once and
  // only hosted ones). A Market without all three has Uber Direct off, whatever its
  // `shipping.uberDirect.enabled` says. Server secrets, never echoed; checked in parseMarketValues.
  UBER_DIRECT_CUSTOMER_ID: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(FLEET_ID)}(,${MARKET_VALUE(FLEET_ID)})*$`),
      'must be MARKET=id pairs separated by commas (an id is 8 to 100 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  UBER_DIRECT_CLIENT_ID: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(FLEET_ID)}(,${MARKET_VALUE(FLEET_ID)})*$`),
      'must be MARKET=id pairs separated by commas (an id is 8 to 100 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  UBER_DIRECT_CLIENT_SECRET: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(CARRIER_SECRET)}(,${MARKET_VALUE(CARRIER_SECRET)})*$`),
      'must be MARKET=secret pairs separated by commas (a secret is 24 to 200 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  // Phase 6 package 5e: the signing secret of Uber Direct's delivery status webhook, as
  // MARKET=secret pairs separated by commas (each Market at most once and only hosted ones). A
  // Market without it has the Uber webhook answer 503 (Uber retries). A server secret, never
  // echoed; it must differ from the OAuth client secret.
  UBER_DIRECT_WEBHOOK_SECRET: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(CARRIER_SECRET)}(,${MARKET_VALUE(CARRIER_SECRET)})*$`),
      'must be MARKET=secret pairs separated by commas (a secret is 24 to 200 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  // Phase 6 package 5c, the external fleet Zoom2u: its API key (a bearer token) as MARKET=key
  // pairs separated by commas (each Market at most once and only hosted ones). A Market without
  // it has Zoom2u off, whatever its `shipping.zoom2u.enabled` says. A server secret, never
  // echoed; checked in parseMarketValues.
  ZOOM2U_API_KEY: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(ZOOM2U_KEY)}(,${MARKET_VALUE(ZOOM2U_KEY)})*$`),
      'must be MARKET=key pairs separated by commas (a key is 20 to 500 of A-Z a-z 0-9 . _ ~ + / -)',
    )
    .optional(),
  // Sellers slice 4b, the business register lookup `abr`: the access key (a GUID) as MARKET=key
  // pairs separated by commas (each Market at most once and only hosted ones). A Market without
  // it has no register lookup, whatever its `sellers.registerLookup.adapter` says. A server
  // secret, never echoed; checked in parseMarketValues.
  ABR_LOOKUP_GUID: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(ABR_GUID)}(,${MARKET_VALUE(ABR_GUID)})*$`),
      'must be MARKET=GUID pairs separated by commas',
    )
    .optional(),
  // The Mapbox token of the address search (buyer site and seller setup, ADR-0080). Counts only until
  // one was saved on Settings > Connections. Empty or unset: people type the address. A server secret,
  // never echoed.
  MAPBOX_SEARCH_TOKEN: z
    .string()
    .trim()
    .refine((value) => value === '' || MAPBOX_SEARCH_TOKEN.test(value), {
      message: 'must be a Mapbox token (pk. or sk.)',
    })
    .optional(),
  // The external fleet DoorDash Drive: its developer id, signing key id and signing secret
  // (base64url, decoded to the HMAC key of the per-request JWT), each as MARKET=value pairs
  // separated by commas (each Market at most once and only hosted ones). A Market without all
  // three has DoorDash Drive off, whatever its `shipping.doordashDrive.enabled` says. Server
  // secrets, never echoed; checked in parseMarketValues.
  DOORDASH_DEVELOPER_ID: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(FLEET_ID)}(,${MARKET_VALUE(FLEET_ID)})*$`),
      'must be MARKET=id pairs separated by commas (an id is 8 to 100 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  DOORDASH_KEY_ID: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(FLEET_ID)}(,${MARKET_VALUE(FLEET_ID)})*$`),
      'must be MARKET=id pairs separated by commas (an id is 8 to 100 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  DOORDASH_SIGNING_SECRET: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(CARRIER_SECRET)}(,${MARKET_VALUE(CARRIER_SECRET)})*$`),
      'must be MARKET=secret pairs separated by commas (a secret is 24 to 200 of A-Z a-z 0-9 _ -, base64url)',
    )
    // The secret is the HMAC key once base64url-decoded, and decoding is lenient: a truncated or
    // mis-pasted value would give a different key and a 401 on every call. Each must re-encode
    // to exactly itself.
    .refine(
      (value) =>
        value.split(',').every((pair) => {
          const secret = pair.slice(pair.indexOf('=') + 1);
          return Buffer.from(secret, 'base64url').toString('base64url') === secret;
        }),
      'each secret must be canonical base64url (it looks truncated or mis-pasted)',
    )
    .optional(),
  // Phase 6 package 5d, the external fleet Australia Post: its API key, API password and account
  // number, each as MARKET=value pairs separated by commas (each Market at most once and only
  // hosted ones). A Market without all three has Australia Post off, whatever its
  // `shipping.auspost.enabled` says. Server secrets, never echoed; checked in parseMarketValues.
  AUSPOST_API_KEY: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(AUSPOST_SECRET)}(,${MARKET_VALUE(AUSPOST_SECRET)})*$`),
      'must be MARKET=key pairs separated by commas (a key is 8 to 200 of A-Z a-z 0-9 . _ ~ + / -)',
    )
    .optional(),
  AUSPOST_API_PASSWORD: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(AUSPOST_SECRET)}(,${MARKET_VALUE(AUSPOST_SECRET)})*$`),
      'must be MARKET=password pairs separated by commas (a password is 8 to 200 of A-Z a-z 0-9 . _ ~ + / -)',
    )
    .optional(),
  AUSPOST_ACCOUNT_NUMBER: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(AUSPOST_ACCOUNT)}(,${MARKET_VALUE(AUSPOST_ACCOUNT)})*$`),
      'must be MARKET=number pairs separated by commas (an account number is 6 to 20 of A-Z a-z 0-9)',
    )
    .optional(),
  // ADR-0037: the BFF networks and their keys. Both empty or unset: the feature is off. Parsed
  // and checked by parseClientAddressTrust below; a secret is never echoed.
  TRUSTED_BFF_CIDRS: z.string().optional(),
  CLIENT_ADDRESS_KEYS: z.string().optional(),
  // ADR-0082: the deployment's own proxy. Both empty or unset: none. Checked by parseEdgeProxy.
  EDGE_CIDRS: z.string().optional(),
  EDGE_CLIENT_ADDRESS_HEADER: z.string().optional(),
  // AI models (ADR-0019 R7, ADR-0052): MARKET=value pairs separated by commas, each Market at most
  // once and only hosted ones. ASSISTANT_MODEL_API_KEY is the key of the anthropic-api route. A
  // Market without the key of a route cannot use that route. Which models a task type uses is the
  // Market's priority list in settings (AI Gateway G4b), never configuration. The key is a server
  // secret, never echoed; the admin screen learns only whether it is set. Prices
  // are the route catalogue's (platform/ai/catalogue), never configuration. Checked in
  // parseMarketValues below.
  ASSISTANT_MODEL_API_KEY: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(API_KEY)}(,${MARKET_VALUE(API_KEY)})*$`),
      'must be MARKET=key pairs separated by commas (a key is 20 to 500 of A-Z a-z 0-9 _ -)',
    )
    .optional(),
  // Bedrock API key of the fallback route (ADR-0052 decision 5), per Market: MARKET=key pairs. A
  // server secret, never echoed. Without it the bedrock-mantle rows are not usable in the Market.
  AI_BEDROCK_API_KEY: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(BEDROCK_KEY)}(,${MARKET_VALUE(BEDROCK_KEY)})*$`),
      'must be MARKET=key pairs separated by commas (a key is 20 to 2000 of A-Z a-z 0-9 + / = _ -)',
    )
    .optional(),
  // Key of the in-house model's route (ADR-0052 decision 6, AI Gateway G6a), per Market: MARKET=key
  // pairs. A server secret the partner team's endpoint checks, never echoed. Without it the
  // in-house-http rows are not usable in the Market.
  AI_IN_HOUSE_API_KEY: z
    .string()
    .regex(
      new RegExp(`^${MARKET_VALUE(IN_HOUSE_KEY)}(,${MARKET_VALUE(IN_HOUSE_KEY)})*$`),
      'must be MARKET=key pairs separated by commas (a key is 32 to 500 of A-Z a-z 0-9 + / = _ -)',
    )
    .optional(),
  // Test-only AI routes (owner decision 6 Dec 2026, ADR-0058): route kinds usable without a recorded
  // data-terms check and outside the Market's residency regions, for testing with synthetic data.
  // Only `anthropic-api`; refused (boot fails) unless NODE_ENV is explicitly development or test.
  AI_TEST_ROUTES: z.string().max(100).optional(),
  // Drafting before approval (ADR-0071 decision 2): a seller whose application was sent may prepare
  // its first products, hours, store description and logo while it waits, in every Market whose purge of
  // abandoned applications is on. `off` closes that on the whole stack.
  SELLER_DRAFTING_BEFORE_APPROVAL: z.enum(['on', 'off']).optional(),
  // Social sign-in: the Google OAuth client of this stack (Google Cloud console, "Web
  // application"). Both or neither; unset: Google sign-in is off in every Market. The secret is a
  // server secret and is never echoed. Each Market that offers it also names its redirect URI
  // (Market config identity.socialSignIn.google.redirectUri).
  GOOGLE_SIGN_IN_CLIENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{10,200}$/, 'must be a Google OAuth client id')
    .optional(),
  GOOGLE_SIGN_IN_CLIENT_SECRET: z
    .string()
    .regex(/^[\x21-\x7e]{10,200}$/, 'must be 10 to 200 printable ASCII characters')
    .optional(),
  // Social sign-in: the Facebook app of this stack (developers.facebook.com, Facebook Login). Both
  // or neither; unset: Facebook sign-in is off in every Market. The secret is a server secret and
  // is never echoed. Each Market that offers it also names its redirect URI (Market config
  // identity.socialSignIn.facebook.redirectUri).
  FACEBOOK_SIGN_IN_APP_ID: z
    .string()
    .regex(/^[0-9]{5,30}$/, 'must be a Facebook app id (digits)')
    .optional(),
  FACEBOOK_SIGN_IN_APP_SECRET: z
    .string()
    .regex(/^[0-9a-f]{32,64}$/, 'must be a Facebook app secret (hexadecimal)')
    .optional(),
  // Phone notifications for sellers (Web Push, panel sound phase 2): the VAPID key pair that names
  // this platform to the browsers' push services, and the contact they may write to. All three or
  // none; unset: phone notifications are off in every Market. The private key is a server secret and
  // is never echoed.
  WEB_PUSH_VAPID_PUBLIC_KEY: z
    .string()
    .regex(/^B[A-Za-z0-9_-]{86}$/, 'must be an uncompressed P-256 public key in base64url')
    .optional(),
  WEB_PUSH_VAPID_PRIVATE_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/, 'must be a 32-byte P-256 private key in base64url')
    .optional(),
  WEB_PUSH_VAPID_SUBJECT: z
    .string()
    .max(200)
    .regex(
      /^(?:mailto:[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+|https:\/\/[^\s<>"]+)$/,
      'must be a mailto: address or an https: URL',
    )
    .optional(),
  // The barcode lookup of the Food facts card (DA2 part 5): the User-Agent this stack sends to the
  // open product database (Open Food Facts), which asks every client to name itself and a contact,
  // as `AppName/Version (contact)`. Unset: the lookup is not configured (off) whatever the setting.
  FOOD_BARCODE_USER_AGENT: z
    .string()
    .regex(/^[\x20-\x7e]{10,200}$/, 'must be 10 to 200 printable ASCII characters')
    .optional(),
});

/** `ASSISTANT_MODEL_*` by Market; a Market missing from a record has no value for it. */
export interface AssistantModelConfig {
  readonly apiKeys: Readonly<Record<string, string>>;
  /** Keys of the `bedrock-mantle` route (`AI_BEDROCK_API_KEY`). */
  readonly bedrockApiKeys: Readonly<Record<string, string>>;
  /** Keys of the in-house model's `in-house-http` route (`AI_IN_HOUSE_API_KEY`, G6a). */
  readonly inHouseApiKeys: Readonly<Record<string, string>>;
  /**
   * Retired AI variables still set in the environment (names only, never values): ignored, and
   * logged once as `ai.config.removed` by `platform/ai` so an operator can delete them.
   */
  readonly removedVariables: readonly string[];
  /**
   * `AI_TEST_ROUTES` (ADR-0058): route kinds a test environment may use without a recorded
   * data-terms check and outside the Market's residency regions. Empty in production: the value
   * is refused unless NODE_ENV is explicitly development or test. Absent means none.
   */
  readonly testRoutes?: readonly AiTestRouteKind[];
}

/** The route kinds `AI_TEST_ROUTES` may name: Anthropic's own API only (owner decision 6 Dec 2026). */
export const AI_TEST_ROUTE_KINDS = ['anthropic-api'] as const;
export type AiTestRouteKind = (typeof AI_TEST_ROUTE_KINDS)[number];

/** `AI_TEST_ROUTES` checked: the route kinds, or the issues that fail boot. */
export function parseAiTestRoutes(
  value: string | undefined,
  nodeEnv: string | undefined,
): { readonly routes: readonly AiTestRouteKind[]; readonly issues: readonly string[] } {
  if (value === undefined || value.trim() === '') return { routes: [], issues: [] };
  if (nodeEnv !== 'development' && nodeEnv !== 'test') {
    return {
      routes: [],
      issues: [
        'AI_TEST_ROUTES: refused unless NODE_ENV is explicitly development or test (production uses only checked routes in the Market region)',
      ],
    };
  }
  const names = value.split(',').map((name) => name.trim());
  const allowed: ReadonlySet<string> = new Set(AI_TEST_ROUTE_KINDS);
  if (names.some((name) => !allowed.has(name)) || names.length !== new Set(names).size) {
    return {
      routes: [],
      issues: [`AI_TEST_ROUTES: must be distinct names among ${AI_TEST_ROUTE_KINDS.join(', ')}`],
    };
  }
  return { routes: names as AiTestRouteKind[], issues: [] };
}

/**
 * The AI variables removed in AI Gateway G4d1 (the model tiers): a task type's models are the
 * Market's priority list in settings. Still set, they are ignored and named in a warning; they
 * never fail boot (R8).
 */
export const REMOVED_AI_VARIABLES = ['ASSISTANT_MODEL_FAST', 'ASSISTANT_MODEL_BALANCED'] as const;

/** The migration role's URL: read by the prisma CLI, the scripts and test setup only. */
export const MIGRATION_DATABASE_URL = 'MIGRATION_DATABASE_URL';

/**
 * The worker's own login in a local `.env` (load-env-file.ts). A process gets one database URL, its
 * own, as `DATABASE_URL`; under this name it would hand the worker's login to another role.
 */
export const WORKER_DATABASE_URL = 'WORKER_DATABASE_URL';
/** The same for the login of the operator commands. */
export const OPERATOR_DATABASE_URL = 'OPERATOR_DATABASE_URL';

/**
 * The scheduled jobs `CATALOG_SEED_JOBS_OFF` may switch off: the catalog's starter seeds and
 * nothing else. Roles, permissions and certification types are part of the software and always
 * run (operational test data design, "three kinds of data").
 */
export const SWITCHABLE_SEED_JOBS = [
  'catalog.seed-category-tree',
  'catalog.seed-attributes',
  'catalog.seed-cultures',
] as const;

/** `CATALOG_SEED_JOBS_OFF` checked: the job names, or the issues that fail boot. */
function parseSeedJobsOff(
  value: string | undefined,
  nodeEnv: string | undefined,
): { readonly names: readonly string[]; readonly issues: readonly string[] } {
  if (value === undefined || value.trim() === '') return { names: [], issues: [] };
  if (nodeEnv !== 'development' && nodeEnv !== 'test') {
    return {
      names: [],
      issues: [
        'CATALOG_SEED_JOBS_OFF: refused unless NODE_ENV is explicitly development or test (a production worker runs every seed)',
      ],
    };
  }
  const names = value.split(',').map((name) => name.trim());
  const allowed: ReadonlySet<string> = new Set(SWITCHABLE_SEED_JOBS);
  const unknown = names.filter((name) => !allowed.has(name));
  if (unknown.length > 0 || names.length !== new Set(names).size) {
    return {
      names: [],
      issues: [
        `CATALOG_SEED_JOBS_OFF: must be distinct names among ${SWITCHABLE_SEED_JOBS.join(', ')}`,
      ],
    };
  }
  return { names, issues: [] };
}

export interface AppConfig {
  /**
   * `api` serves HTTP; `worker` runs the relay and the scheduler (platform persistence 8).
   * Read by `main.ts` only (and `platform/worker/`, P 12.2 rule 3); a module never branches on it.
   */
  readonly appRole: AppRole;
  /** The photo worker's limits (photo studio phase 1b); only the `photo-worker` role reads them. */
  readonly photoWorker: {
    readonly concurrency: number;
    readonly jobTimeoutMs: number;
  };
  /** The cutout engine of the photo worker (photo studio phase 2b). */
  readonly photoCutout: {
    readonly engine: 'none' | 'local-cpu';
    readonly modelPath: string | null;
    readonly modelSha256: string | null;
    readonly memoryNeedBytes: number;
    readonly timeoutMs: number;
    /** No cutout while more jobs than this wait in the Market's queue (phase 2c-1). */
    readonly maxQueue: number;
    /** No cutout while the 1-minute load per CPU is above this (phase 2c-1). */
    readonly maxLoadPerCpu: number;
  };
  readonly nodeEnv: 'development' | 'test' | 'production';
  /**
   * True when `NODE_ENV` was set in the environment, false when `nodeEnv` is the default. A
   * development-only stand-in (the local key wrapper) starts only on an explicit value, so a
   * deployment that forgets `NODE_ENV` fails closed (security review of slice 1c, M2).
   */
  readonly nodeEnvExplicit: boolean;
  readonly port: number;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  /** Markets this Region Stack serves (ADR-0003). Never empty, never defaulted. */
  readonly hostedMarkets: readonly MarketId[];
  /** Serve Swagger UI at /docs. Off unless explicitly enabled (fails closed). */
  readonly apiDocsEnabled: boolean;
  /** A reviewer may download a submitted certificate file. Off until the PDF scan hardening lands. */
  readonly certificationReviewerDocumentsEnabled: boolean;
  /** `AI_KILL_SWITCH` (ADR-0026 decision 8): true forces every AI capability off. */
  readonly aiKillSwitch: boolean;
  /** `STOREFRONT_INDEXING` and `STOREFRONT_SAMPLE_DATA`: what bounds the SEO indexing switch. */
  readonly storefrontIndexing: {
    readonly ceiling: 'on' | 'off';
    readonly sampleData: boolean;
  };
  /**
   * `CATALOG_SEED_JOBS_OFF`: the catalog seed jobs the worker does not start (development and
   * test only; empty in production). Names from {@link SWITCHABLE_SEED_JOBS}.
   */
  readonly seedJobsOff: readonly string[];
  /**
   * `SELLER_DRAFTING_BEFORE_APPROVAL` (ADR-0071 decision 2): false only when it is `off`, which
   * closes drafting for waiting sellers on this stack. Else the Market's purge decides.
   */
  readonly sellerDraftingBeforeApproval: boolean;
  /**
   * `FAKE_TEST_FLEET_WEBHOOK_SECRET`: the signing secret of the test fleet's status webhook, for
   * end-to-end tests (development and test only; null in production and when unset). A secret:
   * read by shipping's webhook signature alone.
   */
  readonly fakeTestFleetWebhookSecret: string | null;
  /** Directories holding `<CODE>.json` Market configuration (ADR-0003 decision 5). */
  readonly marketConfigDirs: readonly string[];
  /** Directories holding `<MARKET>.json` ServiceArea postcode sets (ADR-0005 decision 7). */
  readonly serviceAreaConfigDirs: readonly string[];
  /**
   * Directories holding the area outlines, `<MARKET>.json` (optional per Market; built by
   * scripts/service-areas/build-boundaries.mjs). `SERVICE_AREA_BOUNDARY_DIR`, default
   * `config/service-area-boundaries`.
   */
  readonly serviceAreaBoundaryDirs: readonly string[];
  /**
   * Directories holding each Market's bundled postal-area file,
   * `<MARKET>/postal-areas.geojson` (ADR-0060 decision 6), from which an area's outline is built
   * when an admin saves it. `POSTAL_AREA_DIR`, default `config/postal-areas`.
   */
  readonly postalAreaDirs: readonly string[];
  /**
   * Where the light map index of a Market is, read once when its seller map is first asked for
   * (ADR-0074 decision 4). `MARKET_MAP_DIR`, default `config/market-map`.
   */
  readonly marketMapDirs: readonly string[];
  /**
   * Directories holding translation catalogues, `<locale>/<module>.json` (INTL-11; identity
   * design 9). `LOCALE_CONFIG_DIR`, default `config/locales`.
   */
  readonly localeConfigDirs: readonly string[];
  /**
   * `STACK_SECRET` (ADR-0084): the root of the secrets every module derives for its counters, lookup
   * indexes and links. Required in production. A secret: read it only through `deployedStackSecret`.
   */
  readonly stackSecret: string | null;
  /** PostgreSQL connection URL. Contains credentials: never log it. */
  readonly databaseUrl: string;
  /**
   * The most pooled connections this process opens (platform persistence design 3.1 row 8).
   * `DATABASE_POOL_MAX`, 1 to 100, default 10.
   */
  readonly databasePoolMax: number;
  /**
   * Where the high-traffic per-origin rate-limit classes are counted (ADR-0054): `redis` with its
   * connection, or `postgres` (every class in PostgreSQL, as before ADR-0054). Holds the Redis
   * password: never log it.
   */
  readonly rateLimitStore: RateLimitStoreConfig;
  /**
   * The local mail catcher's base URL (`MAIL_CATCHER_URL`), or null: then every mail send
   * fails and its delivery is retried and dead-lettered (identity design 9). Set, it is refused
   * unless `NODE_ENV` is explicitly `development` or `test` (`platform/mail/`).
   */
  readonly mailCatcherUrl: string | null;
  /**
   * What this server knows of Amazon SES, or null: then no mail is sent through it, whatever the panel
   * holds. Holds the keys of the marks of blocked addresses: never log this object whole.
   */
  readonly mailSes: MailSesConfig | null;
  /**
   * The chosen object store backend (`OBJECT_STORE_DRIVER`), or null: then storing a file fails
   * with "unavailable". The `s3` variant holds a secret when keys are set: never log this object
   * whole; read by `platform/storage/` alone.
   */
  readonly objectStore: ObjectStoreConfig | null;
  /** The audit log's copy outside the server; null: not set up, anchors are log lines. */
  readonly auditAnchor: AuditAnchorConfig | null;
  /** Without that copy: whether the operator log may go to standard error. Else the commands refuse. */
  readonly operatorLogToStderr: boolean;
  /**
   * The regional wrapping key of subject keys (`SUBJECT_KEY_WRAPPER`, default `local`), read by
   * `platform/subject-keys/` alone.
   */
  readonly keyWrapper: KeyWrapperConfig;
  /**
   * The wrapping key of the keys saved in Settings > Connections (`CONNECTION_KEY_WRAPPER`, default
   * `none`), read by `platform/connections/` alone.
   */
  readonly connectionKeyWrapper: ConnectionKeyWrapperConfig;
  /**
   * The ClamAV daemon (`CLAMD_HOST`, `CLAMD_PORT`, `CLAMD_TIMEOUT_MS`), or null: then no scan runs.
   * Required when `certificationReviewerDocumentsEnabled` is true (checked at start-up).
   */
  readonly malwareScanner: {
    readonly host: string;
    readonly port: number;
    readonly timeoutMs: number;
  } | null;
  /** Whether this server takes real money (`STRIPE_MODE=live`, ADR-0086); every key is of that mode. */
  readonly stripeLiveMode: boolean;
  /**
   * The Stripe secret key (`STRIPE_SECRET_KEY`), or null: then ordering cannot
   * start a card payment and a checkout answers "payment unavailable". Holds a secret: never log
   * this object whole; read by ordering's Stripe adapter alone.
   */
  readonly stripeSecretKey: string | null;
  /** The platform's own Stripe account (`STRIPE_ACCOUNT_ID`), or null; compared with a saved key's. */
  readonly stripeAccountId: string | null;
  /** The browser's half of the Stripe key, or null: then only the storefront knows it. */
  readonly stripePublishableKey: string | null;
  /**
   * The card-only payment method configuration of the card payment
   * (`STRIPE_PAYMENT_METHOD_CONFIGURATION`), or null: then ordering starts no card payment.
   */
  readonly stripePaymentMethodConfiguration: string | null;
  /**
   * The Stripe webhook signing secret of each hosted Market (`STRIPE_WEBHOOK_SECRET`); a Market
   * without one refuses every event with 503 and Stripe retries it later. Holds secrets: read
   * by payments' signature check alone.
   */
  readonly stripeWebhookSecrets: Readonly<Record<string, string>>;
  /** The same for the Connect endpoint (`STRIPE_CONNECT_WEBHOOK_SECRET`): connected-account events. */
  readonly stripeConnectWebhookSecrets: Readonly<Record<string, string>>;
  /**
   * `SECURITY_ON_CALL_FILE`: the path of the SOC on-call roster (people's addresses and phone
   * numbers, so never in the repository), or null: alerts are still opened and shown, and every
   * delivery is recorded as not configured. Read by the security module alone.
   */
  readonly securityOnCallFile: string | null;
  /** `PROMOTIONS_CODE_PEPPER` (a secret, never logged), or null when unset: single-use codes are then off. */
  readonly promotionsCodePepper: string | null;
  /**
   * `ASSISTANT_PREVIEW_TOKEN_KEY` (a secret, never logged), or null when unset: the assistant's
   * internal preview is then off. Read by the assistant's preview token adapter alone.
   */
  readonly assistantPreviewTokenKey: string | null;
  /**
   * The keys of the hash of a connected account's default external account id, by version
   * (`PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K<n>`), and the version new values use (the setting
   * `..._CURRENT_VERSION`, else the highest version set), or null when no key is set. Holds
   * secrets: never log this object whole; read by payments' keyring alone.
   */
  readonly externalAccountHmac: Readonly<{
    keys: Readonly<Record<number, string>>;
    currentVersion: number | null;
  }>;
  /**
   * The agents key ring (`AGENTS_HMAC_KEY_K<n>`, `AGENTS_HMAC_CURRENT_VERSION`, else the highest
   * version set; null when no key is set): the HMACs of join codes and emails. Holds secrets:
   * never log this object whole; read by the agents module's secrets adapter alone.
   */
  readonly agentsHmac: Readonly<{
    keys: Readonly<Record<number, string>>;
    currentVersion: number | null;
  }>;
  /**
   * The keys of the one-way marks of erased customers' addresses
   * (`IDENTITY_EMAIL_MARK_HMAC_KEY_K<n>`; null version when none is set). Holds secrets: never log
   * this object whole; read by identity's mark keys alone.
   */
  readonly emailMarkHmac: Readonly<{
    keys: Readonly<Record<number, string>>;
    currentVersion: number | null;
  }>;
  /**
   * Who may prove a client address, and with which keys (ADR-0037 decisions 4 and 5): from
   * `TRUSTED_BFF_CIDRS` and `CLIENT_ADDRESS_KEYS`. `null` when both are empty: the address is the
   * socket's. Holds secrets, which print as a marker only; read by `configureApp` alone.
   */
  readonly clientAddressTrust: ClientAddressTrust | null;
  /** The deployment's own proxy (ADR-0082), from `EDGE_CIDRS` and its header; `null` without one. */
  readonly edgeProxy: EdgeProxy | null;
  /**
   * The buyer assistant's model configuration per Market (ADR-0019 R7), read by `platform/ai`
   * only. Holds secrets: never log this object whole; the settings report only set or not.
   */
  readonly assistantModels: AssistantModelConfig;
  /**
   * The Google OAuth client for social sign-in (`GOOGLE_SIGN_IN_CLIENT_ID`, `_SECRET`), or null:
   * then Google sign-in is off. Holds a secret: read by identity's sign-in providers alone.
   */
  readonly googleSignIn: Readonly<{ clientId: string; clientSecret: string }> | null;
  /**
   * The Facebook app for social sign-in (`FACEBOOK_SIGN_IN_APP_ID`, `_SECRET`), or null: then
   * Facebook sign-in is off. Holds a secret: read by identity's sign-in providers alone.
   */
  readonly facebookSignIn: Readonly<{ clientId: string; clientSecret: string }> | null;
  /**
   * The VAPID key pair and contact of Web Push (`WEB_PUSH_VAPID_*`), or null: then phone
   * notifications are off. Holds a secret: never log this object; read by notifications' push
   * transport alone.
   */
  readonly webPush: Readonly<{ publicKey: string; privateKey: string; subject: string }> | null;
  /**
   * The User-Agent sent to the open product database by the barcode lookup
   * (`FOOD_BARCODE_USER_AGENT`), or null: then the lookup is not configured and stays off.
   */
  readonly foodBarcodeUserAgent: string | null;
  /**
   * The Mondapac Drive merchant API key and webhook secret of each hosted Market
   * (`MONDAPAC_DRIVE_API_KEY`, `MONDAPAC_DRIVE_WEBHOOK_SECRET`). Holds secrets: read by shipping's
   * carrier adapter and webhook signature check alone.
   */
  readonly mondapacDrive: Readonly<{
    apiKeys: Readonly<Record<string, string>>;
    webhookSecrets: Readonly<Record<string, string>>;
  }>;
  /**
   * The Uber Direct credentials of each hosted Market (`UBER_DIRECT_CUSTOMER_ID`,
   * `UBER_DIRECT_CLIENT_ID`, `UBER_DIRECT_CLIENT_SECRET`). Holds secrets: read by shipping's Uber
   * Direct adapter alone.
   */
  readonly uberDirect: Readonly<{
    customerIds: Readonly<Record<string, string>>;
    clientIds: Readonly<Record<string, string>>;
    clientSecrets: Readonly<Record<string, string>>;
    /** The signing secret of the status webhook (`UBER_DIRECT_WEBHOOK_SECRET`). */
    webhookSecrets: Readonly<Record<string, string>>;
  }>;
  /**
   * The Zoom2u API key of each hosted Market (`ZOOM2U_API_KEY`). Holds secrets: read by
   * shipping's Zoom2u adapter alone.
   */
  readonly zoom2u: Readonly<{
    apiKeys: Readonly<Record<string, string>>;
  }>;
  /**
   * The ABN Lookup access key of each hosted Market (`ABR_LOOKUP_GUID`). Holds secrets: read by
   * the `abr` register adapter of sellers alone.
   */
  readonly abrLookup: Readonly<{
    accessKeys: Readonly<Record<string, string>>;
  }>;
  /** The server's own Mapbox token of the address search, or null. A secret: read by its connection alone. */
  readonly mapboxSearchToken: string | null;
  /**
   * The DoorDash Drive credentials of each hosted Market (`DOORDASH_DEVELOPER_ID`,
   * `DOORDASH_KEY_ID`, `DOORDASH_SIGNING_SECRET`). Holds secrets: read by shipping's DoorDash
   * Drive adapter alone.
   */
  readonly doordashDrive: Readonly<{
    developerIds: Readonly<Record<string, string>>;
    keyIds: Readonly<Record<string, string>>;
    signingSecrets: Readonly<Record<string, string>>;
  }>;
  /**
   * The Australia Post credentials of each hosted Market (`AUSPOST_API_KEY`,
   * `AUSPOST_API_PASSWORD`, `AUSPOST_ACCOUNT_NUMBER`). Holds secrets: read by shipping's
   * Australia Post adapter alone.
   */
  readonly auspost: Readonly<{
    apiKeys: Readonly<Record<string, string>>;
    apiPasswords: Readonly<Record<string, string>>;
    accountNumbers: Readonly<Record<string, string>>;
  }>;
}

/**
 * The external-account hash keys as `{version: key}` and the current version: the one named, else
 * the highest set. A named current version without a key is refused at boot, and so are two
 * versions with the same key (a rotation that changed nothing would hide a bank change).
 */
function parseExternalAccountHmac(env: {
  readonly PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K1?: string | undefined;
  readonly PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K2?: string | undefined;
  readonly PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K3?: string | undefined;
  readonly PAYMENTS_EXTERNAL_ACCOUNT_HMAC_CURRENT_VERSION?: number | undefined;
}): {
  readonly value: { keys: Record<number, string>; currentVersion: number | null };
  readonly issues: string[];
} {
  const issues: string[] = [];
  const keys: Record<number, string> = {};
  const given: readonly [number, string | undefined][] = [
    [1, env.PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K1],
    [2, env.PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K2],
    [3, env.PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K3],
  ];
  for (const [version, key] of given) {
    if (key === undefined) continue;
    if (Object.values(keys).includes(key)) {
      issues.push(
        `PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K${version}: must differ from the key of another version`,
      );
    }
    keys[version] = key;
  }
  const set = Object.keys(keys).map(Number);
  const named = env.PAYMENTS_EXTERNAL_ACCOUNT_HMAC_CURRENT_VERSION;
  if (named !== undefined && keys[named] === undefined) {
    issues.push(
      `PAYMENTS_EXTERNAL_ACCOUNT_HMAC_CURRENT_VERSION: no key is set for version ${named}`,
    );
  }
  const currentVersion = named ?? (set.length === 0 ? null : Math.max(...set));
  return { value: { keys, currentVersion }, issues };
}

/**
 * The key ring `<name>_KEY_K<n>` as `{version: key}` and the current version, by the rules of
 * {@link parseExternalAccountHmac}: a named current version without a key, or two versions with
 * the same key, are refused at boot.
 */
function parseKeyRing(
  name: string,
  given: readonly [number, string | undefined][],
  named: number | undefined,
): {
  readonly value: { keys: Record<number, string>; currentVersion: number | null };
  readonly issues: string[];
} {
  const issues: string[] = [];
  const keys: Record<number, string> = {};
  for (const [version, key] of given) {
    if (key === undefined) continue;
    if (Object.values(keys).includes(key)) {
      issues.push(`${name}_KEY_K${version}: must differ from the key of another version`);
    }
    keys[version] = key;
  }
  const set = Object.keys(keys).map(Number);
  if (named !== undefined && keys[named] === undefined) {
    issues.push(`${name}_CURRENT_VERSION: no key is set for version ${named}`);
  }
  const currentVersion = named ?? (set.length === 0 ? null : Math.max(...set));
  return { value: { keys, currentVersion }, issues };
}

/** The server's own part of sending through Amazon SES; the access key is a connection (ADR-0080). */
export interface MailSesConfig {
  readonly region: string;
  /** The AWS account the topic belongs to: the only one whose key and events are accepted. */
  readonly accountId: string;
  readonly eventsTopicArn: string;
  readonly configurationSet: string;
  readonly blockKeys: Readonly<{
    keys: Readonly<Record<number, string>>;
    currentVersion: number;
  }>;
}

function mailSesSettings(
  topicArn: string | undefined,
  configurationSet: string | undefined,
  ring: { readonly keys: Record<number, string>; readonly currentVersion: number | null },
): { readonly config: MailSesConfig | null; readonly issues: string[] } {
  const { keys, currentVersion } = ring;
  if (topicArn === undefined && configurationSet === undefined && currentVersion === null) {
    return { config: null, issues: [] };
  }
  const [, region, accountId] = SES_TOPIC_ARN.exec(topicArn ?? '') ?? [];
  if (
    topicArn === undefined ||
    region === undefined ||
    accountId === undefined ||
    configurationSet === undefined ||
    currentVersion === null
  ) {
    return {
      config: null,
      issues: [
        'MAIL_SES_EVENTS_TOPIC_ARN, MAIL_SES_CONFIGURATION_SET, MAIL_BLOCK_HMAC_KEY_K1: set all of them or none',
      ],
    };
  }
  return {
    config: {
      ...{ region, accountId, eventsTopicArn: topicArn, configurationSet },
      blockKeys: { keys, currentVersion },
    },
    issues: [],
  };
}

export type ObjectStoreConfig =
  | { readonly driver: 'disk'; readonly dir: string }
  | {
      readonly driver: 's3';
      readonly bucket: string;
      readonly region: string;
      readonly credentials: {
        readonly accessKeyId: string;
        readonly secretAccessKey: string;
      } | null;
    };

/** The regional wrapping key of subject keys (`SUBJECT_KEY_WRAPPER`). Holds no secret. */
export type KeyWrapperConfig =
  | { readonly driver: 'local' }
  | { readonly driver: 'kms'; readonly keyArn: string; readonly region: string };

/** The wrapping key of saved connections (`CONNECTION_KEY_WRAPPER`, ADR-0080). Holds no secret. */
export type ConnectionKeyWrapperConfig =
  | { readonly driver: 'none' }
  | { readonly driver: 'file'; readonly path: string }
  | { readonly driver: 'kms'; readonly keyArn: string; readonly region: string };

/**
 * Variables that would make the KMS client use another identity than the instance role, or send
 * data keys to another endpoint (security review of PR 2011, S2). Refused with `kms`.
 */
const KMS_REFUSED_AWS_VARIABLES = [
  'AWS_ENDPOINT_URL',
  'AWS_ENDPOINT_URL_KMS',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_PROFILE',
  'AWS_WEB_IDENTITY_TOKEN_FILE',
] as const;

function keyWrapperSettings(
  data: {
    SUBJECT_KEY_WRAPPER: 'local' | 'kms';
    SUBJECT_KEY_KMS_KEY_ARN?: string | undefined;
  },
  env: Record<string, string | undefined>,
): { config: KeyWrapperConfig; issues: string[] } {
  const arn = data.SUBJECT_KEY_KMS_KEY_ARN;
  if (data.SUBJECT_KEY_WRAPPER === 'local') {
    return {
      config: { driver: 'local' },
      issues:
        arn === undefined
          ? []
          : ['SUBJECT_KEY_KMS_KEY_ARN: only valid when SUBJECT_KEY_WRAPPER is kms'],
    };
  }
  if (arn === undefined) {
    return {
      config: { driver: 'local' },
      issues: ['SUBJECT_KEY_KMS_KEY_ARN: required when SUBJECT_KEY_WRAPPER is kms'],
    };
  }
  const refused = KMS_REFUSED_AWS_VARIABLES.filter((name) => env[name] !== undefined);
  if (refused.length > 0) {
    return {
      config: { driver: 'local' },
      issues: refused.map(
        (name) =>
          `${name}: must be unset when SUBJECT_KEY_WRAPPER is kms (the key service uses the instance role and the regional AWS endpoint only)`,
      ),
    };
  }
  // The ARN's fourth field is the key's region; the client is pinned to it.
  return { config: { driver: 'kms', keyArn: arn, region: arn.split(':')[3] ?? '' }, issues: [] };
}

function connectionKeyWrapperSettings(
  data: {
    CONNECTION_KEY_WRAPPER: 'none' | 'file' | 'kms';
    CONNECTION_KEY_FILE?: string | undefined;
    CONNECTION_KEY_KMS_KEY_ARN?: string | undefined;
    SUBJECT_KEY_KMS_KEY_ARN?: string | undefined;
  },
  env: Record<string, string | undefined>,
): { config: ConnectionKeyWrapperConfig; issues: string[] } {
  const driver = data.CONNECTION_KEY_WRAPPER;
  const file = data.CONNECTION_KEY_FILE;
  const arn = data.CONNECTION_KEY_KMS_KEY_ARN;
  const issues: string[] = [];
  if (driver !== 'file' && file !== undefined) {
    issues.push('CONNECTION_KEY_FILE: only valid when CONNECTION_KEY_WRAPPER is file');
  }
  if (driver !== 'kms' && arn !== undefined) {
    issues.push('CONNECTION_KEY_KMS_KEY_ARN: only valid when CONNECTION_KEY_WRAPPER is kms');
  }
  if (driver === 'file') {
    if (file !== undefined) return { config: { driver, path: path.resolve(file) }, issues };
    issues.push('CONNECTION_KEY_FILE: required when CONNECTION_KEY_WRAPPER is file');
  }
  if (driver === 'kms') {
    if (arn === undefined) {
      issues.push('CONNECTION_KEY_KMS_KEY_ARN: required when CONNECTION_KEY_WRAPPER is kms');
    } else if (arn === data.SUBJECT_KEY_KMS_KEY_ARN) {
      // One key for both would let a role that may open one kind open the other.
      issues.push('CONNECTION_KEY_KMS_KEY_ARN: must differ from SUBJECT_KEY_KMS_KEY_ARN');
    }
    for (const name of KMS_REFUSED_AWS_VARIABLES) {
      if (env[name] !== undefined) {
        issues.push(
          `${name}: must be unset when CONNECTION_KEY_WRAPPER is kms (the key service uses the instance role and the regional AWS endpoint only)`,
        );
      }
    }
    if (arn !== undefined && issues.length === 0) {
      return { config: { driver, keyArn: arn, region: arn.split(':')[3] ?? '' }, issues };
    }
  }
  return { config: { driver: 'none' }, issues };
}

/** The object store settings; an incomplete set is refused at start-up. Issues hold no secret. */
/** The Redis connection of the rate-limit counters (ADR-0054). The password is a secret. */
export interface RateLimitRedisConnection {
  readonly host: string;
  readonly port: number;
  readonly db: number;
  /** rediss://: TLS with the certificate and host name checked (never switched off). */
  readonly tls: boolean;
  readonly username: string | null;
  readonly password: string | null;
}

export type RateLimitStoreConfig =
  | { readonly store: 'postgres' }
  | { readonly store: 'redis'; readonly redis: RateLimitRedisConnection };

/**
 * The Web Push settings: all three values or none, and the public key must be the private key's
 * own (a mixed-up pair would only show as every push service refusing). No value is ever echoed.
 */
function webPushOf(data: {
  readonly WEB_PUSH_VAPID_PUBLIC_KEY?: string | undefined;
  readonly WEB_PUSH_VAPID_PRIVATE_KEY?: string | undefined;
  readonly WEB_PUSH_VAPID_SUBJECT?: string | undefined;
}): { readonly config: AppConfig['webPush']; readonly issues: readonly string[] } {
  const publicKey = data.WEB_PUSH_VAPID_PUBLIC_KEY;
  const privateKey = data.WEB_PUSH_VAPID_PRIVATE_KEY;
  const subject = data.WEB_PUSH_VAPID_SUBJECT;
  if (publicKey === undefined && privateKey === undefined && subject === undefined) {
    return { config: null, issues: [] };
  }
  if (publicKey === undefined || privateKey === undefined || subject === undefined) {
    return {
      config: null,
      issues: [
        'WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY and WEB_PUSH_VAPID_SUBJECT: set all three or none',
      ],
    };
  }
  let own: string | null = null;
  try {
    const curve = createECDH('prime256v1');
    curve.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    own = curve.getPublicKey().toString('base64url');
  } catch {
    // Not a private key of the curve: reported below, without the value.
  }
  if (own !== publicKey) {
    return {
      config: null,
      issues: ['WEB_PUSH_VAPID_PUBLIC_KEY: is not the public key of WEB_PUSH_VAPID_PRIVATE_KEY'],
    };
  }
  return { config: Object.freeze({ publicKey, privateKey, subject }), issues: [] };
}

/**
 * `REDIS_URL`, `REDIS_USERNAME`, `REDIS_PASSWORD` and `RATE_LIMIT_STORE` checked (ADR-0054,
 * Hassan and Kazem on the design): in production the URL is required unless the rollback switch
 * says `postgres`, it must be rediss://, and the ACL user and its password are required. No
 * value is ever echoed.
 */
function rateLimitStoreSettings(data: {
  readonly REDIS_URL?: string | undefined;
  readonly REDIS_USERNAME?: string | undefined;
  readonly REDIS_PASSWORD?: string | undefined;
  readonly RATE_LIMIT_STORE?: 'redis' | 'postgres' | undefined;
  readonly NODE_ENV: 'development' | 'test' | 'production';
}): { readonly config: RateLimitStoreConfig; readonly issues: readonly string[] } {
  // An unset NODE_ENV is development here: the rate-limit secret's stand-in already refuses to
  // start without an explicit development or test value (origin-keys.ts).
  const local = data.NODE_ENV !== 'production';
  const issues: string[] = [];
  if (data.REDIS_USERNAME !== undefined && data.REDIS_PASSWORD === undefined) {
    issues.push('REDIS_USERNAME: set REDIS_PASSWORD with it');
  }
  const store = data.RATE_LIMIT_STORE ?? (data.REDIS_URL === undefined ? null : 'redis');
  if (store === 'postgres') return { config: { store: 'postgres' }, issues };
  if (data.REDIS_URL === undefined) {
    if (store === 'redis') {
      issues.push('REDIS_URL: required when RATE_LIMIT_STORE is redis');
    } else if (!local) {
      issues.push(
        'REDIS_URL: required when NODE_ENV is production (or RATE_LIMIT_STORE=postgres, the rollback switch)',
      );
    }
    return { config: { store: 'postgres' }, issues };
  }
  const url = new URL(data.REDIS_URL);
  const tls = url.protocol === 'rediss:';
  if (!tls && !local) {
    issues.push('REDIS_URL: must be rediss:// (TLS) when NODE_ENV is production');
  }
  if (!local && (data.REDIS_USERNAME === undefined || data.REDIS_PASSWORD === undefined)) {
    issues.push(
      'REDIS_USERNAME and REDIS_PASSWORD: required when NODE_ENV is production (the rate-limit ACL user)',
    );
  }
  const port = url.port === '' ? 6379 : Number(url.port);
  if (port < 1 || port > 65535) issues.push('REDIS_URL: the port must be 1 to 65535');
  const db = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;
  if (db > 15) issues.push('REDIS_URL: the database number must be 0 to 15');
  return {
    config: {
      store: 'redis',
      redis: Object.freeze({
        host: url.hostname,
        port,
        db,
        tls,
        username: data.REDIS_USERNAME ?? null,
        password: data.REDIS_PASSWORD ?? null,
      }),
    },
    issues,
  };
}

function objectStoreSettings(data: {
  OBJECT_STORE_DRIVER?: 'disk' | 's3' | undefined;
  OBJECT_STORE_DIR?: string | undefined;
  OBJECT_STORE_S3_BUCKET?: string | undefined;
  OBJECT_STORE_S3_REGION?: string | undefined;
  OBJECT_STORE_S3_ACCESS_KEY_ID?: string | undefined;
  OBJECT_STORE_S3_SECRET_ACCESS_KEY?: string | undefined;
}): { config: ObjectStoreConfig | null; issues: string[] } {
  const driver = data.OBJECT_STORE_DRIVER ?? (data.OBJECT_STORE_DIR === undefined ? null : 'disk');
  const s3Names = [
    'OBJECT_STORE_S3_BUCKET',
    'OBJECT_STORE_S3_REGION',
    'OBJECT_STORE_S3_ACCESS_KEY_ID',
    'OBJECT_STORE_S3_SECRET_ACCESS_KEY',
  ] as const;
  if (driver === null) return { config: null, issues: [] };
  if (driver === 'disk') {
    const stray = s3Names.filter((name) => data[name] !== undefined);
    const issues = [
      ...(data.OBJECT_STORE_DIR === undefined
        ? ['OBJECT_STORE_DIR: required when OBJECT_STORE_DRIVER is disk']
        : []),
      ...stray.map((name) => `${name}: only valid when OBJECT_STORE_DRIVER is s3`),
    ];
    return {
      config:
        issues.length === 0 && data.OBJECT_STORE_DIR !== undefined
          ? { driver: 'disk', dir: path.resolve(data.OBJECT_STORE_DIR) }
          : null,
      issues,
    };
  }
  const issues: string[] = [];
  if (data.OBJECT_STORE_S3_BUCKET === undefined) {
    issues.push('OBJECT_STORE_S3_BUCKET: required when OBJECT_STORE_DRIVER is s3');
  }
  if (data.OBJECT_STORE_S3_REGION === undefined) {
    issues.push('OBJECT_STORE_S3_REGION: required when OBJECT_STORE_DRIVER is s3');
  }
  const keyId = data.OBJECT_STORE_S3_ACCESS_KEY_ID;
  const secret = data.OBJECT_STORE_S3_SECRET_ACCESS_KEY;
  if ((keyId === undefined) !== (secret === undefined)) {
    issues.push(
      'OBJECT_STORE_S3_ACCESS_KEY_ID and OBJECT_STORE_S3_SECRET_ACCESS_KEY: set both or neither',
    );
  }
  if (
    issues.length > 0 ||
    data.OBJECT_STORE_S3_BUCKET === undefined ||
    data.OBJECT_STORE_S3_REGION === undefined
  ) {
    return { config: null, issues };
  }
  return {
    config: {
      driver: 's3',
      bucket: data.OBJECT_STORE_S3_BUCKET,
      region: data.OBJECT_STORE_S3_REGION,
      credentials:
        keyId !== undefined && secret !== undefined
          ? { accessKeyId: keyId, secretAccessKey: secret }
          : null,
    },
    issues,
  };
}

/** An access key of an AWS user. The secret is never printed. */
export interface AwsKeyPair {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

/** The bucket of the audit chain's anchors and its two users (platform-audit.md 8). */
export interface AuditAnchorConfig {
  readonly bucket: string;
  readonly region: string;
  /** May only put. */
  readonly write: AwsKeyPair;
  /** May only list and get versions. */
  readonly read: AwsKeyPair;
}

const AUDIT_ANCHOR_VARIABLES = [
  'AUDIT_ANCHOR_BUCKET',
  'AUDIT_ANCHOR_REGION',
  'AUDIT_ANCHOR_WRITE_ACCESS_KEY_ID',
  'AUDIT_ANCHOR_WRITE_SECRET_ACCESS_KEY',
  'AUDIT_ANCHOR_READ_ACCESS_KEY_ID',
  'AUDIT_ANCHOR_READ_SECRET_ACCESS_KEY',
] as const;

/** Would send the anchors, and the keys' signatures, to another server than Amazon S3. */
const ANCHOR_REFUSED_AWS_VARIABLES = ['AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3'] as const;

/**
 * The outside copy of the audit chain. Only the worker and the operator commands may hold its keys: an
 * API that somebody took over must not reach the evidence, so another role refuses to start with one.
 */
function auditAnchorSettings(
  data: { readonly APP_ROLE: AppRole; readonly OBJECT_STORE_S3_BUCKET?: string | undefined } & {
    readonly [K in (typeof AUDIT_ANCHOR_VARIABLES)[number]]?: string | undefined;
  },
  env: Record<string, string | undefined>,
): { config: AuditAnchorConfig | null; issues: string[] } {
  const given = AUDIT_ANCHOR_VARIABLES.filter((name) => data[name] !== undefined);
  if (given.length === 0) return { config: null, issues: [] };
  if (data.APP_ROLE !== 'worker' && data.APP_ROLE !== 'operator') {
    return {
      config: null,
      issues: given.map(
        (name) =>
          `${name}: only the worker and the operator commands may have it (APP_ROLE=worker, operator)`,
      ),
    };
  }
  const {
    AUDIT_ANCHOR_BUCKET: bucket,
    AUDIT_ANCHOR_REGION: region,
    AUDIT_ANCHOR_WRITE_ACCESS_KEY_ID: writeId,
    AUDIT_ANCHOR_WRITE_SECRET_ACCESS_KEY: writeSecret,
    AUDIT_ANCHOR_READ_ACCESS_KEY_ID: readId,
    AUDIT_ANCHOR_READ_SECRET_ACCESS_KEY: readSecret,
  } = data;
  if (
    bucket === undefined ||
    region === undefined ||
    writeId === undefined ||
    writeSecret === undefined ||
    readId === undefined ||
    readSecret === undefined
  ) {
    return {
      config: null,
      issues: AUDIT_ANCHOR_VARIABLES.filter((name) => data[name] === undefined).map(
        (name) => `${name}: required when another AUDIT_ANCHOR_ variable is set`,
      ),
    };
  }
  const issues = ANCHOR_REFUSED_AWS_VARIABLES.filter((name) => env[name] !== undefined).map(
    (name) =>
      `${name}: must be unset when the audit log has its outside copy (AUDIT_ANCHOR_BUCKET)`,
  );
  if (writeId === readId) {
    issues.push(
      'AUDIT_ANCHOR_READ_ACCESS_KEY_ID: must differ from AUDIT_ANCHOR_WRITE_ACCESS_KEY_ID (two users: one may only put, one may only read)',
    );
  }
  if (env.OPERATOR_LOG !== undefined) {
    issues.push(
      'OPERATOR_LOG: must be unset with AUDIT_ANCHOR_BUCKET, which holds the operator log',
    );
  }
  if (bucket === data.OBJECT_STORE_S3_BUCKET) {
    issues.push('AUDIT_ANCHOR_BUCKET: must differ from OBJECT_STORE_S3_BUCKET');
  }
  return {
    config:
      issues.length > 0
        ? null
        : {
            bucket,
            region,
            write: { accessKeyId: writeId, secretAccessKey: writeSecret },
            read: { accessKeyId: readId, secretAccessKey: readSecret },
          },
    issues,
  };
}

/** The log levels a worker may run at: every one that still writes info lines. */
const WORKER_LOG_LEVELS: ReadonlySet<string> = new Set(['info', 'debug', 'trace']);

export class InvalidConfigError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'InvalidConfigError';
  }
}

/**
 * What is wrong with the Stripe variables for the mode STRIPE_MODE names (ADR-0086): every key is of that
 * mode, and live mode needs a production server that says whose account its key must be of. No value
 * is echoed.
 */
function stripeModeIssues(
  env: {
    readonly NODE_ENV: string;
    readonly STRIPE_MODE: 'test' | 'live';
    readonly STRIPE_SECRET_KEY?: string | undefined;
    readonly STRIPE_ACCOUNT_ID?: string | undefined;
    readonly STRIPE_TEST_PUBLISHABLE_KEY?: string | undefined;
    readonly STRIPE_LIVE_PUBLISHABLE_KEY?: string | undefined;
    readonly HOSTED_MARKETS: readonly string[];
  },
  webhookSecrets: Readonly<Record<string, string>>,
): string[] {
  const issues: string[] = [];
  const live = env.STRIPE_MODE === 'live';
  if (env.STRIPE_SECRET_KEY !== undefined && isLiveStripeKey(env.STRIPE_SECRET_KEY) !== live) {
    issues.push(
      live
        ? 'STRIPE_SECRET_KEY: must be a live-mode key (sk_live_ or rk_live_) when STRIPE_MODE is live'
        : 'STRIPE_SECRET_KEY: must be a Stripe test-mode key (sk_test_ or rk_test_) unless STRIPE_MODE is live',
    );
  }
  if (!live) {
    if (env.STRIPE_LIVE_PUBLISHABLE_KEY !== undefined) {
      issues.push('STRIPE_LIVE_PUBLISHABLE_KEY: only with STRIPE_MODE=live');
    }
    return issues;
  }
  if (env.NODE_ENV !== 'production') {
    issues.push('STRIPE_MODE: live only when NODE_ENV is production');
  }
  if (env.STRIPE_ACCOUNT_ID === undefined) {
    issues.push('STRIPE_ACCOUNT_ID: required when STRIPE_MODE is live');
  }
  if (env.STRIPE_TEST_PUBLISHABLE_KEY !== undefined) {
    issues.push('STRIPE_TEST_PUBLISHABLE_KEY: must not be set when STRIPE_MODE is live');
  }
  // An order is confirmed by the payment event: without it a real card is held and the order waits.
  const unsigned = env.HOSTED_MARKETS.filter((market) => !Object.hasOwn(webhookSecrets, market));
  if (env.STRIPE_SECRET_KEY !== undefined && unsigned.length > 0) {
    issues.push(
      `STRIPE_WEBHOOK_SECRET: required for ${unsigned.join(', ')} when STRIPE_MODE is live`,
    );
  }
  return issues;
}

/**
 * `STRIPE_WEBHOOK_SECRET` (already pattern-checked) as one secret per hosted Market: a bare
 * secret serves every hosted Market; a list names each Market once, and only hosted ones. Issues
 * never contain a secret.
 */
export function parseStripeWebhookSecrets(
  value: string | undefined,
  hosted: readonly string[],
  variable = 'STRIPE_WEBHOOK_SECRET',
): { secrets: Readonly<Record<string, string>>; issues: string[] } {
  if (value === undefined) return { secrets: Object.freeze({}), issues: [] };
  if (value.startsWith('whsec_')) {
    return {
      secrets: Object.freeze(Object.fromEntries(hosted.map((m) => [m, value]))),
      issues: [],
    };
  }
  const secrets: Record<string, string> = {};
  const issues: string[] = [];
  for (const pair of value.split(',')) {
    const at = pair.indexOf('=');
    const market = pair.slice(0, at);
    if (market in secrets) issues.push(`${variable}: ${market} is named twice`);
    else if (!hosted.includes(market)) {
      issues.push(`${variable}: ${market} is not in HOSTED_MARKETS`);
    }
    secrets[market] = pair.slice(at + 1);
  }
  return { secrets: Object.freeze(secrets), issues };
}

/**
 * A `MARKET=value` list (already pattern-checked) as one value per Market: each Market at most
 * once and only hosted ones. Issues name the variable and the Market, never a value.
 */
export function parseMarketValues(
  value: string | undefined,
  hosted: readonly string[],
  variable: string,
): { values: Readonly<Record<string, string>>; issues: string[] } {
  if (value === undefined) return { values: Object.freeze({}), issues: [] };
  const values: Record<string, string> = {};
  const issues: string[] = [];
  for (const pair of value.split(',')) {
    const at = pair.indexOf('=');
    const market = pair.slice(0, at);
    if (market in values) issues.push(`${variable}: ${market} is named twice`);
    else if (!hosted.includes(market))
      issues.push(`${variable}: ${market} is not in HOSTED_MARKETS`);
    values[market] = pair.slice(at + 1);
  }
  return { values: Object.freeze(values), issues };
}

function assistantModelConfig(
  env: z.infer<typeof envSchema>,
  raw: Record<string, string | undefined>,
  nodeEnv: string | undefined,
): {
  config: AssistantModelConfig;
  issues: string[];
} {
  const hosted = env.HOSTED_MARKETS;
  const read = (variable: keyof z.infer<typeof envSchema>) =>
    parseMarketValues(env[variable] as string | undefined, hosted, variable);
  const keys = read('ASSISTANT_MODEL_API_KEY');
  const bedrockKeys = read('AI_BEDROCK_API_KEY');
  const inHouseKeys = read('AI_IN_HOUSE_API_KEY');
  const testRoutes = parseAiTestRoutes(env.AI_TEST_ROUTES, nodeEnv);
  return {
    config: Object.freeze({
      apiKeys: keys.values,
      bedrockApiKeys: bedrockKeys.values,
      inHouseApiKeys: inHouseKeys.values,
      removedVariables: Object.freeze(
        REMOVED_AI_VARIABLES.filter((variable) => (raw[variable] ?? '') !== ''),
      ),
      testRoutes: Object.freeze([...testRoutes.routes]),
    }),
    issues: [
      ...[keys, bedrockKeys, inHouseKeys].flatMap((read) => read.issues),
      ...testRoutes.issues,
    ],
  };
}

/**
 * Validates the process environment once at startup. The application refuses to start
 * on invalid configuration instead of failing later on first use.
 */
export function loadAppConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = envSchema.safeParse(env);
  const issues = parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`);
  // The application never receives the migration role's URL (docs/design/data/platform.md
  // 10.7): present at all, an empty value included, it refuses to start. The value is never
  // printed.
  if (MIGRATION_DATABASE_URL in env) {
    issues.push(
      `${MIGRATION_DATABASE_URL}: must not be set for the application; it is for ` +
        'pnpm db:*, pnpm test:db and pnpm verify only. The application reads the local .env ' +
        'itself and leaves this variable out, so start it without node --env-file and unset ' +
        'the variable in the shell (README, Operator commands)',
    );
  }
  for (const [variable, owner] of [
    [WORKER_DATABASE_URL, 'the worker'],
    [OPERATOR_DATABASE_URL, 'the operator command'],
  ] as const) {
    if (!(variable in env)) continue;
    issues.push(
      `${variable}: must not be set for the application; give ${owner} its own login ` +
        'as DATABASE_URL. Only the local .env holds this variable, and the application reads that ' +
        'file itself, so unset the variable in the shell',
    );
  }
  // The worker writes the audit chain's anchors as info lines (LogAnchorSink, PA 8): a level
  // above info would drop them silently, so the worker refuses one (Hassan, 6b review L1).
  if (
    parsed.success &&
    parsed.data.APP_ROLE === 'worker' &&
    !WORKER_LOG_LEVELS.has(parsed.data.LOG_LEVEL)
  ) {
    issues.push(
      'LOG_LEVEL: the worker logs at info, debug or trace (audit anchors are info lines)',
    );
  }
  if (
    parsed.success &&
    (parsed.data.GOOGLE_SIGN_IN_CLIENT_ID === undefined) !==
      (parsed.data.GOOGLE_SIGN_IN_CLIENT_SECRET === undefined)
  ) {
    issues.push('GOOGLE_SIGN_IN_CLIENT_ID and GOOGLE_SIGN_IN_CLIENT_SECRET: set both or neither');
  }
  if (
    parsed.success &&
    (parsed.data.FACEBOOK_SIGN_IN_APP_ID === undefined) !==
      (parsed.data.FACEBOOK_SIGN_IN_APP_SECRET === undefined)
  ) {
    issues.push('FACEBOOK_SIGN_IN_APP_ID and FACEBOOK_SIGN_IN_APP_SECRET: set both or neither');
  }
  const webPush = parsed.success ? webPushOf(parsed.data) : { config: null, issues: [] };
  issues.push(...webPush.issues);
  const clientAddress = parseClientAddressTrust(env.TRUSTED_BFF_CIDRS, env.CLIENT_ADDRESS_KEYS);
  issues.push(...clientAddress.issues);
  const edgeProxy = parseEdgeProxy(
    env.EDGE_CIDRS,
    env.EDGE_CLIENT_ADDRESS_HEADER,
    clientAddress.trust,
  );
  issues.push(...edgeProxy.issues);
  const webhookSecrets = parsed.success
    ? parseStripeWebhookSecrets(parsed.data.STRIPE_WEBHOOK_SECRET, parsed.data.HOSTED_MARKETS)
    : { secrets: {}, issues: [] };
  if (parsed.success) issues.push(...stripeModeIssues(parsed.data, webhookSecrets.secrets));
  issues.push(...webhookSecrets.issues);
  const connectSecrets = parsed.success
    ? parseStripeWebhookSecrets(
        parsed.data.STRIPE_CONNECT_WEBHOOK_SECRET,
        parsed.data.HOSTED_MARKETS,
        'STRIPE_CONNECT_WEBHOOK_SECRET',
      )
    : { secrets: {}, issues: [] };
  issues.push(...connectSecrets.issues);
  // The Connect endpoint is told from the platform endpoint by its secret: equal values would
  // make every Connect event look like a platform event.
  for (const [market, secret] of Object.entries(connectSecrets.secrets)) {
    if (webhookSecrets.secrets[market] === secret) {
      issues.push(
        `STRIPE_CONNECT_WEBHOOK_SECRET: ${market} must differ from STRIPE_WEBHOOK_SECRET`,
      );
    }
  }
  const externalAccountHmac = parsed.success
    ? parseExternalAccountHmac(parsed.data)
    : { value: { keys: {}, currentVersion: null }, issues: [] };
  issues.push(...externalAccountHmac.issues);
  const agentsHmac = parsed.success
    ? parseKeyRing(
        'AGENTS_HMAC',
        [
          [1, parsed.data.AGENTS_HMAC_KEY_K1],
          [2, parsed.data.AGENTS_HMAC_KEY_K2],
          [3, parsed.data.AGENTS_HMAC_KEY_K3],
        ],
        parsed.data.AGENTS_HMAC_CURRENT_VERSION,
      )
    : { value: { keys: {}, currentVersion: null }, issues: [] };
  issues.push(...agentsHmac.issues);
  const emailMarkHmac = parsed.success
    ? parseKeyRing(
        'IDENTITY_EMAIL_MARK_HMAC',
        [
          [1, parsed.data.IDENTITY_EMAIL_MARK_HMAC_KEY_K1],
          [2, parsed.data.IDENTITY_EMAIL_MARK_HMAC_KEY_K2],
          [3, parsed.data.IDENTITY_EMAIL_MARK_HMAC_KEY_K3],
        ],
        parsed.data.IDENTITY_EMAIL_MARK_HMAC_CURRENT_VERSION,
      )
    : { value: { keys: {}, currentVersion: null }, issues: [] };
  issues.push(...emailMarkHmac.issues);
  const mailBlockHmac = parsed.success
    ? parseKeyRing(
        'MAIL_BLOCK_HMAC',
        [
          [1, parsed.data.MAIL_BLOCK_HMAC_KEY_K1],
          [2, parsed.data.MAIL_BLOCK_HMAC_KEY_K2],
          [3, parsed.data.MAIL_BLOCK_HMAC_KEY_K3],
        ],
        parsed.data.MAIL_BLOCK_HMAC_CURRENT_VERSION,
      )
    : { value: { keys: {}, currentVersion: null }, issues: [] };
  issues.push(...mailBlockHmac.issues);
  const mailSes = parsed.success
    ? mailSesSettings(
        parsed.data.MAIL_SES_EVENTS_TOPIC_ARN,
        parsed.data.MAIL_SES_CONFIGURATION_SET,
        mailBlockHmac.value,
      )
    : { config: null, issues: [] };
  issues.push(...mailSes.issues);
  const driveKeys = parsed.success
    ? parseMarketValues(
        parsed.data.MONDAPAC_DRIVE_API_KEY,
        parsed.data.HOSTED_MARKETS,
        'MONDAPAC_DRIVE_API_KEY',
      )
    : { values: {}, issues: [] };
  issues.push(...driveKeys.issues);
  const driveSecrets = parsed.success
    ? parseMarketValues(
        parsed.data.MONDAPAC_DRIVE_WEBHOOK_SECRET,
        parsed.data.HOSTED_MARKETS,
        'MONDAPAC_DRIVE_WEBHOOK_SECRET',
      )
    : { values: {}, issues: [] };
  issues.push(...driveSecrets.issues);
  // The key goes out with every call; the secret proves Drive's webhooks. One leaked value must
  // not give both directions.
  for (const [market, secret] of Object.entries(driveSecrets.values)) {
    if (driveKeys.values[market] === secret) {
      issues.push(
        `MONDAPAC_DRIVE_WEBHOOK_SECRET: ${market} must differ from MONDAPAC_DRIVE_API_KEY`,
      );
    }
  }
  const uberValues = (
    variable: 'UBER_DIRECT_CUSTOMER_ID' | 'UBER_DIRECT_CLIENT_ID' | 'UBER_DIRECT_CLIENT_SECRET',
  ) =>
    parsed.success
      ? parseMarketValues(parsed.data[variable], parsed.data.HOSTED_MARKETS, variable)
      : { values: {}, issues: [] };
  const uberCustomers = uberValues('UBER_DIRECT_CUSTOMER_ID');
  const uberClients = uberValues('UBER_DIRECT_CLIENT_ID');
  const uberSecrets = uberValues('UBER_DIRECT_CLIENT_SECRET');
  const uberWebhook = parsed.success
    ? parseMarketValues(
        parsed.data.UBER_DIRECT_WEBHOOK_SECRET,
        parsed.data.HOSTED_MARKETS,
        'UBER_DIRECT_WEBHOOK_SECRET',
      )
    : { values: {}, issues: [] };
  issues.push(
    ...uberCustomers.issues,
    ...uberClients.issues,
    ...uberSecrets.issues,
    ...uberWebhook.issues,
  );
  // The others go out with calls to Uber; the webhook secret proves Uber's events.
  for (const [variable, values] of [
    ['UBER_DIRECT_CLIENT_SECRET', uberSecrets.values],
    ['UBER_DIRECT_CLIENT_ID', uberClients.values],
    ['UBER_DIRECT_CUSTOMER_ID', uberCustomers.values],
  ] as [string, Readonly<Record<string, string>>][]) {
    for (const [market, secret] of Object.entries(uberWebhook.values)) {
      if (values[market] === secret) {
        issues.push(`UBER_DIRECT_WEBHOOK_SECRET: ${market} must differ from ${variable}`);
      }
    }
  }
  const zoom2uKeys = parsed.success
    ? parseMarketValues(parsed.data.ZOOM2U_API_KEY, parsed.data.HOSTED_MARKETS, 'ZOOM2U_API_KEY')
    : { values: {}, issues: [] };
  issues.push(...zoom2uKeys.issues);
  const abrKeys = parsed.success
    ? parseMarketValues(parsed.data.ABR_LOOKUP_GUID, parsed.data.HOSTED_MARKETS, 'ABR_LOOKUP_GUID')
    : { values: {}, issues: [] };
  issues.push(...abrKeys.issues);
  const doordashValues = (
    variable: 'DOORDASH_DEVELOPER_ID' | 'DOORDASH_KEY_ID' | 'DOORDASH_SIGNING_SECRET',
  ) =>
    parsed.success
      ? parseMarketValues(parsed.data[variable], parsed.data.HOSTED_MARKETS, variable)
      : { values: {}, issues: [] };
  const doordashDevelopers = doordashValues('DOORDASH_DEVELOPER_ID');
  const doordashKeys = doordashValues('DOORDASH_KEY_ID');
  const doordashSecrets = doordashValues('DOORDASH_SIGNING_SECRET');
  issues.push(...doordashDevelopers.issues, ...doordashKeys.issues, ...doordashSecrets.issues);
  const auspostValues = (
    variable: 'AUSPOST_API_KEY' | 'AUSPOST_API_PASSWORD' | 'AUSPOST_ACCOUNT_NUMBER',
  ) =>
    parsed.success
      ? parseMarketValues(parsed.data[variable], parsed.data.HOSTED_MARKETS, variable)
      : { values: {}, issues: [] };
  const auspostKeys = auspostValues('AUSPOST_API_KEY');
  const auspostPasswords = auspostValues('AUSPOST_API_PASSWORD');
  const auspostAccounts = auspostValues('AUSPOST_ACCOUNT_NUMBER');
  issues.push(...auspostKeys.issues, ...auspostPasswords.issues, ...auspostAccounts.issues);
  const assistant = parsed.success
    ? assistantModelConfig(parsed.data, env, env.NODE_ENV)
    : { config: null, issues: [] };
  issues.push(...assistant.issues);
  const objectStore = parsed.success
    ? objectStoreSettings(parsed.data)
    : { config: null, issues: [] };
  issues.push(...objectStore.issues);
  const auditAnchor = parsed.success
    ? auditAnchorSettings(parsed.data, env)
    : { config: null, issues: [] };
  issues.push(...auditAnchor.issues);
  const keyWrapper = parsed.success
    ? keyWrapperSettings(parsed.data, env)
    : { config: { driver: 'local' } as const, issues: [] };
  issues.push(...keyWrapper.issues);
  const connectionKeyWrapper = parsed.success
    ? connectionKeyWrapperSettings(parsed.data, env)
    : { config: { driver: 'none' } as const, issues: [] };
  issues.push(...connectionKeyWrapper.issues);
  if (
    parsed.success &&
    parsed.data.CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED === 'true' &&
    parsed.data.CLAMD_HOST === undefined
  ) {
    issues.push(
      'CLAMD_HOST: required when CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED is true (reviewers may open certificate files only after they are scanned)',
    );
  }
  if (
    parsed.success &&
    parsed.data.NODE_ENV === 'production' &&
    parsed.data.CLAMD_HOST === undefined
  ) {
    issues.push(
      'CLAMD_HOST: required when NODE_ENV is production (every uploaded certificate file must be scanned, so none is ever stored unscanned)',
    );
  }
  if (
    parsed.success &&
    parsed.data.NODE_ENV === 'production' &&
    parsed.data.STACK_SECRET === undefined
  ) {
    issues.push(
      'STACK_SECRET: required when NODE_ENV is production (32 random bytes in hex, from openssl rand -hex 32)',
    );
  }
  if (parsed.success && parsed.data.NODE_ENV === 'production') {
    const { data } = parsed;
    issues.push(
      ...EXAMPLE_KEYED.filter((name) => data[name]?.startsWith('dev-only-') === true).map(
        (name) =>
          `${name}: a dev-only placeholder is refused when NODE_ENV is production (each environment has its own key)`,
      ),
    );
  }
  const rateLimitStore = parsed.success
    ? rateLimitStoreSettings(parsed.data)
    : { config: { store: 'postgres' } as const, issues: [] };
  issues.push(...rateLimitStore.issues);
  const seedJobsOff = parsed.success
    ? parseSeedJobsOff(parsed.data.CATALOG_SEED_JOBS_OFF, env.NODE_ENV)
    : { names: [], issues: [] };
  issues.push(...seedJobsOff.issues);
  if (
    parsed.success &&
    parsed.data.FAKE_TEST_FLEET_WEBHOOK_SECRET !== undefined &&
    env.NODE_ENV !== 'development' &&
    env.NODE_ENV !== 'test'
  ) {
    issues.push(
      'FAKE_TEST_FLEET_WEBHOOK_SECRET: refused unless NODE_ENV is explicitly development or test (production has no test fleet)',
    );
  }
  if (parsed.success && parsed.data.PHOTO_CUTOUT_ENGINE === 'local-cpu') {
    if (parsed.data.PHOTO_CUTOUT_MODEL_PATH === undefined) {
      issues.push('PHOTO_CUTOUT_MODEL_PATH: required with PHOTO_CUTOUT_ENGINE=local-cpu');
    }
    if (parsed.data.PHOTO_CUTOUT_MODEL_SHA256 === undefined) {
      issues.push(
        'PHOTO_CUTOUT_MODEL_SHA256: required with PHOTO_CUTOUT_ENGINE=local-cpu (the weights are pinned)',
      );
    }
    if (env.NODE_ENV === 'production' && !parsed.data.PHOTO_CUTOUT_ALLOW_IN_PRODUCTION) {
      issues.push(
        'PHOTO_CUTOUT_ENGINE=local-cpu: refused in production unless PHOTO_CUTOUT_ALLOW_IN_PRODUCTION=true (staging only until the owner decides; the model needs about 14 GB and is slow)',
      );
    }
  }
  if (!parsed.success || issues.length > 0 || assistant.config === null) {
    throw new InvalidConfigError(issues);
  }
  return Object.freeze({
    appRole: parsed.data.APP_ROLE,
    photoWorker: Object.freeze({
      concurrency: parsed.data.PHOTO_WORKER_CONCURRENCY,
      jobTimeoutMs: parsed.data.PHOTO_WORKER_JOB_TIMEOUT_MS,
    }),
    photoCutout: Object.freeze({
      engine: parsed.data.PHOTO_CUTOUT_ENGINE,
      modelPath: parsed.data.PHOTO_CUTOUT_MODEL_PATH ?? null,
      modelSha256: parsed.data.PHOTO_CUTOUT_MODEL_SHA256?.toLowerCase() ?? null,
      memoryNeedBytes: parsed.data.PHOTO_CUTOUT_MODEL_MEMORY_MB * 1024 * 1024,
      timeoutMs: parsed.data.PHOTO_CUTOUT_TIMEOUT_MS,
      maxQueue: parsed.data.PHOTO_CUTOUT_MAX_QUEUE,
      maxLoadPerCpu: parsed.data.PHOTO_CUTOUT_MAX_LOAD_PER_CPU,
    }),
    nodeEnv: parsed.data.NODE_ENV,
    nodeEnvExplicit: env.NODE_ENV !== undefined,
    port: parsed.data.PORT,
    logLevel: parsed.data.LOG_LEVEL,
    hostedMarkets: Object.freeze([...parsed.data.HOSTED_MARKETS]),
    apiDocsEnabled: parsed.data.API_DOCS_ENABLED === 'true',
    certificationReviewerDocumentsEnabled:
      parsed.data.CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED === 'true',
    aiKillSwitch: parsed.data.AI_KILL_SWITCH === 'true',
    storefrontIndexing: Object.freeze({
      ceiling: parsed.data.STOREFRONT_INDEXING,
      sampleData: parsed.data.STOREFRONT_SAMPLE_DATA === 'on',
    }),
    seedJobsOff: Object.freeze([...seedJobsOff.names]),
    sellerDraftingBeforeApproval: parsed.data.SELLER_DRAFTING_BEFORE_APPROVAL !== 'off',
    fakeTestFleetWebhookSecret: parsed.data.FAKE_TEST_FLEET_WEBHOOK_SECRET ?? null,
    marketConfigDirs: Object.freeze([path.resolve(parsed.data.MARKET_CONFIG_DIR)]),
    serviceAreaConfigDirs: Object.freeze([path.resolve(parsed.data.SERVICE_AREA_CONFIG_DIR)]),
    serviceAreaBoundaryDirs: Object.freeze([path.resolve(parsed.data.SERVICE_AREA_BOUNDARY_DIR)]),
    postalAreaDirs: Object.freeze([path.resolve(parsed.data.POSTAL_AREA_DIR)]),
    marketMapDirs: Object.freeze([path.resolve(parsed.data.MARKET_MAP_DIR)]),
    localeConfigDirs: Object.freeze([path.resolve(parsed.data.LOCALE_CONFIG_DIR)]),
    databaseUrl: parsed.data.DATABASE_URL,
    databasePoolMax: parsed.data.DATABASE_POOL_MAX,
    rateLimitStore: Object.freeze(rateLimitStore.config),
    mailCatcherUrl: parsed.data.MAIL_CATCHER_URL ?? null,
    mailSes: mailSes.config === null ? null : Object.freeze(mailSes.config),
    objectStore: objectStore.config,
    auditAnchor: auditAnchor.config,
    operatorLogToStderr:
      parsed.data.NODE_ENV !== 'production' || parsed.data.OPERATOR_LOG === 'stderr',
    keyWrapper: Object.freeze(keyWrapper.config),
    connectionKeyWrapper: Object.freeze(connectionKeyWrapper.config),
    malwareScanner:
      parsed.data.CLAMD_HOST === undefined
        ? null
        : {
            host: parsed.data.CLAMD_HOST,
            port: parsed.data.CLAMD_PORT,
            timeoutMs: parsed.data.CLAMD_TIMEOUT_MS,
          },
    stripeLiveMode: parsed.data.STRIPE_MODE === 'live',
    stripeSecretKey: parsed.data.STRIPE_SECRET_KEY ?? null,
    stripeAccountId: parsed.data.STRIPE_ACCOUNT_ID ?? null,
    stripePublishableKey:
      parsed.data.STRIPE_LIVE_PUBLISHABLE_KEY ?? parsed.data.STRIPE_TEST_PUBLISHABLE_KEY ?? null,
    stripePaymentMethodConfiguration: parsed.data.STRIPE_PAYMENT_METHOD_CONFIGURATION ?? null,
    stripeWebhookSecrets: webhookSecrets.secrets,
    stripeConnectWebhookSecrets: connectSecrets.secrets,
    externalAccountHmac: externalAccountHmac.value,
    agentsHmac: agentsHmac.value,
    emailMarkHmac: emailMarkHmac.value,
    stackSecret: parsed.data.STACK_SECRET ?? null,
    promotionsCodePepper: parsed.data.PROMOTIONS_CODE_PEPPER ?? null,
    assistantPreviewTokenKey: parsed.data.ASSISTANT_PREVIEW_TOKEN_KEY ?? null,
    securityOnCallFile: parsed.data.SECURITY_ON_CALL_FILE ?? null,
    clientAddressTrust: clientAddress.trust,
    edgeProxy: edgeProxy.edge,
    assistantModels: assistant.config,
    googleSignIn:
      parsed.data.GOOGLE_SIGN_IN_CLIENT_ID === undefined ||
      parsed.data.GOOGLE_SIGN_IN_CLIENT_SECRET === undefined
        ? null
        : Object.freeze({
            clientId: parsed.data.GOOGLE_SIGN_IN_CLIENT_ID,
            clientSecret: parsed.data.GOOGLE_SIGN_IN_CLIENT_SECRET,
          }),
    facebookSignIn:
      parsed.data.FACEBOOK_SIGN_IN_APP_ID === undefined ||
      parsed.data.FACEBOOK_SIGN_IN_APP_SECRET === undefined
        ? null
        : Object.freeze({
            clientId: parsed.data.FACEBOOK_SIGN_IN_APP_ID,
            clientSecret: parsed.data.FACEBOOK_SIGN_IN_APP_SECRET,
          }),
    webPush: webPush.config,
    foodBarcodeUserAgent: parsed.data.FOOD_BARCODE_USER_AGENT ?? null,
    mondapacDrive: Object.freeze({
      apiKeys: driveKeys.values,
      webhookSecrets: driveSecrets.values,
    }),
    uberDirect: Object.freeze({
      customerIds: uberCustomers.values,
      clientIds: uberClients.values,
      clientSecrets: uberSecrets.values,
      webhookSecrets: uberWebhook.values,
    }),
    zoom2u: Object.freeze({ apiKeys: zoom2uKeys.values }),
    abrLookup: Object.freeze({ accessKeys: abrKeys.values }),
    mapboxSearchToken: parsed.data.MAPBOX_SEARCH_TOKEN || null,
    doordashDrive: Object.freeze({
      developerIds: doordashDevelopers.values,
      keyIds: doordashKeys.values,
      signingSecrets: doordashSecrets.values,
    }),
    auspost: Object.freeze({
      apiKeys: auspostKeys.values,
      apiPasswords: auspostPasswords.values,
      accountNumbers: auspostAccounts.values,
    }),
  });
}
