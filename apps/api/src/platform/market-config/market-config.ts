import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  intlLocale,
  isLanguageCode,
  MEASURE_BASE_UNITS,
  minorUnitExponent,
  MEASURE_UNITS,
  measureUnit,
  parseMarketId,
  POPULATIONS,
  STORAGE_TEMPERATURES,
} from '@mondapac/shared-kernel';
import type { MarketId, Population } from '@mondapac/shared-kernel';
import { z } from 'zod';
import { postcodeRegionsSchema } from './postcode-regions';
import { regionNameIssues, sellerMapSchema } from './seller-map-config';

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const TIME_ZONES = new Set(Intl.supportedValuesOf('timeZone'));

// A Market's languages are bare language codes (ADR-0057 decision 3): `en`, `fa`, `ar`. A region
// tag is built from the language and the Market's code only to format with Intl
// (`marketIntlLocale`); it is never a key of a text.
const locale = z
  .string()
  .refine(
    (value) => isLanguageCode(value),
    'must be a bare language code (en, fa, ar), not a region tag',
  );
const currency = z.string().refine((value) => CURRENCIES.has(value), 'must be an ISO 4217 code');
/** An amount in minor units of a stated currency (payments' transfer limits). */
const transferAmountSchema = z.strictObject({
  amountMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  currency,
});
/** The Market code, by the kernel's single rule (`parseMarketId`). */
const marketCode = z.string().transform((value, context) => {
  const marketId = parseMarketId(value);
  if (marketId.ok) return marketId.value;
  context.addIssue('must be a market code such as "NZ"');
  return z.NEVER;
});

/** The built-in PostgreSQL text search configurations a Market may choose (`search` section). */
export const TEXT_SEARCH_CONFIGS = [
  'simple',
  'arabic',
  'danish',
  'dutch',
  'english',
  'finnish',
  'french',
  'german',
  'hungarian',
  'indonesian',
  'irish',
  'italian',
  'lithuanian',
  'nepali',
  'norwegian',
  'portuguese',
  'romanian',
  'russian',
  'spanish',
  'swedish',
  'tamil',
  'turkish',
] as const;

/** A per-minute limit of the generic per-origin rate limiter (identity design 6.8). */
const perMinute = z.number().int().min(1).max(100_000);

/**
 * Limits of the generic per-origin rate limiter (`platform/rate-limit/`; identity design 6.8,
 * ADR-0015 decision 3). The counters are kept per origin and are not split by Market (PF I11):
 * the limiter is the cross-Market control, and the request's Market chooses only the limit.
 */
/**
 * The platform-wide bounds of a payout hold, in days (commission-payouts G2 4.4): code constants,
 * not Market values. `platform/` cannot import a module, so these are the schema's own copy of
 * commission-payouts' `MIN_HOLD_DAYS` and `MAX_HOLD_DAYS`; a test asserts the two agree, and the
 * same numbers are CHECKs of `commission_payouts`.
 */
export const PAYOUT_TERMS_MIN_HOLD_DAYS = 7;
export const PAYOUT_TERMS_MAX_HOLD_DAYS = 60;

export const PAYOUT_TERMS_WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

/** A time of day, `HH:mm` (24 hour clock). */
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Payout terms of a Market (package 6b): when, how long to hold, the minimum and the approval. */
const payoutTermsSchema = z
  .strictObject({
    weekdays: z
      .array(z.enum(PAYOUT_TERMS_WEEKDAYS))
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length, 'must not repeat a weekday'),
    /** HH:mm in the seller's own zone (24 hour clock). */
    localTime: clockTime,
    holdDaysCarrier: z
      .number()
      .int()
      .min(PAYOUT_TERMS_MIN_HOLD_DAYS)
      .max(PAYOUT_TERMS_MAX_HOLD_DAYS),
    holdDaysSellerClick: z
      .number()
      .int()
      .min(PAYOUT_TERMS_MIN_HOLD_DAYS)
      .max(PAYOUT_TERMS_MAX_HOLD_DAYS),
    /** Minor units of the Market currency; a payout under it carries over. */
    minimumMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    /**
     * The most any minimum may be, the Market's own and a seller's override alike (AU 100000 =
     * 1,000.00): an admin cannot park a seller's money behind an unreachable minimum.
     */
    minimumMinorCap: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    approvalMode: z.enum(['AUTO', 'MANUAL']),
    /** The first payout of each new seller waits for an admin (package 6d acts on it). */
    firstPayoutManual: z.boolean(),
  })
  .refine((terms) => terms.minimumMinor <= terms.minimumMinorCap, {
    message: 'minimumMinor must not exceed minimumMinorCap',
    path: ['minimumMinor'],
  });

const requestLimitsSchema = z.strictObject({
  /** Routes marked `@RateLimit('anonymous-identity')`: sign-up, sign-in, reset requests. */
  anonymousIdentityPerMinute: perMinute,
  /** Routes marked `@RateLimit('public-media')`: the anonymous buyer photo route. */
  publicMediaPerMinute: perMinute,
  /** Routes marked `@RateLimit('public-search')`: the storefront product and store search. */
  publicSearchPerMinute: perMinute,
  /** Routes marked `@RateLimit('public-catalogue')`: the buyer-site translation catalogue. */
  publicCataloguePerMinute: perMinute,
  /** Routes marked `@RateLimit('public-showcases')`: the storefront showcases read. */
  publicShowcasesPerMinute: perMinute,
  /** Every other market-scoped route. */
  defaultPerMinute: perMinute,
});

/** Minutes, at most 60 days: the unit of every lifetime, window and block below. */
const minutes = z.number().int().min(1).max(86_400);

/**
 * A session lifetime of one population (identity design 6.1): the idle timeout and the
 * absolute lifetime, both fixed on the session at creation (M2).
 */
const sessionLifetimeSchema = z
  .strictObject({ idleTimeoutMinutes: minutes, absoluteLifetimeMinutes: minutes })
  .refine((lifetime) => lifetime.idleTimeoutMinutes <= lifetime.absoluteLifetimeMinutes, {
    message: 'idleTimeoutMinutes must not exceed absoluteLifetimeMinutes',
    path: ['idleTimeoutMinutes'],
  });

/**
 * The admin session (identity design 6.1; HF6): at most 30 minutes idle and 12 hours absolute,
 * the ceilings of Hassan's numbers, never persistent (no `keepSignedInSessions.admin` exists).
 */
const adminSessionLifetimeSchema = z
  .strictObject({
    idleTimeoutMinutes: z.number().int().min(1).max(30),
    absoluteLifetimeMinutes: z.number().int().min(1).max(720),
  })
  .refine((lifetime) => lifetime.idleTimeoutMinutes <= lifetime.absoluteLifetimeMinutes, {
    message: 'idleTimeoutMinutes must not exceed absoluteLifetimeMinutes',
    path: ['idleTimeoutMinutes'],
  });

/**
 * One throttle counter of identity design 6.8: at most `limit` attempts in a fixed window of
 * `windowMinutes`; a failure that reaches the limit blocks the counter for `blockMinutes` (0:
 * no block, the window alone refuses until it ends).
 */
const throttleCounterSchema = z.strictObject({
  limit: z.number().int().min(1).max(1000),
  windowMinutes: z.number().int().min(1).max(1440),
  blockMinutes: z.number().int().min(0).max(1440),
});

/** Hosts a browser resolves to this machine only: the one place plain http is allowed. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether a URL host name is a loopback host: `localhost`, `*.localhost`, `127.0.0.1` or
 * `[::1]`. The one rule for plain http, shared by the link pages and `allowedOrigins` (Hassan,
 * per-population `allowedOrigins` review (a)), so the two can never drift apart.
 */
export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost');
}

/**
 * A page a mail links to: an absolute https URL without a fragment (the token goes there) and
 * without credentials (Hassan L4). Plain http is accepted only for a loopback host
 * (`localhost`, `*.localhost`, `127.0.0.1`, `[::1]`), for local development, so a mailed token
 * never crosses a network in clear text.
 */
const pageUrl = z
  .string()
  .max(200)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && isLoopbackHostname(url.hostname))) &&
        !value.includes('#') &&
        url.username === '' &&
        url.password === ''
      );
    } catch {
      return false;
    }
  }, 'must be an absolute https URL (http only for a loopback host) without a fragment, such as "https://panel.example/page"');

/** The origin and the host name of a page URL, or null when it does not parse. */
function hostOf(page: string): { readonly origin: string; readonly hostname: string } | null {
  try {
    const url = new URL(page);
    return { origin: url.origin, hostname: url.hostname };
  } catch {
    return null;
  }
}

/** The admin panel's sign-in pages (slice 7b): all four, or none. */
const ADMIN_SIGN_IN_PAGES = [
  'sign-in',
  'accept-invitation',
  'enrol-second-factor',
  'reset-password',
] as const;

/**
 * The page a mail links to, per population and page (identity design 9, `LinkTargets`). Each
 * population has its own set of pages: `seller-review-queue` exists only for `admin` (identity
 * design 8.7, the reviewer notice; Hassan I1).
 */
const linkTargetsSchema = z
  .strictObject({
    customer: z.strictObject({
      'verify-email': pageUrl,
      'sign-in': pageUrl,
      'reset-password': pageUrl,
      /**
       * The storefront page that confirms a sign-in email an admin changed (customers admin
       * email change): it posts the token from the fragment with the password. Without it, or
       * without the lifetime below, no such change can be asked for (`access.unavailable`).
       */
      'confirm-email-change': pageUrl.optional(),
    }),
    /**
     * The seller panel's pages (slice 5); absent for a Market without seller sign-up.
     * `accept-invitation` (slice 9, identity design 6.7): the page of the Seller Owner invitation
     * mail; without it the Market issues no seller invitation (`access.unavailable`).
     */
    seller: z
      .strictObject({
        'verify-email': pageUrl,
        'sign-in': pageUrl,
        'reset-password': pageUrl,
        'accept-invitation': pageUrl.optional(),
        /**
         * Slice 12 (identity design 7.3, `ux.md` E15, A11): the page of the Seller Owner's
         * confirmation of a second-factor reset an admin started; without it, or without the
         * lifetime below, no such reset can start (`access.unavailable`).
         */
        'confirm-second-factor-reset': pageUrl.optional(),
      })
      .optional(),
    /**
     * The admin panel's pages (identity design 8.7). `seller-review-queue` is the "Awaiting
     * review" queue the reviewer notice links to: the queue only, never a seller id or a query
     * built from data (Ali C8, Q6). Required whenever `seller` is present.
     */
    admin: z
      .strictObject({
        'seller-review-queue': pageUrl,
        /**
         * The admin sign-in pages of slice 7b (identity design 6.6, 7.2, 7.3): the four are given
         * together or not at all; without them the Market offers no admin sign-in.
         */
        'sign-in': pageUrl.optional(),
        'accept-invitation': pageUrl.optional(),
        'enrol-second-factor': pageUrl.optional(),
        'reset-password': pageUrl.optional(),
      })
      .optional(),
    /**
     * The agent portal's pages (ADR-0045 decision 7), on a host of its own: the four are given
     * together or not at all; without them the Market sends no agent mail.
     */
    agent: z
      .strictObject({
        'sign-in': pageUrl,
        'accept-invitation': pageUrl,
        'enrol-second-factor': pageUrl,
        'reset-password': pageUrl,
      })
      .optional(),
  })
  .superRefine((targets, context) => {
    if (targets.agent !== undefined) {
      // Every agent page is on the origin of the agent sign-in page, and the agent portal shares
      // no host name with another population's pages (ADR-0045 decision 7; HF7), so an agent
      // token is only ever mailed to the agent portal and no other mail points there.
      const signIn = hostOf(targets.agent['sign-in']);
      for (const [page, url] of Object.entries(targets.agent)) {
        if (signIn !== null && hostOf(url)?.origin !== signIn.origin) {
          context.addIssue({
            code: 'custom',
            message: 'an agent page must have the origin of the agent sign-in page',
            path: ['agent', page],
          });
        }
      }
      const otherHosts = new Set(
        [targets.customer, targets.seller, targets.admin]
          .flatMap((pages) => (pages === undefined ? [] : Object.values(pages)))
          .map(hostOf)
          .filter((host) => host !== null)
          .map((host) => host.hostname),
      );
      for (const [page, url] of Object.entries(targets.agent)) {
        const host = hostOf(url);
        if (host !== null && otherHosts.has(host.hostname)) {
          context.addIssue({
            code: 'custom',
            message: "an agent page must not share its host name with another population's page",
            path: ['agent', page],
          });
        }
      }
    }
    if (targets.seller !== undefined && targets.admin === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'admin.seller-review-queue is required when seller targets are configured',
        path: ['admin'],
      });
    }
    // Every seller page is on the origin of the seller sign-in page (Hassan L1, PR #212), as the
    // admin pages are on the review queue's: a seller token is only ever mailed to our own seller
    // panel, never to another host a config change might name.
    // The same for the email change's confirmation page: on the storefront's own origin.
    const customerSignIn = hostOf(targets.customer['sign-in']);
    const confirmChange = targets.customer['confirm-email-change'];
    if (
      confirmChange !== undefined &&
      customerSignIn !== null &&
      hostOf(confirmChange)?.origin !== customerSignIn.origin
    ) {
      context.addIssue({
        code: 'custom',
        message: 'a customer page must have the origin of the customer sign-in page',
        path: ['customer', 'confirm-email-change'],
      });
    }
    if (targets.seller !== undefined) {
      const signIn = hostOf(targets.seller['sign-in']);
      for (const [page, url] of Object.entries(targets.seller)) {
        if (url === undefined || signIn === null) continue;
        if (hostOf(url)?.origin !== signIn.origin) {
          context.addIssue({
            code: 'custom',
            message: 'a seller page must have the origin of the seller sign-in page',
            path: ['seller', page],
          });
        }
      }
    }
    if (targets.admin === undefined) return;
    const signInPages = ADMIN_SIGN_IN_PAGES.filter((page) => targets.admin![page] !== undefined);
    if (signInPages.length > 0 && signInPages.length < ADMIN_SIGN_IN_PAGES.length) {
      context.addIssue({
        code: 'custom',
        message: `admin pages ${ADMIN_SIGN_IN_PAGES.join(', ')} are given together or not at all`,
        path: ['admin'],
      });
    }
    // Every admin page is on the origin of the review queue (scheme, host and port; Hassan,
    // PR #157): an admin token is only ever mailed to our own admin panel.
    const queue = hostOf(targets.admin['seller-review-queue']);
    for (const page of ADMIN_SIGN_IN_PAGES) {
      const url = targets.admin[page];
      if (url === undefined || queue === null) continue;
      if (hostOf(url)?.origin !== queue.origin) {
        context.addIssue({
          code: 'custom',
          message: 'an admin page must have the origin of seller-review-queue',
          path: ['admin', page],
        });
      }
    }
    // The admin panel is a host of its own (HF7): a mail must never send an admin to a page on
    // the seller panel or the storefront, nor the other way round (Hassan I1). Origins and host
    // names both: another scheme or port on the same host is the same host (Hassan I-1, R-3).
    const others = [targets.customer, targets.seller]
      .flatMap((pages) => (pages === undefined ? [] : Object.values(pages)))
      .map(hostOf)
      .filter((host) => host !== null);
    const origins = new Set(others.map((host) => host.origin));
    const hostnames = new Set(others.map((host) => host.hostname));
    for (const [page, url] of Object.entries(targets.admin)) {
      if (url === undefined) continue;
      const host = hostOf(url);
      if (host === null) continue;
      if (origins.has(host.origin)) {
        context.addIssue({
          code: 'custom',
          message: 'an admin page must not share its origin with a seller or customer page',
          path: ['admin', page],
        });
      } else if (hostnames.has(host.hostname)) {
        context.addIssue({
          code: 'custom',
          message: 'an admin page must not share its host name with a seller or customer page',
          path: ['admin', page],
        });
      }
    }
  });

/**
 * The identity policy section (identity design 8.5 `IdentityMarketPolicy`; design 15). Each
 * value is Hassan's number (identity design 6.1, 6.5, 6.8; data design 3.6). A slice adds the
 * values it reads: 1d the password rules; slice 2 the customer session lifetime, the sign-in
 * and mail throttles and the retention of sign-in records; slice 3 the links, the retention of
 * unverified accounts and the mail sender; slice 5 the seller lifetimes ("approval required"
 * lives in the `sellers` section); slice 7 the admin lifetime.
 */
const identitySchema = z
  .strictObject({
    password: z
      .strictObject({
        /** Code points after NFKC; never below 15 (NIST SP 800-63B-4, single factor). */
        minLength: z.number().int().min(15).max(128),
        /** Code points after NFKC; at most 128, so the raw-input bound of 1024 bytes holds. */
        maxLength: z.number().int().min(64).max(128),
        /**
         * A lower minimum for customer passwords only; absent: `minLength`. Never below 10 (owner
         * decision 2026-12-22, a recorded deviation from the 15 of SP 800-63B-4). Lowering the
         * bound also needs MIN_LENGTH in scripts/generate-common-passwords.mjs and a new list.
         */
        customerMinLength: z.number().int().min(10).max(128).optional(),
      })
      .refine((password) => password.minLength <= password.maxLength, {
        message: 'minLength must not exceed maxLength',
        path: ['minLength'],
      })
      .refine(({ customerMinLength, minLength }) => (customerMinLength ?? minLength) <= minLength, {
        message: 'customerMinLength must not exceed minLength',
        path: ['customerMinLength'],
      }),
    /**
     * The "you already have an account" notice goes to one account at most once in this many
     * hours (identity design 6.7: 24).
     */
    existingAccountNoticeHours: z.number().int().min(1).max(168),
    /** Per population; a population without a lifetime here cannot open a session. */
    sessions: z.strictObject({
      customer: sessionLifetimeSchema,
      /** Seller side, default (6.1: 12 hours idle, 24 absolute; a cookie without Max-Age). */
      seller: sessionLifetimeSchema.optional(),
      /** Admin side (6.1: 30 minutes idle, 12 hours absolute; slice 7b). */
      admin: adminSessionLifetimeSchema.optional(),
      /**
       * Agent side (ADR-0045 decision 5): the admin policy and bounds, 30 minutes idle and 12
       * hours absolute at most; no "keep me signed in".
       */
      agent: adminSessionLifetimeSchema.optional(),
    }),
    /**
     * "Keep me signed in" (identity design 6.1, 14.4): per population that offers it, opt-in at
     * sign-in. Seller side only (14 days idle, 30 absolute); a population absent here never gets it.
     */
    keepSignedInSessions: z.strictObject({ seller: sessionLifetimeSchema.optional() }),
    /** The sign-in counters of 6.8, per Market (A6). */
    signInThrottles: z.strictObject({
      /** `sign-in.account-origin`: failed sign-ins per address and origin (AC 13). */
      accountOrigin: throttleCounterSchema,
      /** `sign-in.account`: failed sign-ins per address, all origins. */
      account: throttleCounterSchema,
      /** `sign-in.origin` (HF3): failed sign-ins per origin, any address. */
      origin: throttleCounterSchema,
    }),
    /** The mail counters of 6.8: sign-up, reset, verification re-send, enrolment, invitation. */
    mailThrottles: z.strictObject({
      account: throttleCounterSchema,
      origin: throttleCounterSchema,
    }),
    /**
     * Sign-in records are deleted this many days after the attempt (H3: 90). This and the two periods
     * below are the starting values of law rules (ADR-0076), with the limits of the rules.
     */
    signInRecordRetentionDays: z.number().int().min(30).max(730),
    /**
     * How long the one-way mark of an erased customer's address is kept, so that the same person
     * gets no second welcome or friend reward (marketing 3.2, R22). It ends at the start of the
     * month in which these days end, so a short one would keep nothing.
     */
    erasedEmailMarkDays: z.number().int().min(62).max(1830),
    /**
     * One-time links (identity design 6.6, 9; slices 3 and 4). `lifetimeMinutes` per purpose,
     * from the issue (HF15: verification 24 hours; SEL-05 and ACC-04: a reset link exactly 60
     * minutes, in every Market); a purpose without one is never issued. `targets`: the page a mail
     * links to, per population and page (`LinkTargets`; hosts wait for D2).
     */
    links: z.strictObject({
      lifetimeMinutes: z.strictObject({
        // Hassan L3: a verification link lives at most 24 hours (identity design 6.6).
        'verify-email': z.number().int().min(1).max(1440),
        // SEL-05, ACC-04: "exactly 60 minutes", the same rule in every Market (slice 4).
        'reset-password': z.literal(60),
        // Slice 7b: the admin's enrolment link, at most 60 minutes (identity design 6.6).
        'enrol-second-factor': z.number().int().min(1).max(60).optional(),
        // Slice 12: the Seller Owner's confirmation of a reset an admin started, at most 24
        // hours (identity design 3.7, HF15).
        'confirm-second-factor-reset': z.number().int().min(1).max(1440).optional(),
        // Customers admin email change: the confirmation link to the new address, at most 24
        // hours (Hassan's answer 3); the pending address lapses with it.
        'confirm-email-change': z.number().int().min(1).max(1440).optional(),
      }),
      targets: linkTargetsSchema,
    }),
    /**
     * Invitations (identity design 3.4, 6.6; slice 7b): the lifetime per kind from the dispatch,
     * and the age at which a never-dispatched one is purged (Ali's ruling 4). HF15: an admin
     * invitation lives at most 72 hours, the others (agent included) at most 7 days. A kind without one is never
     * issued.
     */
    invitations: z
      .strictObject({
        lifetimeMinutes: z.strictObject({
          admin: z
            .number()
            .int()
            .min(1)
            .max(72 * 60)
            .optional(),
          'seller-owner': z
            .number()
            .int()
            .min(1)
            .max(7 * 24 * 60)
            .optional(),
          staff: z
            .number()
            .int()
            .min(1)
            .max(7 * 24 * 60)
            .optional(),
          // ADR-0045 decision 3: an agent's join invitation, at most 7 days; a join code never
          // outlives it (the Agents settings bound the code to 168 hours).
          agent: z
            .number()
            .int()
            .min(1)
            .max(7 * 24 * 60)
            .optional(),
        }),
      })
      .optional(),
    /**
     * The sign-in challenge of the code step (identity design 2.1, 6.8; slice 7b): at most 5 code
     * checks and 5 minutes.
     */
    challenges: z
      .strictObject({
        maxAttempts: z.number().int().min(1).max(5),
        lifetimeSeconds: z.number().int().min(30).max(300),
      })
      .optional(),
    /**
     * Buyer sign-in with an emailed code (buyer sign-in redesign phase 1, design v3 section 8). The
     * code's lifetime and attempts are `challenges` (required with it). `resendSeconds`: the gap
     * between two codes for one address (45). `signUpWindowMinutes`: how long a correct code for a
     * new address stays good for the "Welcome" step (30). `failedThrottle`: wrong codes per address
     * across codes, at most 10 in a window of at least 24 hours, then a lock of at least 24 hours.
     * `hourlyCap`: codes mailed per Market per hour, all addresses together.
     * `popupSharePercent`: the part of it that codes asked for in the sign-up popup may use; at most
     * 80, so log-in and checkout always keep codes of their own. Absent: no sign-in code in the
     * Market (its routes fail closed).
     */
    emailCode: z
      .strictObject({
        resendSeconds: z.number().int().min(30).max(300),
        signUpWindowMinutes: z.number().int().min(5).max(60),
        failedThrottle: z.strictObject({
          limit: z.number().int().min(1).max(10),
          windowMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
          blockMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
        }),
        hourlyCap: z.number().int().min(1).max(1_000_000),
        popupSharePercent: z.number().int().min(1).max(80),
      })
      .optional(),
    /**
     * The buyer's confirmation before spending store credit (marketing 3.1e), with a code to the
     * account's email under the rules of `emailCode`. A confirmation lasts `lifetimeMinutes` in its
     * session (a day at most) and must be at most `freshMinutes` old above the wallet's limit;
     * credit is locked for `lockHours` (two days at least) after the sign-in details changed. Off
     * or absent: its routes fail closed and no credit can be spent.
     */
    creditConfirmation: z
      .strictObject({
        enabled: z.boolean(),
        lifetimeMinutes: z
          .number()
          .int()
          .min(10)
          .max(24 * 60),
        freshMinutes: z.number().int().min(1).max(60),
        lockHours: z
          .number()
          .int()
          .min(48)
          .max(7 * 24),
      })
      .refine((value) => value.freshMinutes <= value.lifetimeMinutes, {
        message: 'freshMinutes cannot be longer than lifetimeMinutes',
        path: ['freshMinutes'],
      })
      .optional(),
    /**
     * The `second-factor.account` counter (identity design 6.8, HF2; slice 7b): at most 10 failed
     * codes in a window of at least 24 hours, then a block of at least 24 hours (never 0: the block
     * is the lock), both at most 7 days.
     */
    secondFactorThrottles: z
      .strictObject({
        account: z.strictObject({
          limit: z.number().int().min(1).max(10),
          windowMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
          blockMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
        }),
      })
      .optional(),
    /**
     * The `sign-out-others.account` counter (profile package 4, Hassan's follow-up): how often the
     * holder may sign out the own other sessions, per account. At most 20 in a window of 10
     * minutes to 24 hours; a block of 0 lets the window alone refuse. Without it "sign out of all
     * other devices" answers `access.unavailable` (fail closed).
     */
    signOutOthersThrottle: z
      .strictObject({
        limit: z.number().int().min(1).max(20),
        windowMinutes: z
          .number()
          .int()
          .min(10)
          .max(24 * 60),
        blockMinutes: z
          .number()
          .int()
          .min(0)
          .max(24 * 60),
      })
      .optional(),
    /**
     * Whether seller sign-up starts open in the Market (seller sign-up journey PR 0.4), in force
     * until an admin first changes the switch in Settings, Seller sign-up. Only `open: true` opens
     * it: absent, or `open: false`, sign-up answers `seller-sign-up.closed` (fail closed).
     */
    sellerSignUp: z.strictObject({ open: z.boolean() }).optional(),
    /**
     * Seller sign-up with an emailed code (ADR-0071 decision 6), apart from the buyers' `emailCode`.
     * The code's lifetime and attempts are `challenges` (required with it). `resendSeconds`: the gap
     * between two codes for one address (45). `passwordWindowMinutes`: how long a correct code stays
     * good for setting the password (30). `failedThrottle`: as in `emailCode`. `hourlyCap`: seller
     * sign-up codes mailed per Market per hour. Absent: its routes answer `access.unavailable`.
     */
    sellerSignUpCode: z
      .strictObject({
        resendSeconds: z.number().int().min(30).max(300),
        passwordWindowMinutes: z.number().int().min(5).max(60),
        failedThrottle: z.strictObject({
          limit: z.number().int().min(1).max(10),
          windowMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
          blockMinutes: z
            .number()
            .int()
            .min(24 * 60)
            .max(7 * 24 * 60),
        }),
        hourlyCap: z.number().int().min(1).max(1_000_000),
      })
      .optional(),
    /**
     * Re-applications a rejected seller may make since its last approval (identity design 3.3:
     * fewer than 3, so 3 for AU; slice 9). Without it re-apply answers `access.unavailable` and the
     * status read's `reapplyLimitReached` is null (fail closed).
     */
    sellerReapplyLimit: z.number().int().min(1).max(10).optional(),
    /**
     * Custom roles a Market allows (identity design 2.3; slice 10): per seller in the seller
     * scope, per Market in the platform scope. Both fields are required when the object is
     * present; without it the role editor's create answers `access.unavailable` (fail closed).
     */
    customRoleLimits: z
      .strictObject({
        seller: z.number().int().min(1).max(200),
        platform: z.number().int().min(1).max(500),
      })
      .optional(),
    /**
     * The most people one seller's team may hold, active members and pending Staff invitations
     * together (identity design 3.4 "the member limit"; slice 11). Without it inviting Staff
     * answers `access.unavailable` (fail closed).
     */
    sellerMemberLimit: z.number().int().min(2).max(500).optional(),
    /**
     * Social sign-in for customers: per provider, the redirect URI registered with the provider
     * (the callback route, `.../identity/customer/social/<provider>/callback`, as the browser
     * reaches it). Absent, or no client credentials on the server: the provider is off.
     */
    socialSignIn: z
      .strictObject({
        google: z.strictObject({ redirectUri: pageUrl }).optional(),
        facebook: z.strictObject({ redirectUri: pageUrl }).optional(),
      })
      .optional(),
    /** A never-verified account is deleted this many days after its latest sign-up (M5: 7). */
    unverifiedAccountRetentionDays: z.number().int().min(1).max(30),
    /** The sender of the Market's mail (identity design 9). */
    mail: z.strictObject({
      fromAddress: z.email().max(254),
      fromName: z
        .string()
        .min(1)
        .max(64)
        .regex(/^[^\p{Cc}\p{Cf}"<>]+$/u, 'must be plain text without control or format characters'),
    }),
  })
  .superRefine((identity, context) => {
    // 1-B (Hassan, PR #157): "keep me signed in" lasts longer than the default seller session, so
    // a kept session is always told apart from a default one by its lifetime.
    const kept = identity.keepSignedInSessions.seller;
    const standard = identity.sessions.seller;
    if (
      kept !== undefined &&
      standard !== undefined &&
      kept.absoluteLifetimeMinutes <= standard.absoluteLifetimeMinutes
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'keepSignedInSessions.seller.absoluteLifetimeMinutes must be greater than sessions.seller.absoluteLifetimeMinutes',
        path: ['keepSignedInSessions', 'seller', 'absoluteLifetimeMinutes'],
      });
    }
    // The sign-in code takes its lifetime and attempts from the challenge policy.
    if (identity.emailCode !== undefined && identity.challenges === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'emailCode needs challenges (the code lifetime and attempts)',
        path: ['emailCode'],
      });
    }
    if (identity.sellerSignUpCode !== undefined && identity.challenges === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'sellerSignUpCode needs challenges (the code lifetime and attempts)',
        path: ['sellerSignUpCode'],
      });
    }
    if (identity.creditConfirmation !== undefined && identity.emailCode === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'creditConfirmation needs emailCode (the code rules)',
        path: ['creditConfirmation'],
      });
    }
    // A provider can be switched off in the admin panel; its buyers then log in with an email code.
    if (identity.socialSignIn !== undefined && identity.emailCode === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'socialSignIn needs emailCode (the way in when a provider is switched off)',
        path: ['socialSignIn'],
      });
    }
    // Admin sign-in is configured whole or not at all (slice 7b): an admin session needs the
    // challenge, the second-factor counter, the enrolment link and the admin pages.
    if (identity.sessions.admin !== undefined) {
      const missing = [
        identity.challenges === undefined ? 'challenges' : null,
        identity.secondFactorThrottles === undefined ? 'secondFactorThrottles' : null,
        identity.links.lifetimeMinutes['enrol-second-factor'] === undefined
          ? 'links.lifetimeMinutes.enrol-second-factor'
          : null,
        identity.links.targets.admin?.['sign-in'] === undefined
          ? 'links.targets.admin.sign-in'
          : null,
        identity.invitations?.lifetimeMinutes.admin === undefined
          ? 'invitations.lifetimeMinutes.admin'
          : null,
      ].filter((key) => key !== null);
      if (missing.length > 0) {
        context.addIssue({
          code: 'custom',
          message: `sessions.admin needs ${missing.join(', ')}`,
          path: ['sessions', 'admin'],
        });
      }
    }
    // Agent sign-in likewise (ADR-0045 decisions 4, 5; agents A2): an agent session needs the
    // challenge, the second-factor counter and the agent pages. No enrolment link: an agent enrols
    // the factor when joining (B1), and a reset is an admin's act.
    if (identity.sessions.agent !== undefined) {
      const missing = [
        identity.challenges === undefined ? 'challenges' : null,
        identity.secondFactorThrottles === undefined ? 'secondFactorThrottles' : null,
        identity.links.targets.agent?.['sign-in'] === undefined
          ? 'links.targets.agent.sign-in'
          : null,
      ].filter((key) => key !== null);
      if (missing.length > 0) {
        context.addIssue({
          code: 'custom',
          message: `sessions.agent needs ${missing.join(', ')}`,
          path: ['sessions', 'agent'],
        });
      }
    }
  });

/**
 * One exact origin (`scheme://host[:port]`, no path, no credentials) a browser may send an unsafe
 * request from. https, or plain http only for a loopback host (the rule of the link pages,
 * through the same {@link isLoopbackHostname}).
 */
const allowedOrigin = z
  .string()
  .max(200)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && isLoopbackHostname(url.hostname))) &&
        url.origin === value
      );
    } catch {
      return false;
    }
  }, 'must be an exact https origin (http only for a loopback host) such as "https://panel.example"');

/** One population's list: at most 20 origins, none twice. Empty: every `Origin` is refused. */
const originList = z
  .array(allowedOrigin)
  .max(20)
  .superRefine((origins, context) => {
    origins.forEach((origin, index) => {
      if (origins.indexOf(origin) !== index) {
        context.addIssue({ code: 'custom', message: 'an origin must not repeat', path: [index] });
      }
    });
  });

/** The host name of an origin or page URL, or null when it does not parse. */
function hostnameOf(value: string): string | null {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

/**
 * The origins whose browsers may send an unsafe request to this Market's routes, per population
 * of the route (identity design 6.4, HF14; ADR-0034 decision 3; Ali's ruling of 2026-10-08): an
 * admin route checks only `admin`, a seller route only `seller`, a customer route only
 * `customer`, an agent route only `agent` (ADR-0045 decision 7). All four keys are required; an
 * empty list fails closed (every request with an `Origin` header is refused), and admin, seller
 * and agent routes also refuse a request without the header (in code, `csrf.ts`). The four lists
 * are disjoint by host name, so the same host on
 * another scheme or port is refused too: `__Host-` cookies are scoped to the host, not the port
 * (HF7). The hosts wait for D2.
 */
const allowedOriginsSchema = z
  .strictObject({ admin: originList, seller: originList, customer: originList, agent: originList })
  .superRefine((lists, context) => {
    POPULATIONS.forEach((population, index) => {
      const earlier = new Set(
        POPULATIONS.slice(0, index).flatMap((other) =>
          lists[other].map(hostnameOf).filter((hostname) => hostname !== null),
        ),
      );
      lists[population].forEach((origin, position) => {
        const hostname = hostnameOf(origin);
        if (hostname !== null && earlier.has(hostname)) {
          context.addIssue({
            code: 'custom',
            message: "an origin must not share its host name with another population's origin",
            path: [population, position],
          });
        }
      });
    });
  });

/** The pages of one population's link targets. */
function linkPagesOf(targets: object | undefined): string[] {
  return targets === undefined
    ? []
    : Object.values(targets).filter((page): page is string => typeof page === 'string');
}

/**
 * The cross-check of `allowedOrigins` and the link targets (Mohammad's design 1; Hassan Low 2):
 * a non-empty list holds the origin of every page its own population's mails link to, so a
 * linked page can post back; and no list shares a host name with another population's pages.
 */
/**
 * `mailLayout.linkOrigins` holds the origin of every page the Market's mails link to (the
 * identity link pages, the notifications pages and the sellers' waiting list), so no real mail loses its
 * button.
 */
function checkMailLinkOrigins(
  market: {
    readonly mailLayout?: { readonly linkOrigins: readonly string[] } | undefined;
    readonly identity: {
      readonly links: { readonly targets: Partial<Record<Population, object>> };
    };
    readonly notifications?: Readonly<Record<string, unknown>> | undefined;
    readonly sellers?:
      { readonly areaWaitingList?: Readonly<Record<string, string>> | undefined } | undefined;
    readonly marketing?:
      { readonly campaignEmails?: { readonly linkOrigin: string } | undefined } | undefined;
  },
  context: z.RefinementCtx,
): void {
  const origins = market.mailLayout?.linkOrigins;
  if (origins === undefined) return;
  for (const origin of origins) {
    if (hostOf(origin)?.origin !== origin) {
      context.addIssue({
        code: 'custom',
        message: `must be an origin (scheme://host[:port]) without a path: ${origin}`,
        path: ['mailLayout', 'linkOrigins'],
      });
    }
  }
  const pages = [
    ...POPULATIONS.flatMap((population) => linkPagesOf(market.identity.links.targets[population])),
    ...Object.values(market.notifications ?? {})
      .flatMap((value): unknown[] =>
        typeof value === 'object' && value !== null
          ? Object.values(value as Record<string, unknown>)
          : [value],
      )
      .filter((value): value is string => typeof value === 'string' && /^https?:\/\//u.test(value)),
    ...Object.values(market.sellers?.areaWaitingList ?? {}),
    ...(market.marketing?.campaignEmails === undefined
      ? []
      : [market.marketing.campaignEmails.linkOrigin]),
  ];
  for (const page of pages) {
    const origin = hostOf(page)?.origin;
    if (origin !== undefined && !origins.includes(origin)) {
      context.addIssue({
        code: 'custom',
        message: `must hold the origin of every page the Market's mails link to (${origin})`,
        path: ['mailLayout', 'linkOrigins'],
      });
    }
  }
}

function checkOriginsAgainstLinkTargets(
  market: {
    readonly allowedOrigins: Readonly<Record<Population, readonly string[]>>;
    readonly identity: {
      readonly links: { readonly targets: Partial<Record<Population, object>> };
    };
  },
  context: z.RefinementCtx,
): void {
  const { allowedOrigins, identity } = market;
  for (const population of POPULATIONS) {
    const list = allowedOrigins[population];
    if (list.length > 0) {
      for (const page of linkPagesOf(identity.links.targets[population])) {
        const origin = hostOf(page)?.origin;
        if (origin !== undefined && !list.includes(origin)) {
          context.addIssue({
            code: 'custom',
            message: `must hold the origin of every ${population} link page (${origin})`,
            path: ['allowedOrigins', population],
          });
        }
      }
    }
    const otherHosts = new Set(
      POPULATIONS.filter((other) => other !== population)
        .flatMap((other) => linkPagesOf(identity.links.targets[other]))
        .map(hostnameOf)
        .filter((hostname) => hostname !== null),
    );
    list.forEach((origin, index) => {
      const hostname = hostnameOf(origin);
      if (hostname !== null && otherHosts.has(hostname)) {
        context.addIssue({
          code: 'custom',
          message: "an origin must not share its host name with another population's link page",
          path: ['allowedOrigins', population, index],
        });
      }
    });
  }
}

const timeZone = z.string().refine((value) => TIME_ZONES.has(value), 'must be an IANA time zone');
/** A name used as an object key must never be an `Object.prototype` member (`constructor`...). */
const plainName = (schema: z.ZodString) =>
  schema.refine((value) => !(value in Object.prototype), 'must not be an Object.prototype member');
const fieldKey = plainName(
  z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/u, 'must be a camelCase field key'),
);
const regionName = plainName(z.string().min(1).max(64));

/**
 * A postcode pattern runs on user input, so it is held to a small grammar: anchored, at most 64
 * characters, no `*` or `+`, no lookaround, named group or back-reference, and every `{}`
 * repeat bounded. With no unbounded repeat a pattern cannot backtrack catastrophically.
 */
const postcodePatternSource = z
  .string()
  .max(64)
  .refine((value) => {
    try {
      new RegExp(value, 'u');
    } catch {
      return false;
    }
    return true;
  }, 'must be a valid regular expression')
  .refine(
    (value) => value.startsWith('^') && value.endsWith('$') && !value.endsWith('\\$'),
    'must be anchored with ^ and $',
  )
  .refine(
    (value) =>
      !/[*+]/u.test(value.replace(/\\./gu, '')) &&
      !/\(\?/u.test(value) &&
      !/\\[1-9k]/u.test(value) &&
      !/\{\d*(,\d*)?\}/u.test(value.replace(/\{\d{1,2}(,\d{1,2})?\}/gu, '')),
    'must use only bounded {n} or {n,m} repeats and no lookaround or back-reference',
  );

/**
 * The `address.format` of the `sellers` section (sellers domain design 4.1 and 4.2): the fields
 * of an address in order, which two of them are the postcode and the region, the postcode
 * pattern and the region list. A Market with other fields needs no migration (data design 3.1).
 */
const addressFormatSchema = z
  .strictObject({
    fields: z
      .array(
        z.strictObject({
          key: fieldKey,
          labelKey: z.string().min(1).max(64),
          required: z.boolean(),
          /** Plaintext limit after NFC (sellers data design Q-M11: 1 to 120). */
          maxLength: z.number().int().min(1).max(120),
        }),
      )
      .min(1)
      .max(12),
    postcodeField: fieldKey,
    /** Absent for a Market whose zone does not depend on a region. */
    regionField: fieldKey.optional(),
    /** The suburb or town field, for a carrier to locate a pickup; absent: no locality is sent. */
    localityField: fieldKey.optional(),
    postcodePattern: postcodePatternSource,
    regions: z.array(regionName).max(100),
  })
  .superRefine((format, context) => {
    const keys = format.fields.map((field) => field.key);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: 'custom', message: 'field keys must be unique', path: ['fields'] });
    }
    for (const name of ['postcodeField', 'regionField', 'localityField'] as const) {
      const key = format[name];
      if (key !== undefined && !keys.includes(key)) {
        context.addIssue({ code: 'custom', message: `${name} must name a field`, path: [name] });
      }
    }
    if ((format.regionField === undefined) !== (format.regions.length === 0)) {
      context.addIssue({
        code: 'custom',
        message: 'regionField and a non-empty regions list go together',
        path: ['regions'],
      });
    }
    if (new Set(format.regions).size !== format.regions.length) {
      context.addIssue({ code: 'custom', message: 'regions must be unique', path: ['regions'] });
    }
    const postcode = format.fields.find((field) => field.key === format.postcodeField);
    const region = format.fields.find((field) => field.key === format.regionField);
    if (format.regionField === format.postcodeField) {
      context.addIssue({
        code: 'custom',
        message: 'regionField must differ from postcodeField',
        path: ['regionField'],
      });
    }
    // The zone is derived from these two, so a seller must not be able to leave them out.
    for (const field of [postcode, region]) {
      if (field !== undefined && !field.required) {
        context.addIssue({
          code: 'custom',
          message: `the postcode and region fields must be required (${field.key})`,
          path: ['fields'],
        });
      }
    }
    if (region !== undefined && format.regions.some((name) => name.length > region.maxLength)) {
      context.addIssue({
        code: 'custom',
        message: 'every region must fit the maxLength of the region field',
        path: ['regions'],
      });
    }
  });

/**
 * One region's zones (sellers design 4.1; spike 3 record, mini-review 2026-10-08): the zone a
 * saved address starts with and the closed list the seller may choose from. `default` is a
 * member of `selectable`. A zone must be in the runtime's `Intl` zone list: IANA IDs in the form
 * ICU holds them, so `Etc/*`, offsets, abbreviations and most `backward` links (`Australia/NSW`)
 * are refused. That form is ICU's (CLDR's), not always tzdb's `zone1970.tab` spelling
 * (`Asia/Calcutta` is listed, `Asia/Kolkata` is not on Node 24), so a Market whose zones differ
 * between the two needs a look when the runtime moves. Never an offset (ADR-0005 decision 1).
 */
const regionZonesSchema = z
  .strictObject({
    default: timeZone,
    selectable: z.array(timeZone).min(1).max(20),
  })
  .superRefine((zones, context) => {
    if (!zones.selectable.includes(zones.default)) {
      context.addIssue({
        code: 'custom',
        message: 'default must be one of selectable',
        path: ['default'],
      });
    }
    if (new Set(zones.selectable).size !== zones.selectable.length) {
      context.addIssue({
        code: 'custom',
        message: 'selectable must not repeat a zone',
        path: ['selectable'],
      });
    }
  });

/** The `timezones` of the `sellers` section (design 4.1): region to its zones. */
const sellerTimezonesSchema = z.strictObject({
  /**
   * ISO 3166-1 countries whose zones this Market may list (the Market code is not always a
   * country): boot fails when a listed zone belongs to none of them (guardrail 1).
   */
  countries: z
    .array(z.string().regex(/^[A-Z]{2}$/, 'must be an ISO 3166-1 alpha-2 code'))
    .min(1)
    .max(10),
  byRegion: z.record(regionName, regionZonesSchema),
});

/** The zones the runtime assigns to a country, or none for an unknown code. */
function zonesOfCountry(country: string): readonly string[] {
  // `getTimeZones` is in Node 24's V8 but not in the TypeScript lib this project targets.
  const locale = new Intl.Locale(`und-${country}`) as { getTimeZones?: () => string[] | undefined };
  return locale.getTimeZones?.() ?? [];
}

/** A reserved slug or claim word as a slug token (sellers design 3.5): lower-case a-z and 0-9. */
const reservedToken = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be lower-case letters, digits and single hyphens')
  .max(50);

/**
 * The reserved words of a Market (sellers design 3.5; Ali change 3): checked-in data, never
 * literals in the module. `slugs` are whole slugs never held (site routes, platform names);
 * `claimWords` are matched per token in a slug (refused) and in a store name (reviewer flag),
 * until `certification` supplies the claim group through a port (design 16.2 item 6).
 */
const reservedWordsSchema = z.strictObject({
  slugs: z
    .array(reservedToken)
    .max(500)
    .refine((list) => new Set(list).size === list.length, 'must not repeat an entry'),
  // No hyphen: a claim word is matched against one token, so a hyphenated entry could never
  // match. At least one, so a Market file cannot quietly switch the claim check off.
  claimWords: z
    .array(
      z
        .string()
        .regex(/^[a-z]+$/, 'must be lower-case letters only (no digit, no hyphen)')
        .max(50),
    )
    .min(1)
    .max(200)
    .refine((list) => new Set(list).size === list.length, 'must not repeat an entry'),
});

/**
 * The `businessIdentifier` of the `sellers` section (sellers design 4.1 and 4.2): which identifier
 * scheme the Market uses, whether a seller must give one, and the translation key of its label.
 * `scheme` names an adapter in `sellers/infrastructure/identifier-schemes/` (a file per scheme);
 * that the name is a known adapter is checked by `sellers` at start-up, not here, because the
 * platform does not know the module's adapters.
 */
const businessIdentifierSchema = z.strictObject({
  scheme: z
    .string()
    .max(32)
    .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'must be a lower-case scheme token such as "abc-no"'),
  /** Required: a Market never defaults it (design 4.1; AC 5, AC 12). */
  required: z.boolean(),
  labelKey: z.string().min(1).max(64),
});

/** The placeholder a manual register link carries exactly once (sellers design 4.1). */
const IDENTIFIER_PLACEHOLDER = '{identifier}';

/**
 * A manual register link: https, no credentials, the placeholder exactly once and only after the
 * host (so a value can never choose the host). The reviewer's page builds the link by code.
 */
function isManualLinkTemplate(template: string): boolean {
  if (template.split(IDENTIFIER_PLACEHOLDER).length !== 2) return false;
  if (!/^https:\/\/[^\s\\\p{C}]+$/u.test(template)) return false;
  try {
    const probe = 'zzidentifierzz';
    const url = new URL(template.replace(IDENTIFIER_PLACEHOLDER, probe));
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      !url.host.includes(probe)
    );
  } catch {
    return false;
  }
}

/** A legal suffix such as "pty ltd": printable text, compared after folding case. */
const legalSuffixSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[^\p{C}<>]+$/u, 'must be printable text without angle brackets');

/**
 * The `registerLookup` of the `sellers` section (sellers design 4.1, 6.5; data design 21):
 * the business register a Market checks a seller against. Required, because a Market never
 * defaults it; `adapter` is `none` for a Market with no register (AC 34), and then the other
 * values are unused but still validated, so switching the adapter on is a one-word change.
 * `adapter` names a file in `sellers/infrastructure/register-lookups/`; that the name is a known
 * adapter is checked by `sellers` at start-up, not here. The three limits are per 24 hours.
 */
const registerLookupSchema = z.strictObject({
  adapter: z
    .string()
    .max(32)
    .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'must be a lower-case adapter token such as "abr"'),
  /**
   * Whether the register is asked while no admin has set the switch on Settings > Seller sign-up
   * (Connections PR 2); off when absent. Never read while `adapter` is `none`.
   */
  enabled: z.boolean().optional(),
  /** The register's public search page, for the reviewer's manual check (design 7.7). */
  manualLinkTemplate: z
    .string()
    .max(300)
    .refine(
      isManualLinkTemplate,
      'must be an https URL with {identifier} exactly once, after the host',
    ),
  /** How old a register answer may be when a file is approved, in whole days. */
  maxResultAgeDays: z.number().int().min(1).max(365),
  /** New identifier values one account may look up per 24 hours. */
  perAccountLimit: z.number().int().min(1).max(1000),
  /** Lookups one origin (client address) may make per 24 hours. */
  perOriginLimit: z.number().int().min(1).max(10000),
  /** Lookups a whole Market may make per 24 hours (the register's quota). */
  marketDailyBudget: z.number().int().min(1).max(1000000),
  /**
   * Whether the Seller Owner is shown the name the register holds and may confirm it (ADR-0071
   * decision 3.2). Absent means no. True only once someone checked that the register is public and that
   * its terms allow it; the reviewers' lookup does not depend on it.
   */
  showRegisteredName: z.boolean().optional(),
  /** Legal suffixes dropped from business names before they are compared (design 3.4). */
  legalSuffixes: z
    .array(legalSuffixSchema)
    .max(50)
    .refine(
      (list) => new Set(list.map((suffix) => suffix.toLowerCase())).size === list.length,
      'must not repeat an entry',
    ),
});

/**
 * The limits of a store's opening hours and status (ADR-0064 decision 10). They are the Market's
 * starting values: an admin changes them in Settings > Orders > Order acceptance, within these same
 * bounds (settings/domain/definitions.ts). `daysAheadMax` has no setting and is read from here.
 */
const storeHoursLimitsSchema = z
  .strictObject({
    periodsPerDayMax: z.number().int().min(1).max(12),
    specialDaysMax: z.number().int().min(1).max(100),
    /** How far ahead a special day or a closing may lie. */
    daysAheadMax: z.number().int().min(30).max(800),
    /** The longest busy time or pause; whole hours, as the admin setting holds it. */
    pauseMaxMinutes: z.number().int().min(60).max(10_080).multipleOf(60),
    /** The extra preparation minutes a busy store may choose from, ascending. */
    busyStepsMinutes: z
      .array(z.number().int().min(5).max(240))
      .min(1)
      .max(6)
      .refine(
        (steps) => steps.every((step, i) => i === 0 || step > steps[i - 1]!),
        'must be ascending without a repeat',
      ),
    /** At least 14 days under the 60-day walk of the schedule (ADR-0064 decision 7). */
    closedDaysMax: z.number().int().min(1).max(46),
    /**
     * A closed store takes a pickup order when it opens within this many local days (decision 4).
     * At least a week: a store on the Market's week, which may hold one day, then keeps its pickup
     * outside its own closings (decision 5).
     */
    pickupDaysAheadMax: z.number().int().min(7).max(30),
  })
  .refine((limits) => limits.periodsPerDayMax * limits.specialDaysMax <= 256, {
    // The audit row of a save lists every special period, and holds at most 256.
    message: 'periodsPerDayMax times specialDaysMax must not pass 256',
    path: ['specialDaysMax'],
  });

/**
 * What a store picks its special days from (seller panel upgrade PR 1.4). `holidays` are public
 * holidays with a date an official source has published, for the stores of the named zones;
 * `occasions` are days whose date moves and is announced late, so they are names only and the
 * store gives the dates itself. A label takes the limits of a special day's name.
 */
const specialDayCalendarSchema = z
  .strictObject({
    holidays: z
      .array(
        z.strictObject({
          date: z.iso.date(),
          name: z.string().trim().min(1).max(60),
          /** Shown to the store when it picks, never to buyers. */
          note: z.string().trim().min(1).max(60).optional(),
          zones: z.array(z.string().min(1)).min(1),
        }),
      )
      .max(500),
    occasions: z.array(z.string().trim().min(1).max(60)).max(20),
  })
  .superRefine(({ holidays, occasions }, context) => {
    const seen = new Set<string>();
    holidays.forEach(({ date, zones }, index) =>
      zones.forEach((zone) => {
        if (seen.has(`${zone} ${date}`)) {
          context.addIssue({
            code: 'custom',
            message: `${zone} has two holidays on ${date}`,
            path: ['holidays', index],
          });
        }
        seen.add(`${zone} ${date}`);
      }),
    );
    if (new Set(occasions).size !== occasions.length) {
      context.addIssue({
        code: 'custom',
        message: 'occasions must not repeat',
        path: ['occasions'],
      });
    }
  });

/**
 * When reviewers answer a seller's application (ADR-0071 decision 5), on the clock of the Market.
 * The holidays are those of `specialDayCalendar` for the Market's own zone.
 */
const reviewAnswerSchema = z.strictObject({
  /** Business days, the day of submission not counted; the start of the admin setting. */
  days: z.number().int().min(1).max(10),
  /** The days of the week reviewers work, ISO numbers: 1 is Monday. */
  weekdays: z
    .array(z.number().int().min(1).max(7))
    .min(1)
    .refine((days) => new Set(days).size === days.length, 'weekdays must not repeat'),
  /** On a business day, an application sent at this time or later counts as sent the next day. */
  cutOff: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time as HH:MM'),
});

/**
 * The `sellers` section of a Market file. It starts with what slice 2 (complete details) needs;
 * later slices add the rest of design 4.1 here, each with its own readiness gate (ADR-0013).
 */
const sellersSchema = z
  .strictObject({
    address: addressFormatSchema,
    timezones: sellerTimezonesSchema,
    reservedWords: reservedWordsSchema,
    /** Required: a Market never defaults its identifier scheme (sellers slice 3). */
    businessIdentifier: businessIdentifierSchema,
    /** Required: a Market never defaults its register (sellers slice 4a; `none` is a value). */
    registerLookup: registerLookupSchema,
    /**
     * Whether a new seller starts `pending` (true) or `approved` (false) (sellers design 4.1;
     * identity design 3.3, SEL-03, AC 5). Required: a Market never defaults it. It is the seed
     * of the ADR-0026 setting `sellers.approval-required`; `identity` and `sellers` both read
     * it from here until that store lands (sellers slice 15).
     */
    approvalRequired: z.boolean(),
    /**
     * The largest minimum order a seller may set, in minor units of the Market currency
     * (sellers design 18 decision 3; cart design 6.4). Required: a Market never defaults it. This is
     * the starting value: an admin changes it in the panel (Settings, Delivery rules). The maximum here
     * is the hard limit of `modules/sellers/domain/minimum-order.ts` and of a database CHECK, the same
     * number of minor units in every Market: look at it again before a Market with another scale opens.
     */
    minimumOrderMax: z.number().int().min(1).max(1_000_000),
    /**
     * How many days the evidence files of a tax registration change are kept after the period they
     * prove has ended (ADR-0073 decision 10.4), until the law and tax rule `tax-status-evidence` (ADR-0076)
     * has a version in force. Left out: no starting value, and the files are kept. 5 to 20 years, the
     * limits of the rule.
     */
    taxEvidenceRetentionDays: z.number().int().min(1827).max(7305).optional(),
    /**
     * How long the application of a seller that was never approved is kept after its last change
     * (sellers design 8.4; ADR-0071), until the law and tax rule `seller-applications` (ADR-0076) has a
     * version in force. `unfinishedMonths`: never sent, withdrawn, or sent back for changes.
     * `rejectedMonths`: finally rejected. 1 to 84, the limits of the rule.
     * `purge` switches `sellers.purge-abandoned-files` on, which deletes them for good, and with it
     * drafting before approval (conditions: docs/modules/sellers/notes.md). Left out: no period and neither.
     */
    applicationRetention: z
      .strictObject({
        unfinishedMonths: z.number().int().min(1).max(84),
        rejectedMonths: z.number().int().min(1).max(84),
        purge: z.boolean(),
      })
      .optional(),
    /**
     * The pages the mails of the waiting list open (seller sign-up journey PR 1.4), on the storefront:
     * `listPage` confirms an address or takes it off the list (`<page>#<token>`), `signUpPage` is where
     * a seller signs up. Left out: the Market has no waiting list.
     */
    areaWaitingList: z.strictObject({ listPage: pageUrl, signUpPage: pageUrl }).optional(),
    /**
     * Whether an approved seller without a settled tax registration is closed for buying (ADR-0073
     * decision 3.4): the starting value of the law and tax rule `buying-gate` (ADR-0076), which an
     * admin changes. LEFT OUT MEANS ON: only an explicit `enforced: false` lets such a seller sell.
     * Before it is switched on, an admin settles the missing and the unsettled answers (Settings >
     * Tax settings counts them). `difference` says what a later difference with the register does to
     * a settled seller after its deadline (decision 3.8): `warn`, also when left out, or `close`.
     */
    taxRegistrationGate: z
      .strictObject({ enforced: z.boolean(), difference: z.enum(['warn', 'close']).optional() })
      .optional(),
    /** Required: a Market never defaults its limits of store hours (ADR-0064 decision 10). */
    storeHours: storeHoursLimitsSchema,
    /** Required, possibly empty: a Market without a checked calendar says so. */
    specialDayCalendar: specialDayCalendarSchema,
    /** Required: a Market never defaults the time in which it answers an application. */
    reviewAnswer: reviewAnswerSchema,
  })
  .superRefine((sellers, context) => {
    const known = new Set<string>();
    sellers.timezones.countries.forEach((country, index) => {
      const zones = zonesOfCountry(country);
      if (zones.length === 0) {
        context.addIssue({
          code: 'custom',
          message: `${country} has no time zones in the runtime zone database`,
          path: ['timezones', 'countries', index],
        });
      }
      zones.forEach((zone) => known.add(zone));
    });
    for (const [region, zones] of Object.entries(sellers.timezones.byRegion)) {
      for (const zone of zones.selectable) {
        if (!known.has(zone)) {
          context.addIssue({
            code: 'custom',
            message: `${zone} does not belong to any of timezones.countries`,
            path: ['timezones', 'byRegion', region, 'selectable'],
          });
        }
      }
    }
    sellers.specialDayCalendar.holidays.forEach(({ zones }, index) => {
      for (const zone of zones.filter((one) => !known.has(one))) {
        context.addIssue({
          code: 'custom',
          message: `${zone} does not belong to any of timezones.countries`,
          path: ['specialDayCalendar', 'holidays', index, 'zones'],
        });
      }
    });
    const regions = sellers.address.regions;
    const zoned = Object.keys(sellers.timezones.byRegion);
    const missing = regions.filter((region) => !zoned.includes(region));
    const extra = zoned.filter((region) => !regions.includes(region));
    if (missing.length > 0 || extra.length > 0) {
      context.addIssue({
        code: 'custom',
        message:
          `timezones.byRegion must name exactly the regions of address.regions ` +
          `(missing: ${missing.join(', ') || 'none'}; unknown: ${extra.join(', ') || 'none'})`,
        path: ['timezones', 'byRegion'],
      });
    }
  });

/**
 * The `inventory` section of a Market file (inventory design 8; docs/design/data/inventory.md
 * 8.3): the source limit, the default low-stock threshold, the reservation duration, the
 * default per-customer cap and the cross-account cap on unpaid holds of a low-stock item.
 */
const inventorySchema = z
  .strictObject({
    /**
     * The most sources (stock locations) one seller may have, the Default included (design 3.4;
     * AU 4). Required: a Market never defaults it. At most 4, because the re-key of a moved Offer
     * locks every stock item of up to `catalog.maxVariantsPerProduct` (AU 100) variants, in every
     * source, on both keys in one statement capped at 1,000 items (design 3.6 step 2, 4.4):
     * 100 x 4 x 2 = 800 plus held items. Raising the limit is a design change with a re-check.
     */
    maxSourcesPerSeller: z.number().int().min(1).max(4),
    /**
     * The low-stock threshold when the seller has set none (design 5.2; AU 10): "only N left" is
     * shown at or below it. Required: a Market never defaults it. 0 to 99, the range of the
     * seller's own override, because a higher value would make the exact count public (Hassan
     * finding 9).
     */
    defaultLowStockThreshold: z.number().int().min(0).max(99),
    /**
     * How long a checkout reservation holds stock, in minutes (design 4.2, 8; AU 15). Required: a
     * Market never defaults it. 1 to 240.
     */
    reservationMinutes: z.number().int().min(1).max(240),
    /**
     * The per-customer cap `D` of a line when the Offer sets no limit (design 5.1; AU 10). Required:
     * a Market never defaults it. 1 to 999, the range of `maxLineQuantity`, which also caps it.
     */
    defaultCustomerCap: z.number().int().min(1).max(999),
    /**
     * The cross-account cap of a low-stock sell unit (gap 5, option 5A; AU 50): the units held by
     * unpaid (ACTIVE) reservations of every holder reach at most this share, in percent, of the
     * stock not yet paid for. Required: a Market never defaults it. 1 to 100.
     */
    unpaidHoldSharePercent: z.number().int().min(1).max(100),
    /**
     * How long an unpaid hold counts towards that cap, in minutes from its placement (AU 5): a hold
     * waiting on 3D Secure blocks others only this long. Required. 1 to 240, and never above
     * `reservationMinutes`.
     */
    unpaidHoldCountMinutes: z.number().int().min(1).max(240),
    /**
     * The cool-down of a repeat abandoner (gap 5, option 5B; AU 3): this many abandoned holds of the
     * same sell unit by one account within `holdCoolDownHours` stop that account from holding it for
     * `holdCoolDownHours` from the last of them. Required. 1 to 20.
     */
    holdCoolDownAbandonCount: z.number().int().min(1).max(20),
    /** The window and the length of that cool-down, in hours (AU 24). Required. 1 to 48. */
    holdCoolDownHours: z.number().int().min(1).max(48),
  })
  .refine((inventory) => inventory.unpaidHoldCountMinutes <= inventory.reservationMinutes, {
    message: 'unpaidHoldCountMinutes must not exceed reservationMinutes',
    path: ['unpaidHoldCountMinutes'],
  });

/**
 * The `certification` section of a Market file (certification design 5.1, 8.6; Ali ruling
 * 2026-10-17 on ADR-0003 decision 5): the expiry warning thresholds and the renewal submit-by
 * days. Owned and checked at start-up by `certification`. No value has a default.
 */
/** The frame of a Market's mail (`platform/mail`, email standard v1.0 sections 7 and 9). */
const mailLayoutSchema = z.strictObject({
  /** Send the HTML part (multipart/alternative) beside the plain text. */
  html: z.boolean(),
  /** Where the logo PNGs are served (`<base>/logo-horizontal-fullcolour@2x.png`). */
  assetBaseUrl: pageUrl,
  /**
   * The Market's own origins (`scheme://host[:port]`) a button or footer link of the HTML part may
   * point to (Hassan, PR 1685): any other URL in a mail text is shown as plain text, never as a
   * link, so text that reaches a mail cannot become a phishing button. Must hold the origin of
   * every page the Market's mails link to (checked at start-up).
   */
  linkOrigins: z.array(z.url().max(200)).min(1).max(20),
  /**
   * Hosts of the delivery companies' tracking pages. Only the tracking button of the shipped mail may
   * point to one, or to a subdomain of it, over https; without its host the HTML part has no such
   * button and the plain text keeps the link. Absent: none.
   */
  trackingHosts: z
    .array(
      z
        .string()
        .max(100)
        .regex(
          /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/u,
          'must be a host name in lower case',
        ),
    )
    .max(20)
    .optional(),
  /** The footer's "Need help?" address. Absent: the line is left out. */
  supportEmail: z.email().max(254).optional(),
  /**
   * How the footer's company line writes the business number from Settings › Business details
   * (footer management phase 4): its name and digit groups. Absent: the number is left out.
   */
  businessNumber: z
    .strictObject({
      label: z.string().regex(/^[A-Za-z][A-Za-z .-]{0,19}$/u, 'must be a short Latin name'),
      groups: z.array(z.number().int().min(1).max(10)).min(1).max(8),
    })
    .optional(),
  /**
   * The footer's company line used only while Settings › Business details has no legal name
   * (footer management phase 4; register item FE-20261219-mail-company-line-config-drop).
   * Absent: left out.
   */
  companyLine: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}\p{Cf}<>]+$/u, 'must be plain text without control or format characters')
    .optional(),
});

const certificationSchema = z.strictObject({
  /** CERT-14 (AU [30, 14, 1]): distinct whole days, each 1 to 366, at least one. */
  expiryWarningThresholdsDays: z
    .array(z.number().int().min(1).max(366))
    .min(1)
    .max(10)
    .refine((days) => new Set(days).size === days.length, { message: 'a threshold repeats' }),
  /** Days before the expiry date by which a renewal should be submitted (AU 7); 0 to 366. */
  renewalSubmitByDays: z.number().int().min(0).max(366),
  /**
   * Whether a policy row's `SELLER_OR_MANUFACTURER` may open the manufacturer basis in this
   * Market (certification slice 14; cto ruling). Off, `evaluateClaims` reads such a row as
   * `SELLER_REQUIRED` (fail closed). AU false until the halal authority and legal agree (Q2).
   */
  manufacturerBasisEnabled: z.boolean(),
});

/**
 * The `pricing` section of a Market file (pricing design 4.6, 15; Ali A2: a value only pricing
 * reads lives in pricing's own section). `createPricingPolicy` re-validates every value at
 * start-up for every hosted Market; the shapes here only reject what cannot be a policy.
 * No value has a default.
 */
const pricingSchema = z.strictObject({
  /** The most one unit may cost, in minor units of the Market currency (brief Q10; AU 500000). */
  maxUnitPriceMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /**
   * The jump-hold threshold T = numerator / denominator, an exact fraction (ADR-0007 decision 2;
   * AU 1/2). A change of more than T against the anchor goes to review.
   */
  jumpThreshold: z
    .strictObject({
      numerator: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      denominator: z
        .number()
        .int()
        .min(1)
        .max(2 ** 31),
    })
    .refine((fraction) => fraction.numerator <= fraction.denominator, {
      message: 'the threshold must not exceed 1',
    }),
  /** Which moves the hold applies to (Q9; AU both). */
  jumpDirections: z.enum(['up', 'down', 'both']),
  /** The jump window W, an ISO 8601 duration of days, hours and minutes (Q1; AU P7D). */
  jumpWindow: z.string().regex(/^P(?!$)(?!T$)(\d{1,3}D)?(T(\d{1,4}H)?(\d{1,5}M)?)?$/u),
});

/**
 * The `catalog` section of a Market file (catalog design 7.1). It starts with what slice 4 needs;
 * later slices add the conditions, review reasons, photo limits and the rest of 7.1.
 */
const catalogSchema = z
  .strictObject({
    /**
     * The tax categories a product may carry (catalog design 4.2): a code and a label key. At
     * least one; no code repeated. The AU codes wait for the tax adviser (ADR-0007 decision 5).
     */
    taxCategories: z
      .array(
        z.strictObject({
          code: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
          labelKey: z.string().min(1).max(100),
        }),
      )
      .min(1)
      .max(20),
    /**
     * Which changes to a published product go to review (catalog design 4.3). Every flag is
     * required: a Market never defaults one. `anyImage` must be `true`: an added or
     * replaced image always goes to review (Hassan H1), so the file cannot claim otherwise.
     */
    sensitiveChanges: z.strictObject({
      platformCategories: z.boolean(),
      taxCategory: z.boolean(),
      name: z.boolean(),
      primaryImage: z.boolean(),
      anyImage: z.literal(true),
      variantRemoved: z.boolean(),
      /** A GTIN set, changed or cleared on an already published variant (variants V4). */
      gtinChanged: z.boolean(),
      /** A second variant axis added to a published product (variants V9b). */
      axisAdded: z.boolean(),
    }),
    /**
     * The most non-retired variants one product may hold (catalog design 2.1; AU 100). Bounded
     * above because the re-key of a moved Offer locks that many variants in every source
     * (inventory design 3.6): 100 x 4 x 2 = 800 stays under the 1,000-item cap with held items.
     */
    maxVariantsPerProduct: z.number().int().min(1).max(100),
    /**
     * The deepest level of the platform category tree (categories plan v7, Q1): 4 levels are
     * department, group, category and subcategory; products sit on levels 3 and 4, so a Market
     * that allows fewer than 3 cannot hold products. Required, no default; a value outside 3 to 4
     * stops the start-up with the rest of the Market file. The editor reads it, never a literal.
     */
    maxCategoryDepth: z.number().int().min(3).max(4),
    /**
     * The most certification tags one move, merge or archive of platform categories may mark
     * `rechecking` in its unit (catalog design 4.6, Q-K4; categories C4a; AU 50,000, about 8 s in
     * Mojtaba's estimate). Above it the change is refused with `category.impact-too-large` and the
     * admin moves the subcategories in parts. Required, no default.
     */
    maxCategoryChangeTags: z.number().int().min(1).max(200_000),
    /**
     * The most data rows one category tree import file may hold (categories C7a; AU 2,000). Never
     * above the platform import ceiling of 5,000 rows. Required, no default.
     */
    maxCategoryImportRows: z.number().int().min(1).max(5000),
    /**
     * The largest category tree import file in bytes (categories C7a; AU 5 MiB). Never above the
     * platform import ceiling of 10 MiB. Required, no default.
     */
    maxCategoryImportBytes: z
      .number()
      .int()
      .min(1024)
      .max(10 * 1024 * 1024),
    /**
     * The most category proposals one seller may have waiting (categories C9a; CAT-54; AU 5).
     * Exact: proposals of one seller run one after the other under the seller's shelf lock.
     * Optional: a Market without it uses the catalog default of 5.
     */
    maxPendingCategoryProposals: z.number().int().min(1).max(50).optional(),
    /**
     * The most products a seller may prepare as drafts before its application is approved (ADR-0071
     * decision 2, point 5; AU 20). Exact: creates of one seller run one after the other under a lock
     * of their own. Approval ends the limit. Optional: a Market without it lets a seller that is not
     * approved prepare none (fail closed).
     */
    maxProductsBeforeApproval: z.number().int().min(0).max(50).optional(),
    /**
     * The most variant (option) attributes one product may vary on (attributes plan A2; AU 2). A
     * configurable product whose feature set marks more option attributes is refused by the
     * product type's variant check. Required: a Market never defaults it.
     */
    maxVariantAttributes: z.number().int().min(1).max(5),
    /**
     * The units a number-with-unit attribute may offer in this Market (attributes A3, plan
     * decision ت۱): a code the platform knows (shared-kernel MEASURE_UNITS) and its label per
     * locale. Not editable by an administrator. Required: a Market never defaults it. The base
     * units (g, ml, mm, count) are the stored form, so the Market must offer each of them.
     */
    units: z
      .array(
        z.strictObject({
          code: z.string().refine((code) => measureUnit(code) !== undefined, {
            message: 'not a unit the platform knows',
          }),
          labels: z
            .record(locale, z.string().min(1).max(20))
            .refine((labels) => Object.keys(labels).length > 0, { message: 'a label is required' }),
        }),
      )
      .min(1)
      .max(MEASURE_UNITS.length),
    /**
     * Whether a new product revision waits for review (true) or publishes at once when the
     * change is minor (false) (catalog design 4.2 row 1). The interim home of the ADR-0026
     * setting `catalog.approval-required` until that store lands (catalog slice 10).
     */
    approvalRequired: z.boolean(),
    /**
     * The product types this Market offers (catalog design 3.1 rule 4, 7.1): a registered type
     * not listed here is refused at product creation. At least one; no code repeated.
     */
    productTypes: z
      .array(z.string().regex(/^[a-z][a-z0-9-]{1,31}$/))
      .min(1)
      .max(20),
    /** The attribute family a new product starts in (catalog design 4.1): a seeded family code. */
    defaultFamily: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    /**
     * The condition codes an Offer may carry (catalog design 7.1). At least one; no code repeated.
     * A code is a vocabulary code, shown through its label key by the panels.
     */
    conditions: z
      .array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
      .min(1)
      .max(20),
    /**
     * Whether a seller may create an Offer on a PLATFORM product (OFR-03). The interim home of
     * the ADR-0026 setting `catalog.sell-from-catalogue` until that store lands (catalog slice
     * 10): a Market must say so, none defaults it.
     */
    sellFromCatalogue: z.boolean(),
    /**
     * Whether a seller may create a new SELLER product (OFR-01); the interim home of the ADR-0026
     * setting `catalog.seller-can-create-product`. A Market must say so, none defaults it.
     */
    sellerCanCreateProduct: z.boolean(),
  })
  .superRefine((catalog, context) => {
    if (new Set(catalog.productTypes).size !== catalog.productTypes.length) {
      context.addIssue({
        code: 'custom',
        path: ['productTypes'],
        message: 'a product type must not repeat',
      });
    }
    if (new Set(catalog.conditions).size !== catalog.conditions.length) {
      context.addIssue({
        code: 'custom',
        path: ['conditions'],
        message: 'a condition code must not repeat',
      });
    }
    const unitCodes = catalog.units.map((unit) => unit.code);
    if (new Set(unitCodes).size !== unitCodes.length) {
      context.addIssue({ code: 'custom', path: ['units'], message: 'a unit must not repeat' });
    }
    for (const base of Object.values(MEASURE_BASE_UNITS)) {
      if (!unitCodes.includes(base)) {
        context.addIssue({
          code: 'custom',
          path: ['units'],
          message: `the base unit ${base} must be offered`,
        });
      }
    }
    const seen = new Set<string>();
    catalog.taxCategories.forEach((category, index) => {
      if (seen.has(category.code)) {
        context.addIssue({
          code: 'custom',
          path: ['taxCategories', index, 'code'],
          message: 'a tax category code must not repeat',
        });
      }
      seen.add(category.code);
    });
  });

/**
 * The `shipping` section (SHP-02/03, the `real_time_delivery` FulfillmentStrategy).
 * `realTimeCarrier`: the Market's real-time carrier; only `mondapac-drive` exists. `displayName`
 * is what the customer and the seller see as the carrier; `baseUrl` the carrier API (https, http
 * only for a loopback host); `serviceAreas` the ServiceArea codes it serves, the seed of the ServiceArea store only
 * (ADR-0060 phase 5; the store's list is read): a seller order goes to
 * the carrier only when both its pickup and its drop-off fall in one of them. `parcel` is the
 * weight, size and temperature of goods that do not say theirs. `timeoutMs`,
 * `maxAttempts`, `backoffMs` and `circuitBreaker` shape the HTTP client. The API key and the
 * webhook secret are not here: they are server secrets (MONDAPAC_DRIVE_API_KEY and
 * MONDAPAC_DRIVE_WEBHOOK_SECRET); without both the carrier is off.
 */
/**
 * The longest one carrier call may take, every attempt and backoff included: it runs inside an
 * event handler, which has HANDLER_BUDGET_MS (20 s) for its units and its external calls.
 */
export const MAX_CARRIER_CALL_MS = 6000;

/** The worst time of one carrier call: every attempt timing out, with every backoff between. */
export const carrierCallBudgetMs = (carrier: {
  readonly timeoutMs: number;
  readonly maxAttempts: number;
  readonly backoffMs: number;
}): number =>
  carrier.timeoutMs * carrier.maxAttempts +
  carrier.backoffMs * (2 ** (carrier.maxAttempts - 1) - 1);

/**
 * One fleet of the `shipping.fleets` section (delivery models, package 3): what the fleet
 * declares it can carry in this Market. Absent, or `enabled: false`: the fleet is OFF there.
 * `serviceAreas` are the city ServiceArea codes where BOTH ends of a trip must fall, as the seed of
 * the ServiceArea store only (ADR-0060 decision 8, phase 5: once seeded, the admin area page
 * chooses each area's fleets and `shipping` reads them from the store);
 * `outsideCityAreasOnly` instead serves drop-offs in no city area (Australia Post). `settings`
 * holds the adapter's own non-secret values (endpoint, timeouts); the adapter validates them.
 * Secrets are never here. `fake_test` is for tests and development and is not listed by a
 * production Market.
 */
const fleetSchema = z
  .strictObject({
    enabled: z.boolean().default(true),
    displayName: z
      .string()
      .regex(/^[\p{L}\p{N}][\p{L}\p{N} .&'-]{0,59}$/u, 'must be 1 to 60 letters, digits or spaces')
      .optional(),
    serviceAreas: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u))
      .max(50)
      .refine((codes) => new Set(codes).size === codes.length, 'an area must not repeat')
      .default([]),
    outsideCityAreasOnly: z.boolean().default(false),
    methods: z
      .array(z.enum(['instant', 'same_day', 'scheduled']))
      .min(1)
      .refine((items) => new Set(items).size === items.length, 'a method must not repeat'),
    temperatures: z
      .array(z.enum(STORAGE_TEMPERATURES))
      .min(1)
      .refine((items) => new Set(items).size === items.length, 'a temperature must not repeat'),
    maxItemWeightGrams: z.number().int().min(1).max(1_000_000).nullable().default(null),
    maxItems: z.number().int().min(1).max(10_000).nullable().default(null),
    maxOrderValueMinor: z.number().int().min(1).max(1_000_000_000_000).nullable().default(null),
    prohibitedClasses: z
      .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/u))
      .max(50)
      .default([]),
    settings: z
      .record(z.string().min(1).max(64), z.union([z.string(), z.number(), z.boolean()]))
      .optional(),
  })
  .refine(
    (fleet) => fleet.outsideCityAreasOnly || fleet.serviceAreas.length > 0,
    'a fleet needs serviceAreas, or outsideCityAreasOnly',
  );

/**
 * The AI Gateway's routing values of the Market (docs/design/domain/platform-ai.md section 6;
 * ADR-0052 decision 4), code until the gateway settings move to `settings` (G4) and INTL-53 adds
 * `Market.data_residency_requirement`. Absent: no route meets the Market's residency, so AI is off.
 */
const aiRoutingSchema = z
  .strictObject({
    /**
     * The residency value (ADR-0052 decision 4): `in-market-region` allows a route whose processing
     * region is one of `regions`; `none` expresses no condition and keeps AI off until an ADR
     * records the Market's value.
     */
    dataResidency: z.enum(['in-market-region', 'none']),
    /** The processing regions that are in the Market (for AU, Sydney and Melbourne). */
    regions: z
      .array(z.string().regex(/^[a-z]{2}(?:-[a-z]+)+-\d$/))
      .max(10)
      .default([]),
  })
  .refine((routing) => routing.dataResidency === 'none' || routing.regions.length > 0, {
    message: 'in-market-region needs at least one region',
    path: ['regions'],
  });

const shippingSchema = z.strictObject({
  /**
   * The region (state) of each postcode, as ranges per region code (dashboards v2, phase 1): how
   * shipping tells reporting the state of a drop-off or of a seller's pickup without the postcode
   * leaving shipping. Absent: every state is unknown. See `postcode-regions.ts`.
   */
  postcodeRegions: postcodeRegionsSchema.optional(),
  /**
   * The most the platform absorbs, in minor units of the Market currency, when the router books a
   * different fleet than the one the buyer was quoted and charged, and that fleet costs more
   * (delivery models, package 5). The buyer is never charged more after payment; a difference above
   * this cap is recorded for an admin. Absent: 0, so every difference alerts. AU: 1000 (A$10.00).
   */
  fleetFallbackAbsorbCapMinor: z.number().int().min(0).max(5_000).optional(),
  /**
   * Minutes without any news from a fleet about an active booking before the admin Fleet board
   * counts it as "No update" (Fulfilment phase 5). Absent: 30.
   */
  fleetNoUpdateMinutes: z.number().int().min(5).max(1440).optional(),
  /**
   * The fleets of the Market, by fleet code. When absent, the legacy `realTimeCarrier` below
   * declares Mondapac Drive alone (every method, its service areas, its parcel temperature).
   */
  fleets: z
    .partialRecord(
      z.enum(['mondapac_drive', 'uber_direct', 'zoom2u', 'doordash_drive', 'auspost', 'fake_test']),
      fleetSchema,
    )
    .optional(),
  realTimeCarrier: z
    .strictObject({
      /** The Market switch; saving the carrier's keys never moves it. */
      enabled: z.boolean(),
      carrier: z.enum(['mondapac-drive']),
      displayName: z
        .string()
        .regex(
          /^[\p{L}\p{N}][\p{L}\p{N} .&'-]{0,59}$/u,
          'must be 1 to 60 letters, digits or spaces',
        ),
      baseUrl: pageUrl,
      serviceAreas: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u))
        .min(1)
        .max(50)
        .refine((codes) => new Set(codes).size === codes.length, 'an area must not repeat'),
      parcel: z.strictObject({
        weightGrams: z.number().int().min(1).max(100_000),
        volumeLitres: z.number().int().min(1).max(1000),
        temperature: z.enum(STORAGE_TEMPERATURES),
      }),
      /** The temperatures the carrier carries at; absent: only the one of `parcel`. */
      temperatures: z
        .array(z.enum(STORAGE_TEMPERATURES))
        .min(1)
        .refine((all) => new Set(all).size === all.length, 'a temperature must not repeat')
        .optional(),
      mode: z.enum(['on_demand', 'scheduled']),
      timeoutMs: z.number().int().min(500).max(15_000),
      maxAttempts: z.number().int().min(1).max(5),
      backoffMs: z.number().int().min(0).max(5000),
      circuitBreaker: z.strictObject({
        failureThreshold: z.number().int().min(1).max(50),
        cooldownSeconds: z.number().int().min(1).max(600),
      }),
      /**
       * The range a live quote must fall in, in minor units of the Market's currency, to be
       * charged at checkout (Hassan, SHP-02/03): a fleet quote outside it is never charged, and that fleet is not offered.
       */
      quoteBounds: z.strictObject({
        minMinor: z.number().int().min(1).max(5_000),
        maxMinor: z.number().int().min(1).max(50_000),
      }),
    })
    .refine(
      (carrier) => carrier.quoteBounds.minMinor <= carrier.quoteBounds.maxMinor,
      'quoteBounds.minMinor must not exceed maxMinor',
    )
    .refine(
      (carrier) => carrierCallBudgetMs(carrier) <= MAX_CARRIER_CALL_MS,
      `timeoutMs × maxAttempts plus the backoffs must fit in ${MAX_CARRIER_CALL_MS} ms`,
    )
    .refine((carrier) => {
      const url = new URL(carrier.baseUrl);
      return url.search === '' && url.hash === '';
    }, 'baseUrl must have no query or fragment')
    .optional(),
  /**
   * Uber Direct, an external fleet adapter (Phase 6 package 5b). `enabled` is the Market switch:
   * an absent section or `false` leaves it off (nothing is sent), and so does any missing
   * credential (UBER_DIRECT_CUSTOMER_ID, UBER_DIRECT_CLIENT_ID, UBER_DIRECT_CLIENT_SECRET: server
   * secrets, never here). The API hosts are fixed in the adapter, not settable. `serviceAreas`
   * and `modes` say what the fleet serves (`on_demand` offers the instant and same-day methods,
   * `scheduled` the buyer's window); `temperatures` what it keeps. `limits` are the fleet's caps (the order value is in the Market's default
   * currency, in minor units) and `prohibitedClasses` the kinds of goods it refuses. The rest
   * shapes the HTTP client like `realTimeCarrier`'s.
   */
  uberDirect: z
    .strictObject({
      enabled: z.boolean(),
      serviceAreas: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u))
        .min(1)
        .max(50)
        .refine((codes) => new Set(codes).size === codes.length, 'an area must not repeat'),
      modes: z
        .array(z.enum(['on_demand', 'scheduled']))
        .min(1)
        .refine((modes) => new Set(modes).size === modes.length, 'a mode must not repeat'),
      temperatures: z
        .array(z.enum(STORAGE_TEMPERATURES))
        .min(1)
        .refine((items) => new Set(items).size === items.length, 'a temperature must not repeat'),
      limits: z.strictObject({
        maxItemWeightGrams: z.number().int().min(1).max(100_000),
        maxItems: z.number().int().min(1).max(100),
        maxOrderValueMinor: z.number().int().min(1).max(100_000),
      }),
      prohibitedClasses: z
        .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/u))
        .max(50)
        .refine((classes) => new Set(classes).size === classes.length, 'a class must not repeat'),
      timeoutMs: z.number().int().min(500).max(15_000),
      maxAttempts: z.number().int().min(1).max(5),
      backoffMs: z.number().int().min(0).max(5000),
      circuitBreaker: z.strictObject({
        failureThreshold: z.number().int().min(1).max(50),
        cooldownSeconds: z.number().int().min(1).max(600),
      }),
    })
    .refine(
      (fleet) => carrierCallBudgetMs(fleet) <= MAX_CARRIER_CALL_MS,
      `timeoutMs × maxAttempts plus the backoffs must fit in ${MAX_CARRIER_CALL_MS} ms`,
    )
    .optional(),
  /**
   * Zoom2u, an external fleet adapter (Phase 6 package 5c). `enabled` is the Market switch: an
   * absent section or `false` leaves it off (nothing is sent), and so does a missing
   * ZOOM2U_API_KEY (a server secret, never here). The API hosts are fixed in the adapter;
   * `environment` picks which set it uses. `serviceAreas` and `modes` say what the fleet serves
   * (`on_demand` offers the instant method on the `instantSpeed` service, `VIP` or `3 hour`, and
   * the same-day method on `Same day`; `scheduled` the buyer's window, whose start is the pickup
   * time); `supportsWindow` says whether it may be offered for a window. `temperatures` what it
   * keeps. `limits` are the fleet's caps (the order value is in the Market's default currency, in
   * minor units) and `prohibitedClasses` the kinds of goods it refuses. The rest shapes the HTTP
   * client like `realTimeCarrier`'s (a booking is never retried: Zoom2u has no idempotency key).
   */
  zoom2u: z
    .strictObject({
      enabled: z.boolean(),
      environment: z.enum(['sandbox', 'production']),
      serviceAreas: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u))
        .min(1)
        .max(50)
        .refine((codes) => new Set(codes).size === codes.length, 'an area must not repeat'),
      modes: z
        .array(z.enum(['on_demand', 'scheduled']))
        .min(1)
        .refine((modes) => new Set(modes).size === modes.length, 'a mode must not repeat'),
      /** The Zoom2u service for the instant method: `VIP` (fastest) or `3 hour`. */
      instantSpeed: z.enum(['VIP', '3 hour']),
      /** True when a scheduled trip may carry the buyer's window (its start is the pickup time). */
      supportsWindow: z.boolean(),
      temperatures: z
        .array(z.enum(STORAGE_TEMPERATURES))
        .min(1)
        .refine((items) => new Set(items).size === items.length, 'a temperature must not repeat'),
      limits: z.strictObject({
        maxItemWeightGrams: z.number().int().min(1).max(100_000),
        maxItems: z.number().int().min(1).max(100),
        maxOrderValueMinor: z.number().int().min(1).max(100_000),
      }),
      prohibitedClasses: z
        .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/u))
        .max(50)
        .refine((classes) => new Set(classes).size === classes.length, 'a class must not repeat'),
      timeoutMs: z.number().int().min(500).max(15_000),
      maxAttempts: z.number().int().min(1).max(5),
      backoffMs: z.number().int().min(0).max(5000),
      circuitBreaker: z.strictObject({
        failureThreshold: z.number().int().min(1).max(50),
        cooldownSeconds: z.number().int().min(1).max(600),
      }),
    })
    .refine(
      (fleet) => carrierCallBudgetMs(fleet) <= MAX_CARRIER_CALL_MS,
      `timeoutMs × maxAttempts plus the backoffs must fit in ${MAX_CARRIER_CALL_MS} ms`,
    )
    .optional(),
  /**
   * DoorDash Drive, an external fleet adapter. `enabled` is the Market switch: an absent section or
   * `false` leaves it off (nothing is sent), and so does any missing credential
   * (DOORDASH_DEVELOPER_ID, DOORDASH_KEY_ID, DOORDASH_SIGNING_SECRET: server secrets, never here).
   * The API host is fixed in the adapter. `serviceAreas` and `modes` say what the fleet serves
   * (`on_demand` offers the instant and same-day methods, `scheduled` the buyer's window);
   * `temperatures` what it keeps. `limits` are the fleet's caps (the order value is in the Market's
   * default currency, in minor units) and `prohibitedClasses` the kinds of goods it refuses. The
   * rest shapes the HTTP client like `realTimeCarrier`'s.
   */
  doordashDrive: z
    .strictObject({
      enabled: z.boolean(),
      serviceAreas: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u))
        .min(1)
        .max(50)
        .refine((codes) => new Set(codes).size === codes.length, 'an area must not repeat'),
      modes: z
        .array(z.enum(['on_demand', 'scheduled']))
        .min(1)
        .refine((modes) => new Set(modes).size === modes.length, 'a mode must not repeat'),
      temperatures: z
        .array(z.enum(STORAGE_TEMPERATURES))
        .min(1)
        .refine((items) => new Set(items).size === items.length, 'a temperature must not repeat'),
      limits: z.strictObject({
        maxItemWeightGrams: z.number().int().min(1).max(100_000),
        maxItems: z.number().int().min(1).max(100),
        maxOrderValueMinor: z.number().int().min(1).max(100_000),
      }),
      prohibitedClasses: z
        .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/u))
        .max(50)
        .refine((classes) => new Set(classes).size === classes.length, 'a class must not repeat'),
      timeoutMs: z.number().int().min(500).max(15_000),
      maxAttempts: z.number().int().min(1).max(5),
      backoffMs: z.number().int().min(0).max(5000),
      circuitBreaker: z.strictObject({
        failureThreshold: z.number().int().min(1).max(50),
        cooldownSeconds: z.number().int().min(1).max(600),
      }),
    })
    .refine(
      (fleet) => carrierCallBudgetMs(fleet) <= MAX_CARRIER_CALL_MS,
      `timeoutMs × maxAttempts plus the backoffs must fit in ${MAX_CARRIER_CALL_MS} ms`,
    )
    .optional(),
  /**
   * Australia Post (MyPost Business, Shipping and Tracking API), an external fleet adapter
   * (Phase 6 package 5d) for scheduled, multi-day parcels to addresses outside the city fleets'
   * service areas. `enabled` is the Market switch: an absent section or `false` leaves it off
   * (nothing is sent), and so does a missing API key, password or account number (server
   * secrets, never here). The API hosts are fixed in the adapter; `environment` picks the
   * production or the testbed host. `outsideCityAreasOnly` true: the router offers it every
   * address outside the city areas, and `serviceAreas` is not read (absent; ADR-0060 decision 8).
   * False: it is a city fleet like the others, and `serviceAreas` only seeds its areas. `productId` is the Australia Post product (service) code the Market ships with.
   * `limits` are the fleet's caps (the order value is in the Market's default currency, in minor
   * units) and `prohibitedClasses` the kinds of goods it refuses (perishable, chilled and frozen
   * goods among them: the adapter also refuses any parcel that is not ambient). The rest shapes
   * the HTTP client like `realTimeCarrier`'s (a shipment is never created twice: no idempotency
   * key is documented, so a create is not retried).
   */
  auspost: z
    .strictObject({
      enabled: z.boolean(),
      environment: z.enum(['testbed', 'production']),
      outsideCityAreasOnly: z.boolean(),
      serviceAreas: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u))
        .max(50)
        .refine((codes) => new Set(codes).size === codes.length, 'an area must not repeat')
        .default([]),
      modes: z
        .array(z.enum(['scheduled']))
        .min(1)
        .refine((modes) => new Set(modes).size === modes.length, 'a mode must not repeat'),
      productId: z.string().regex(/^[A-Za-z0-9_-]{1,20}$/u),
      limits: z.strictObject({
        maxItemWeightGrams: z.number().int().min(1).max(100_000),
        maxItems: z.number().int().min(1).max(100),
        maxOrderValueMinor: z.number().int().min(1).max(500_000),
      }),
      prohibitedClasses: z
        .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/u))
        .max(50)
        .refine((classes) => new Set(classes).size === classes.length, 'a class must not repeat'),
      timeoutMs: z.number().int().min(500).max(15_000),
      maxAttempts: z.number().int().min(1).max(5),
      backoffMs: z.number().int().min(0).max(5000),
      circuitBreaker: z.strictObject({
        failureThreshold: z.number().int().min(1).max(50),
        cooldownSeconds: z.number().int().min(1).max(600),
      }),
    })
    .refine(
      (fleet) => carrierCallBudgetMs(fleet) <= MAX_CARRIER_CALL_MS,
      `timeoutMs × maxAttempts plus the backoffs must fit in ${MAX_CARRIER_CALL_MS} ms`,
    )
    .optional(),
});

const marketSchema = z
  .strictObject({
    code: marketCode,
    status: z.enum(['planned', 'soft_launch', 'active', 'suspended']),
    defaultLocale: locale,
    supportedLocales: z.array(locale).min(1),
    defaultCurrency: currency,
    settlementCurrency: currency,
    /**
     * The Market's price display convention (ADR-0007 decision 4): true when prices are entered
     * and shown tax-inclusive (AU). Read by pricing, cart, tax, storefront and invoices, so it is
     * platform configuration (pricing design 4.5; Ali A2). Required: a Market never defaults it.
     */
    pricesIncludeTax: z.boolean(),
    /**
     * The most units of one Offer in a cart line, and the ceiling of an Offer's per-customer
     * cap (inventory design 3.3, cart design 4; AU 99; Ali A2). Required, whole, 1 to 999.
     */
    maxLineQuantity: z.number().int().min(1).max(999),
    /** Fallback only (ADR-0005): sellers, locations and addresses carry their own zone. */
    timezone: z.string().refine((value) => TIME_ZONES.has(value), 'must be an IANA time zone'),
    requestLimits: requestLimitsSchema,
    /**
     * Payments settings (Phase 5 package 3). `connectedAccountCountry`: the ISO 3166 country a
     * seller's connected account is created in. Without it a Market cannot connect payout accounts
     * (fail closed). `bankChangeCoolingOffHours`: the waiting period after a seller's payout bank
     * account changes (VER-10); the code clamps it to 24 h to 14 d and takes 14 d when it is
     * missing. `payoutSchedule`: the Stripe payout schedule outside that period; required, so the
     * payout pause can never be silently off for a Market that connects accounts. Transfers to
     * sellers (package 6c), all required and with no core default: `maxTransferAmount` (the most
     * one transfer may be; HP-9), `dailyTransferAlertThreshold` (the day's executed total above
     * which payments alerts), both in minor units of the Market's own currency (load fails for
     * another), and `transferSendLeaseSeconds` (how long a send is in flight before a lookup may
     * decide it was not made; 30 to 900, and shorter than commission-payouts' send timeout).
     */
    payments: z
      .strictObject({
        connectedAccountCountry: z.string().regex(/^[A-Z]{2}$/),
        bankChangeCoolingOffHours: z.number().optional(),
        payoutSchedule: z.enum(['daily']),
        maxTransferAmount: transferAmountSchema,
        dailyTransferAlertThreshold: transferAmountSchema,
        transferSendLeaseSeconds: z.number().int().min(30).max(900),
      })
      .optional(),
    /**
     * Commission settings (Phase 5 package 5), owned by commission-payouts. `defaultRateBps` and
     * `exclusiveCustomer` are only the FIRST values (ADR-0077): once an admin changed one, the dated
     * versions in the database hold and an edit here has no effect on it. `defaultRateBps`: the
     * Market's commission rate in basis points (AU 1500 = 15 %), 0 to 3000; an admin may set a
     * separate rate per seller. `provisionalTaxRateBps`: the tax rate taken out of a tax-inclusive
     * line before commission (AU GST 1000) until the tax module gives each line's tax. Without
     * this section the Market has no commission rate and checkout fails closed.
     * `payoutTerms` (package 6b): the Market's payout terms; every field is required, there is no
     * core default, and a Market without them has no payout terms (fail closed).
     * `exclusiveCustomer` (customers phase 4b): the lower commission on a seller's lines bought by
     * its exclusive customer (one who joined through its invite link): the rate in force is cut by
     * `reductionBps` of itself (AU 5000 = half), never below `floorBps` (AU 300 = 3 %) and never
     * above the rate in force, for `months` after the customer joined (AU 12). Without it there is
     * no lower commission.
     * `sellerDisputeLeadDays` (seller panel upgrade 0.4; the first value of an admin's setting,
     * ADR-0077): the deadline a seller is given on a
     * payment dispute is this many whole days before the bank's own date (AU 3), 1 to 14, so it
     * is never the bank's date.
     */
    commissionPayouts: z
      .strictObject({
        defaultRateBps: z.number().int().min(0).max(3000),
        provisionalTaxRateBps: z.number().int().min(0).max(5000),
        sellerDisputeLeadDays: z.number().int().min(1).max(14),
        payoutTerms: payoutTermsSchema.optional(),
        exclusiveCustomer: z
          .strictObject({
            reductionBps: z.number().int().min(1).max(10000),
            floorBps: z.number().int().min(0).max(3000),
            months: z.number().int().min(1).max(60),
          })
          .optional(),
      })
      .optional(),
    /**
     * Wallet settings (customer wallet package 1), owned by `wallet`; store credit issued by the
     * platform. Amounts are minor units of the Market currency. `balanceCapMinor`: the most one
     * customer wallet may hold (available plus held); a grant over it is refused (AU 50000 =
     * 500.00). `promoExpiryMonths`: promo credit expires this many calendar months after the grant
     * (12); refund credit never expires. `adminIssueCapMinor` and `adminDailyCapMinor`: the most
     * one admin issue may be (AU 5000 = 50.00) and the most one admin may issue per day without a
     * second approval (AU 50000); read from package 2. `adminRequestExpiryDays`: an admin credit
     * request above either cap that no second admin decided expires after this many calendar days
     * in the Market's time zone (AU 7). `expiringSoonDays`: promo credit expiring
     * within this many days is shown as expiring soon. These six and `confirmAboveMinor` are the
     * starting values: an admin changes them in the panel (Settings, Customer wallet), and from the
     * first change of a value on, the file is not read for it. The maximums here are the hard
     * limits of `modules/wallet/domain/wallet-limits.ts`, so a file cannot pass them either.
     * Without this section the Market has no wallet settings and the wallet fails closed. Whether
     * the wallet is on is not config: an admin sets it at runtime (`wallet.market_settings`), off
     * by default.
     * `spendAtCheckout`: paying with store credit (marketing 3.1). `minimumCardMinor`: when the
     * credit does not cover the whole order, the card pays at least this much, because the payment
     * provider refuses a smaller charge (AU 50). `confirmAboveMinor`: credit above this much within 24
     * hours needs a recent confirmation of the buyer (AU 20000). Absent means off. `enabled: true`
     * needs `identity.creditConfirmation` switched on, and is refused at start-up until
     * everything is deployed and tried in full with Stripe in test mode. That try runs on a branch
     * that lifts the refusal; the pull request that switches a Market on removes it.
     */
    wallet: z
      .strictObject({
        balanceCapMinor: z.number().int().min(1).max(200_000),
        promoExpiryMonths: z.number().int().min(3).max(60),
        adminIssueCapMinor: z.number().int().min(1).max(50_000),
        adminDailyCapMinor: z.number().int().min(1).max(200_000),
        adminRequestExpiryDays: z.number().int().min(1).max(30),
        expiringSoonDays: z.number().int().min(1).max(90),
        spendAtCheckout: z
          .strictObject({
            enabled: z.boolean().refine((enabled) => !enabled, {
              message:
                'Store credit at checkout cannot be switched on before a full try with Stripe in test mode',
            }),
            minimumCardMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
            confirmAboveMinor: z.number().int().min(1).max(100_000),
          })
          .optional(),
      })
      .optional(),
    /**
     * Reviews settings (buyer reviews and ratings package 1), owned by `reviews`. All values are
     * Market config, never constants. `reviewWindowDays`: a buyer may review a product or rate a
     * seller order this many days after the seller order's delivery (AU 60). `editWindowDays`:
     * a product review may be edited this many days after it was first submitted (AU 30); the
     * author may delete it any time. `sellerRatingMinCount`: rated seller orders needed before a
     * seller's summary is meant to be shown (AU 10; the answer carries the count, the web
     * decides). `maxSubmissionsPerAccountPerDay`: product reviews plus seller ratings one account
     * may write in 24 hours. `titleMaxLength` and `bodyMaxLength`: in characters (AU 120, 2000).
     * `pageSize`: reviews per public page (AU 10). `autoChecks`: `blockedTerms` is the Market's
     * profanity list (matched as whole words, case-insensitive); `repeatedCharRun` is the length
     * of one character repeated that counts as spam; `repeatedWordMinTokens` and
     * `repeatedWordShareBps` flag a text of at least that many words of which one word makes up
     * at least that share (basis points). A hit never refuses the review: it is held for a
     * human. These are the initial values: since reviews v2 phase 0 an admin changes the windows,
     * lengths, daily limit, repeated-text thresholds and reply limits as live Market settings
     * (settings module, `reviews-*` codes), within the bounds of their definitions. Whether reviews
     * are on is not config either: the live setting `reviews-status`, off by default. Without this
     * section reviews are unavailable (fail closed).
     */
    reviews: z
      .strictObject({
        reviewWindowDays: z.number().int().min(1).max(365),
        editWindowDays: z.number().int().min(0).max(365),
        sellerRatingMinCount: z.number().int().min(1).max(1000),
        maxSubmissionsPerAccountPerDay: z.number().int().min(1).max(200),
        titleMaxLength: z.number().int().min(1).max(200),
        bodyMaxLength: z.number().int().min(1).max(5000),
        pageSize: z.number().int().min(1).max(50),
        /**
         * Seller replies (package 4): a seller may edit its reply this many days after writing it
         * (default 7), and a reply is at most `replyMaxLength` characters (default 2000).
         */
        replyEditWindowDays: z.number().int().min(0).max(365).default(7),
        replyMaxLength: z.number().int().min(1).max(2000).default(2000),
        /**
         * How often the job recomputes the rating summaries from the source rows (minutes, default
         * 1440, daily). The write path refreshes a product summary at once; a SELLER summary is
         * written only by this job, so that several ratings land in one change and a poller cannot
         * read a single rating from it.
         */
        summaryRebuildMinutes: z.number().int().min(5).max(1440).default(1440),
        /**
         * The most "this review was helpful" votes one account may cast in 24 hours (package 5,
         * default 200). A soft limit, like the daily limit of reviews; removing a vote never counts.
         */
        maxHelpfulVotesPerAccountPerDay: z.number().int().min(1).max(1000).default(200),
        /**
         * The words that say a product made someone sick, in the languages buyers write (whole words
         * or phrases, matched like `blockedTerms`). A store's report that this is not true hides
         * only a review that holds one. None: no review is hidden that way.
         */
        illnessTerms: z.array(z.string().trim().min(2).max(64)).max(500).default([]),
        /**
         * How many reviews the disputes of one store may hide in 24 hours, so that a store cannot
         * empty its page in a minute; a dispute beyond it is an ordinary report.
         */
        maxDisputedHoldsPerSellerPerDay: z.number().int().min(1).max(100).default(5),
        autoChecks: z.strictObject({
          blockedTerms: z.array(z.string().trim().min(2).max(64)).max(1000),
          repeatedCharRun: z.number().int().min(4).max(100),
          repeatedWordMinTokens: z.number().int().min(3).max(100),
          repeatedWordShareBps: z.number().int().min(5000).max(10000),
        }),
      })
      .optional(),
    /**
     * The content filter (owner decision, 6 Nov 2026), owned by the platform. `blockedTerms`: words
     * and phrases (any language of the Market, matched as whole words, case-insensitive, Persian
     * and Arabic letter variants unified) that a description or the alt text of an image may not
     * hold. A field that holds one is refused with a validation error naming the field. Without
     * this section nothing is refused. Reviews keep `reviews.autoChecks`.
     *
     * Unified blocked words (phase 2, 6 Dec 2026): `blockedTerms` is now the Market's STARTER list.
     * `settings` seeds it once into the live list (`settings.blocked_words`, source `base`), which
     * admins then manage; the server reads the live list and uses this one only until the seed has
     * run. `termLanguages`: the language of a term that is not in the Market's default language
     * (ISO 639 code); `termCategories`: the starter category code of a term that is not in the
     * default category (`profanity`). Both only name terms of `blockedTerms`.
     */
    contentFilter: z
      .strictObject({
        blockedTerms: z.array(z.string().trim().min(2).max(64)).max(2000),
        termLanguages: z.record(z.string(), z.string().regex(/^[a-z]{2,3}$/)).optional(),
        termCategories: z.record(z.string(), z.string().regex(/^[a-z][a-z-]{1,31}$/)).optional(),
      })
      .superRefine((filter, context) => {
        const listed = new Set(filter.blockedTerms);
        for (const key of ['termLanguages', 'termCategories'] as const) {
          for (const term of Object.keys(filter[key] ?? {})) {
            if (!listed.has(term)) {
              context.addIssue({
                code: 'custom',
                path: [key],
                message: 'names a term that is not in blockedTerms',
              });
            }
          }
        }
      })
      .optional(),
    /**
     * Blog settings (blog package 1), owned by `blog`. `sellerPostsPerMonth`: the posts a seller may
     * submit for the first time in one calendar month, counted in the Market `timezone` (AU 4).
     * `pageSize`: posts per public page (AU 12). `defaultAuthorDisplay`: the byline of a platform
     * post that gives none. `healthTerms`: words and phrases that make the automatic check ask the
     * reviewer to look at health wording (a warning, never a block). `selfApprovalWithStepUp`:
     * whether, in a Market with a single admin, the person who wrote or submitted a post may also
     * approve it after a fresh step-up (audited); false: the approver is always another person.
     * Without this section the blog is unavailable (fail closed).
     */
    blog: z
      .strictObject({
        sellerPostsPerMonth: z.number().int().min(0).max(100),
        pageSize: z.number().int().min(1).max(50),
        defaultAuthorDisplay: z.string().trim().min(1).max(80),
        healthTerms: z.array(z.string().trim().min(2).max(64)).max(500),
        selfApprovalWithStepUp: z.boolean(),
      })
      .optional(),
    /**
     * Promotions settings (promotions package T1), owned by `promotions`. All values are Market
     * config, never constants; amounts are minor units of the Market's currency. Without this
     * section promotions are unavailable (fail closed). The limits listed in
     * `modules/promotions/domain/promotion-limits.ts` are starting values: an admin changes them under
     * Settings, Promotion rules, and from the first change of one on the file is not read for it. Their
     * bounds here are the hard limits of that file. `lineDiscountCapBps`: the most of one
     * line's price that all discounts together may take (AU 80 %). `sellerMaxDiscountBps`: the
     * most a seller may give on one promotion (AU 70 %). `platformBudgetStepUpMinor`: a platform
     * budget above this needs a fresh two-step code (AU A$2,000). `freeShippingThresholdMinor`:
     * the Market default of the free-shipping threshold, used for a delivery zone that has no
     * threshold of its own (AU A$50). `newSellerDays` and `priorApprovalDiscountBps`: a seller
     * active fewer days than this, or a discount above this share, needs approval before the
     * promotion goes live (AU 30 days, 50 %). `wasPrice`: a struck-through earlier price is
     * allowed only if the product sold at that price on at least `minDaysAtPrice` of the last
     * `windowDays` days (AU 28 of 90); a starting value only (ADR-0076). `maxActivePromotionsPerSeller`: the most promotions one seller
     * may have active or waiting for approval at once (AU 50), which also bounds what a quote reads. What the
     * tax adviser has not answered yet is not here: an admin records the answers in the panel
     * (`tax`, ADR-0073 decision 4). `giftWithPurchase` (absent means off): gifts with
     * purchase may be made and are given; off also stops the ones that exist. `shopCustomerGroups`
     * and `nearExpirySale` (absent means off) are the same switch for a seller's discounts for its new
     * and returning customers, and for its flash sales with a use-by or best-before date; before
     * `nearExpirySale` goes on, see the items named in the promotions notes. `firstOrder`: the first-order discount an admin
     * has not yet edited (the stored settings win): switch, `kind` (PERCENT uses `percentBps`,
     * FIXED uses `amountMinor`), optional `capMinor`, `minSpendMinor` and `monthlyBudgetMinor`.
     * `batchCodes` (phase 2, single-use code batches; absent means an admin cannot generate
     * them): `codeLength` and `alphabet` (upper-case letters and digits, each once) of a generated
     * code, whose entropy (`codeLength` x log2 of the alphabet size) must be at least 60 bits;
     * `maxPerBatch` the most codes one generating call makes; `maxPerPromotion` the most codes
     * one promotion may hold in all.
     * Phase 3: `customerGroup.defaultReturningDays`: the days since a customer's last order that a
     * returning-customer segment uses when its admin gives none (AU 60); absent means the admin
     * must say. `referral` (refer a friend; absent means the Market has no referral program):
     * `maxRewardMinor` the most either credit of a referral may be, `maxRewardedPerReferrer` the
     * most rewarded referrals one referrer may have under one promotion, `qualifyWithinDays` the
     * days a new customer has, from applying a code, to get a qualifying order delivered, and
     * `codeLength` and `alphabet` (upper-case letters and digits, each once; at least 60 bits) of
     * a referral code; its `costCheck` (marketing PR 3.3; absent means the cost check says nothing of
     * the pay-back) is the example order of the admin's cost check and the card fee on it: a share
     * and a fixed part. `cashback` (absent means the Market has no cashback): `maxBps` the most of
     * the goods paid that a promotion may credit and `maxCapMinor` the most one order may be
     * credited; `sellerMinBps` (absent means none) the least a seller's own cashback for its
     * exclusive customers may credit (customers phase 4c). `apologyCoupons` (marketing PR 1.4; absent
     * means no apology coupon can be given): `perOrderMinor` what one order may be given in all, and
     * `monthlyPerStaffMinor` what one admin may give in a calendar month of the Market's zone, before
     * a second admin has to approve (AU A$20 and A$200). `giftCoupons` (absent means no gift coupon can
     * be given; needs `apologyCoupons`): `perCustomerMonthlyMinor` what one customer may be given in a
     * calendar month, whoever gives it (AU A$20); an admin's month is the one `monthlyPerStaffMinor`,
     * gifts and apologies together. The credits themselves (amounts, caps, budgets) are promotion data.
     * Whether promotions are on is not config: an admin sets it at runtime
     * (`promotions.market_settings`), off by default.
     */
    promotions: z
      .strictObject({
        lineDiscountCapBps: z.number().int().min(1_000).max(9_000),
        sellerMaxDiscountBps: z.number().int().min(500).max(9_000),
        platformBudgetStepUpMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        freeShippingThresholdMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        newSellerDays: z.number().int().min(7).max(365),
        priorApprovalDiscountBps: z.number().int().min(500).max(9_000),
        wasPrice: z.strictObject({
          windowDays: z.number().int().min(30).max(365),
          minDaysAtPrice: z.number().int().min(1).max(365),
        }),
        giftWithPurchase: z.boolean().optional(),
        shopCustomerGroups: z.boolean().optional(),
        nearExpirySale: z.boolean().optional(),
        maxActivePromotionsPerSeller: z.number().int().min(1).max(10000),
        batchCodes: z
          .strictObject({
            codeLength: z.number().int().min(8).max(32),
            alphabet: z
              .string()
              .regex(/^[A-Z0-9]{16,36}$/, 'upper-case letters and digits, 16 to 36 of them')
              .refine((value) => new Set(value).size === value.length, 'each character once'),
            maxPerBatch: z.number().int().min(1).max(100000),
            maxPerPromotion: z.number().int().min(1).max(1000000),
          })
          .refine(
            (value) => value.codeLength * Math.log2(value.alphabet.length) >= 60,
            'a code needs at least 60 bits of entropy (codeLength x log2 alphabet size)',
          )
          .refine(
            (value) => value.maxPerPromotion >= value.maxPerBatch,
            'maxPerPromotion must be at least maxPerBatch',
          )
          .optional(),
        customerGroup: z
          .strictObject({
            defaultReturningDays: z.number().int().min(1).max(3650),
          })
          .optional(),
        referral: z
          .strictObject({
            maxRewardMinor: z.number().int().min(100).max(10_000),
            maxRewardedPerReferrer: z.number().int().min(1).max(100),
            qualifyWithinDays: z.number().int().min(1).max(90),
            codeLength: z.number().int().min(8).max(32),
            alphabet: z
              .string()
              .regex(/^[A-Z0-9]{16,36}$/, 'upper-case letters and digits, 16 to 36 of them')
              .refine((value) => new Set(value).size === value.length, 'each character once'),
            costCheck: z
              .strictObject({
                exampleOrderMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
                paymentFeeBps: z.number().int().min(0).max(1_000),
                paymentFeeFixedMinor: z.number().int().min(0).max(500),
              })
              .optional(),
          })
          .refine(
            (value) => value.codeLength * Math.log2(value.alphabet.length) >= 60,
            'a code needs at least 60 bits of entropy (codeLength x log2 alphabet size)',
          )
          .optional(),
        cashback: z
          .strictObject({
            maxBps: z.number().int().min(100).max(3_000),
            maxCapMinor: z.number().int().min(100).max(20_000),
            sellerMinBps: z.number().int().min(1).max(1_000).optional(),
          })
          .refine(
            (value) => value.sellerMinBps === undefined || value.sellerMinBps <= value.maxBps,
            'sellerMinBps must not exceed maxBps',
          )
          .optional(),
        apologyCoupons: z
          .strictObject({
            perOrderMinor: z.number().int().min(1).max(10_000),
            monthlyPerStaffMinor: z.number().int().min(1).max(100_000),
          })
          .refine(
            (value) => value.monthlyPerStaffMinor >= value.perOrderMinor,
            'monthlyPerStaffMinor must be at least perOrderMinor',
          )
          .optional(),
        giftCoupons: z
          .strictObject({
            perCustomerMonthlyMinor: z.number().int().min(1).max(10_000),
          })
          .optional(),
        firstOrder: z
          .strictObject({
            enabled: z.boolean(),
            kind: z.enum(['PERCENT', 'FIXED']),
            percentBps: z.number().int().min(1).max(10000).optional(),
            amountMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
            capMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
            minSpendMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
            monthlyBudgetMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
          })
          .refine(
            (value) =>
              value.kind === 'PERCENT'
                ? value.percentBps !== undefined && value.amountMinor === undefined
                : value.amountMinor !== undefined && value.percentBps === undefined,
            'PERCENT needs percentBps only; FIXED needs amountMinor only',
          )
          .optional(),
      })
      .refine(
        ({ giftCoupons, apologyCoupons }) =>
          giftCoupons === undefined ||
          (apologyCoupons !== undefined &&
            apologyCoupons.monthlyPerStaffMinor >= giftCoupons.perCustomerMonthlyMinor),
        'giftCoupons needs apologyCoupons, whose monthlyPerStaffMinor must be at least perCustomerMonthlyMinor',
      )
      .optional(),
    /**
     * The points program (marketing plan section 10), owned by `loyalty`. `enabled` (PR 6.1): a paid
     * order earns points; off (false or absent) it earns none, also not later. It needs
     * the adviser topic `gifts-and-credit` as well. Rates, rewards and the program's name are never here: an
     * admin sets them (PR 6.2), within `maxRewardMinor`, the most money one reward gives (AU A$20),
     * and `maxReturnBps`, the most of a purchase the points give back (AU 10%). A free delivery and a
     * month of a plan have no price, so they cost at least `minDeliveryPoints` and `minPlanMonthPoints`
     * (AU 300 each): a mistyped reward would stand for the 60 days of a loss. `lossNoticeOn`: a
     * change that takes something away from buyers may be published, and `notifications` mails the
     * buyers with points about it; it needs `notifications.pointsPage`. Off, none is published.
     * `corrections` (PR 6.6), in points, given and taken both counted up: what one admin may give or
     * take by hand alone, per buyer and month (AU 2,000) and in all of a month (AU 20,000). More waits
     * for a second admin, up to `maxPoints` in one correction (AU 50,000). Without it nobody corrects.
     * `shopPoints` (PR 6.8): a shop gives extra points on its own goods and pays for them, at most
     * `maxPerMajor` for each major unit (AU 5). `startPricePer100Minor`: what it pays for 100 points
     * until an admin sets a price (AU A$1.00, tax not included). Off or absent, no shop gives any; on,
     * it still needs the answers of the tax adviser (ADR-0081).
     * The money, share and points here, but those of `shopPoints`, are starting values: an admin changes
     * them on Marketing > Points program within the same bounds.
     * Without this section the admin side is unavailable.
     */
    loyalty: z
      .strictObject({
        enabled: z.boolean(),
        maxRewardMinor: z.number().int().min(100).max(10_000),
        maxReturnBps: z.number().int().min(100).max(3000),
        lossNoticeOn: z.boolean(),
        minDeliveryPoints: z.number().int().min(100).max(10_000),
        minPlanMonthPoints: z.number().int().min(100).max(10_000),
        corrections: z
          .strictObject({
            buyerMonthPoints: z.number().int().min(1).max(20_000),
            staffMonthPoints: z.number().int().min(1).max(200_000),
            maxPoints: z.number().int().min(1).max(200_000),
          })
          .refine(
            ({ buyerMonthPoints, staffMonthPoints, maxPoints }) =>
              buyerMonthPoints <= staffMonthPoints && buyerMonthPoints <= maxPoints,
            'buyerMonthPoints must be at most staffMonthPoints and maxPoints',
          )
          .optional(),
        shopPoints: z
          .strictObject({
            enabled: z.boolean(),
            maxPerMajor: z.number().int().min(1).max(100),
            startPricePer100Minor: z.number().int().min(1).max(10_000),
          })
          .optional(),
      })
      .optional(),
    /**
     * Marketing campaigns (marketing plan PR 4.1), owned by `marketing`; without this section
     * campaigns are unavailable (fail closed). `budgetStepUpMinor`: planning a campaign with a
     * budget above this, or with no limit, needs a fresh two-step code (AU A$2,000). `occasions`:
     * the ready templates a Market starts with; admins change and add to them on the Occasions page,
     * and what they changed there stands in place of the one here. `when` says in words when the occasion usually
     * falls; the dates of each year are confirmed by an admin and never computed. `leadWeeks`: how
     * long before the first day the work should start. `overBy` (optional): the last day of a year
     * (`MM-DD`) the occasion can still be on; after it the calendar stops asking for the dates of
     * that year. Leave it out for one that moves through the whole year. `categories` and `suggestedText` only fill
     * in a new campaign, for the admin to change; a text here never makes a certification claim.
     * `campaignDisplay`: a popup, slide or showcase of a planned campaign shows to buyers only while
     * such a campaign runs (PR 4.2, part 2); without it campaigns change nothing on the site.
     * `campaignLinks.enabled` (PR 4.3): campaign links are counted and tied to the orders of buyers
     * who agreed; off (false or absent) a link only opens its page and no buyer is asked anything.
     * `campaignEmails` (PR 5.3): the emails of campaigns. `mode`: `off` (or no section) sends
     * nothing, and drafts can still be written; `test` counts and mails only `testAccountIds`
     * (staff test accounts); `live` mails every customer who agreed to the kind. More recipients
     * than `approvalAbove` need a second admin. `holdOutBps`: the part of the recipients, in basis
     * points, that gets nothing. `pushMode` (PR 5.5): the same for the phone notifications of
     * campaigns, off when absent; they need the legal topic `push-marketing` too.
     * `linkOrigin`: the buyer site the button opens, one of `mailLayout.linkOrigins`.
     * `sellerReferral.enabled` (PR 3.5): a shop can invite another shop; off (false or absent) no
     * link, code or terms are offered, and referrals that exist finish on their own terms.
     */
    marketing: z
      .strictObject({
        budgetStepUpMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        campaignDisplay: z.boolean().optional(),
        campaignLinks: z.strictObject({ enabled: z.boolean() }).optional(),
        campaignEmails: z
          .strictObject({
            mode: z.enum(['off', 'test', 'live']),
            pushMode: z.enum(['off', 'test', 'live']).optional(),
            testAccountIds: z.array(z.uuid()).max(50).optional(),
            approvalAbove: z.number().int().min(1).max(1_000_000),
            holdOutBps: z.number().int().min(0).max(5000),
            linkOrigin: pageUrl.refine((value) => hostOf(value)?.origin === value, {
              message: 'must be an origin (scheme://host[:port]) without a path',
            }),
          })
          .optional(),
        sellerReferral: z.strictObject({ enabled: z.boolean() }).optional(),
        occasions: z
          .array(
            z.strictObject({
              key: z
                .string()
                .regex(/^[a-z][a-z0-9-]{0,39}$/, 'lower-case letters, digits, hyphens'),
              name: z.string().min(1).max(60),
              when: z.string().min(1).max(120),
              categories: z.array(z.string().min(1).max(60)).min(1).max(12),
              leadWeeks: z.number().int().min(0).max(26),
              overBy: z
                .string()
                .regex(/^(0[1-9]|1[0-2])-(0[1-9]|1\d|2[0-8])$/, 'MM-DD, day 01 to 28')
                .optional(),
              suggestedText: z.string().min(1).max(200),
            }),
          )
          .max(40)
          .refine(
            (list) => new Set(list.map((one) => one.key)).size === list.length,
            'each occasion key once',
          ),
      })
      .optional(),
    /**
     * Tax settings, owned by `tax`: the built-in strategy, used while an admin has not activated a
     * strategy of their own. `categoryRatesBps`: the rate of each tax category of
     * `catalog.taxCategories`, every one named and no other (checked below), so a tax-free category
     * is never taxed for want of a rate. `defaultRateBps`: the rate of a line in no category, such
     * as a delivery (AU GST 1000 = 10 %). Without this section the Market has no built-in strategy
     * and tax calculation fails closed.
     * `refundCredit.enabled`: refunds with their tax reversal and credit note (tax step 3); off
     * (false or absent) until the registered tax agent confirms in writing and the owner turns it
     * on, so nothing reaches real money before.
     * `invoice.enabled`: each paid seller order gets a numbered invoice (tax 3.1), once the tax
     * adviser's topic `tax-invoice` is open too. Off (false or absent) none is issued, and an order
     * that was paid meanwhile never gets one. The order confirmation stays a document of its own.
     * `invoice.limitsMinor`: from which order total, in minor units with tax, a document is needed at
     * all (`required`) and must name the buyer (`buyerDetails`); the Tax settings page shows them.
     * `commissionInvoice.enabled`: a seller gets Mondapac's own tax invoice for the commission of each
     * payout (tax 3.5), once the adviser's topics are open too. Off (false or absent) none is issued, and
     * the payouts made meanwhile wait: they get theirs when it is switched on.
     * `yearStartMonth`: the month the Market's tax year starts in.
     * `platformDiscountEffect`: whether a discount the platform pays lowers the amount a seller's sale
     * is taxed on, by the Market's tax adviser (ADR-0073, addendum of 26 Dec 2026); it applies until the
     * rule `platform-discount-tax` has a version in force. Absent: no rule, and an order with such a
     * discount is not placed.
     * `commissionTaxMethod`: whether the tax on Mondapac's commission is added to it (`on-top`) or inside it
     * (`included`), by the Market's tax adviser (ADR-0073 decision 7); it applies until the rule
     * `commission-tax` has a version in force. Absent: no rule, and once Mondapac is registered and the
     * adviser's answers are confirmed, no order is placed.
     * `ownCostsTax`: whether Mondapac claims back the tax inside the courier invoices and the card fees it
     * pays, by the Market's tax adviser; it applies until the rule `own-tax-costs` has a version in force.
     * Absent: no rule, and the tax paid on those costs is unknown in Mondapac's own tax report.
     * `sellerRegistrationWarning`: when a seller who is not registered is told that its sales come near
     * the limit to register (`thresholdMinor`, in minor units, sales of 12 months without tax). It
     * applies until the rule `seller-registration-warning` has a version in force. Absent: no seller is told.
     * `adviserLetterRetentionDays`: how many days a letter of the tax adviser is kept after the last
     * answer it proves was replaced or withdrawn (ADR-0073 decision 10.4). Absent: letters are kept.
     * `accountingPackageRetentionYears`: how many years the files of the month end packages are kept, from
     * the day each was made; it applies until the rule `accounting-packages` has a version in force. Absent:
     * no rule, and they are kept.
     */
    tax: z
      .strictObject({
        defaultRateBps: z.number().int().min(0).max(5000),
        categoryRatesBps: z.record(z.string(), z.number().int().min(0).max(5000)),
        refundCredit: z.strictObject({ enabled: z.boolean() }).optional(),
        invoice: z
          .strictObject({
            enabled: z.boolean(),
            limitsMinor: z
              .strictObject({
                required: z.number().int().min(0),
                buyerDetails: z.number().int().min(0),
              })
              .refine(({ required, buyerDetails }) => required <= buyerDetails, {
                message: 'required must not be above buyerDetails',
              })
              .optional(),
          })
          .optional(),
        commissionInvoice: z.strictObject({ enabled: z.boolean() }).optional(),
        yearStartMonth: z.number().int().min(1).max(12).optional(),
        platformDiscountEffect: z.enum(['does-not-reduce', 'reduces']).optional(),
        commissionTaxMethod: z.enum(['on-top', 'included']).optional(),
        ownCostsTax: z
          .strictObject({
            courierInvoices: z.enum(['claimed', 'not-claimed']),
            cardFees: z.enum(['claimed', 'not-claimed']),
          })
          .optional(),
        sellerRegistrationWarning: z
          .strictObject({
            thresholdMinor: z.number().int().min(1).max(1_000_000_000),
            warnFromPercent: z.number().int().min(50).max(100),
            refunds: z.enum(['not-subtracted', 'subtracted']),
            projectionDays: z.number().int().min(30).max(365),
          })
          .optional(),
        adviserLetterRetentionDays: z.number().int().min(365).max(7305).optional(),
        accountingPackageRetentionYears: z.number().int().min(5).max(20).optional(),
      })
      .optional(),
    /**
     * Notifications settings, owned by `notifications`. `supportEmail`: the Market's support
     * address as first seeded; an admin may change it at run time (the stored value wins), so
     * this is only the default shown until the first change. Without it nothing is shown.
     */
    notifications: z
      .strictObject({
        supportEmail: z.email().max(254).optional(),
        /**
         * The storefront page the order confirmation mail links to: the order id is appended as
         * one path segment (`<page>/<order id>`). The page needs sign-in; no personal data is in
         * the URL. Without it the Market sends no customer order mail.
         */
        customerOrderPage: pageUrl.optional(),
        /**
         * The storefront page a marketing mail's unsubscribe link opens (`<page>?token=<token>`);
         * the page asks the API and shows the result. Personalization package 1b.
         */
        unsubscribePage: pageUrl.optional(),
        /**
         * The seller panel's Products page filtered to "Missing details": the link of the "Email
         * sellers" mail of the attributes report (package A4-4). Without it the Market sends no
         * such mail.
         */
        sellerMissingDetailsPage: pageUrl.optional(),
        /**
         * The API's one-click unsubscribe route of this Market
         * (`.../notifications/unsubscribe/<MARKET>`), sent in the `List-Unsubscribe` header
         * (RFC 8058) as `<url>?token=<token>`. Without it or `unsubscribePage` the Market sends no
         * marketing mail.
         */
        oneClickUnsubscribeUrl: pageUrl.optional(),
        /**
         * The storefront page where a buyer sees their points (sign-in needed; no personal data in
         * the URL): the link of the mail about a change of the points program (marketing plan R20).
         * `loyalty.lossNoticeOn` needs it.
         */
        pointsPage: pageUrl.optional(),
        /**
         * The storefront's Terms of use, public: the link of the mail about a new version. The rule
         * `buyer-terms-notice` (ADR-0076) exists only in a Market that has it.
         */
        termsPage: pageUrl.optional(),
        /**
         * Whether a customer chooses the kinds of marketing email in Settings (marketing plan
         * PR 5.1; read by `legal`). Off or absent: one choice for all kinds. Kinds a customer
         * already chose are respected either way.
         */
        emailKinds: z.strictObject({ enabled: z.boolean() }).optional(),
        /**
         * The daily quiet hours of every marketing mail (marketing plan PR 5.3), `HH:mm` in the
         * Market's time zone; the window may pass midnight. No marketing mail leaves from
         * `quietFrom` until `quietUntil`. Without this section the Market sends none at all. A
         * starting value only (ADR-0076).
         */
        marketingMail: z
          .strictObject({ quietFrom: clockTime, quietUntil: clockTime })
          .refine((hours) => hours.quietFrom !== hours.quietUntil, {
            message: 'quietFrom and quietUntil must differ',
            path: ['quietUntil'],
          })
          .optional(),
        /**
         * The abandoned-cart email (personalization 1c): a marketing mail to a signed-in customer
         * with consent whose cart has lines and sat idle about 4 hours, and again about 24 hours.
         * `mode`: `off` sends nothing; `test` sends only to the accounts in `testAccountIds`
         * (staff test accounts, never real customers); `live` sends to every customer with
         * consent. `cartPage`: the storefront cart page the mail links to (sign-in needed; no
         * personal data in the URL). Without this section the Market sends no cart reminder.
         */
        cartReminders: z
          .strictObject({
            mode: z.enum(['off', 'test', 'live']),
            cartPage: pageUrl,
            testAccountIds: z.array(z.uuid()).max(50).optional(),
          })
          .optional(),
        /**
         * The "How was your order?" email (reviews v2 phase 5): a marketing mail to a customer with
         * consent about 2 days after a seller order is delivered, and a reminder about 7 days
         * after, while reviews are on, the review window is open and the order is not reviewed
         * yet. `mode`: `off` sends nothing; `test` records and sends only for the accounts in
         * `testAccountIds` (staff test accounts); `live` for every customer with consent.
         * `reviewsPage`: the storefront page where the buyer reviews their orders (sign-in
         * needed; no personal data in the URL). Without this section the Market sends none.
         */
        reviewRequests: z
          .strictObject({
            mode: z.enum(['off', 'test', 'live']),
            reviewsPage: pageUrl,
            testAccountIds: z.array(z.uuid()).max(50).optional(),
          })
          .optional(),
        /**
         * The automatic emails (marketing plan PR 5.4): a welcome, a coupon that ends soon and a
         * customer who has been away; marketing mails to customers who agreed to offers. `mode`:
         * `off` sends nothing; `test` only to the accounts in `testAccountIds` (staff test
         * accounts); `live` to every customer with consent. Each message is also off until an admin
         * switches it on. `shopPage` and `rewardsPage`: the storefront pages the mails link to (no
         * personal data in the URL). `holdOutBps`: the share of customers who get none, to compare
         * with later. Without this section the Market sends none.
         */
        automaticMails: z
          .strictObject({
            mode: z.enum(['off', 'test', 'live']),
            shopPage: pageUrl,
            rewardsPage: pageUrl,
            holdOutBps: z.number().int().min(0).max(5000),
            testAccountIds: z.array(z.uuid()).max(50).optional(),
          })
          .optional(),
        /**
         * The texts of the emails, edited in the admin panel (email texts plan PR 1.1). `editing` lets an
         * admin put an edited text in force. Off, the texts already in force are still sent, and every
         * email can still be put back on its default. Without this section it is off.
         */
        mailTexts: z.strictObject({ editing: z.boolean() }).optional(),
      })
      .optional(),
    /**
     * Search settings, owned by `search`. `textSearchConfig`: the PostgreSQL text search
     * configuration the product index is built and queried with (a built-in one, so the value
     * is a closed list, never free text). `simple` splits words and folds case for any language.
     * Without this section the Market uses `simple`.
     */
    search: z
      .strictObject({
        textSearchConfig: z.enum(TEXT_SEARCH_CONFIGS),
        /**
         * The rating boost of the text search (buyer reviews and ratings package 5, owner
         * decision N9). Its own Market switch, OFF unless a Market sets `enabled` (the reviews
         * switch must also be on, or there are no ratings to read). `weightBps`: the most the
         * boost may move a result's relevance, in basis points (at most 1000, which is 10 %).
         * `priorCount` and `priorMeanTimes100` make the Bayesian average: every product starts
         * with `priorCount` imaginary ratings at that mean (hundredths of a star, 400 is 4.00),
         * so one five-star review does not beat two hundred of 4.7 and an unrated product is not
         * penalised. With the switch on, the `top-rated` sort is offered too.
         */
        ratingBoost: z
          .strictObject({
            enabled: z.boolean(),
            weightBps: z.number().int().min(0).max(1000),
            priorCount: z.number().int().min(1).max(1000),
            priorMeanTimes100: z.number().int().min(100).max(500),
          })
          .optional(),
      })
      .optional(),
    /**
     * Customers settings, owned by `customers`: the delivery address book. `addressBookLimit`:
     * the most addresses one customer keeps (AU 20). `address`: the ISO 3166 country every
     * address is in, the postcode pattern and the closed region list (empty for a Market whose
     * addresses carry no region). Without this section the address book is unavailable.
     * `adminActionLimits` (security review of #969, L2/L3): per admin account and fixed hour, the
     * most "send password reset" actions and the most reveals of a customer's personal data (a
     * sign-in's address and a delivery address share one count), and the reveal count at which a
     * security alert is raised once (at most the reveal limit). Without this section those admin
     * actions are refused (fail closed).
     */
    customers: z
      .strictObject({
        addressBookLimit: z.number().int().min(1).max(50),
        adminActionLimits: z
          .strictObject({
            passwordResetsPerHour: z.number().int().min(1).max(1000),
            piiRevealsPerHour: z.number().int().min(1).max(1000),
            piiRevealAlertAt: z.number().int().min(1).max(1000),
          })
          .refine((limits) => limits.piiRevealAlertAt <= limits.piiRevealsPerHour, {
            message: 'piiRevealAlertAt must not exceed piiRevealsPerHour',
            path: ['piiRevealAlertAt'],
          }),
        address: z
          .strictObject({
            countryCode: z.string().regex(/^[A-Z]{2}$/),
            postcodePattern: postcodePatternSource,
            regions: z.array(regionName).max(100),
          })
          .refine((address) => new Set(address.regions).size === address.regions.length, {
            message: 'regions must be unique',
            path: ['regions'],
          }),
        /**
         * Sellers' invite links (customers management phase 4a). `signUpWindowDays`: how long after
         * sign-up an account may still join a store through its link (AU 7). `burstPerDay`: the
         * attributions to one seller (any of its links) in 24 hours from which a new one is flagged for the admin
         * (AU 50). Without it the invite links are unavailable.
         */
        invitations: z
          .strictObject({
            signUpWindowDays: z.number().int().min(1).max(30),
            burstPerDay: z.number().int().min(1).max(100_000),
          })
          .optional(),
      })
      .optional(),
    allowedOrigins: allowedOriginsSchema,
    identity: identitySchema,
    /** Owned by `sellers`; optional until a Market is configured for sellers. */
    sellers: sellersSchema.optional(),
    /** Owned by `inventory`; optional here, checked for every hosted Market at start-up by it. */
    inventory: inventorySchema.optional(),
    /** Owned by `catalog`; optional here, checked for every hosted Market at start-up by it. */
    catalog: catalogSchema.optional(),
    /** Owned by `pricing`; optional here, checked for every hosted Market at start-up by it. */
    pricing: pricingSchema.optional(),
    /**
     * Owned by `certification`; optional here, checked for every hosted Market at start-up by it.
     */
    certification: certificationSchema.optional(),
    /** Owned by `shipping`: the real-time carrier (SHP-02/03). Absent: sellers ship themselves. */
    shipping: shippingSchema.optional(),
    /**
     * Owned by `dashboard`: the admin panel's seller map (ADR-0074; `seller-map-config.ts`). Absent:
     * the Market has no seller map.
     */
    sellerMap: sellerMapSchema.optional(),
    /** Read by `platform/ai`: residency. Absent: no route is usable (AI off). */
    aiRouting: aiRoutingSchema.optional(),
    /**
     * Read by `platform/mail`: the frame of the Market's mail (Mondapac email standard v1.0,
     * docs/design/email-standard.md). Absent: plain text in the standard's frame, no HTML part,
     * no support or company line.
     */
    mailLayout: mailLayoutSchema.optional(),
  })
  .refine((market) => market.supportedLocales.includes(market.defaultLocale), {
    message: 'supportedLocales must include defaultLocale',
    path: ['supportedLocales'],
  })
  .superRefine(checkOriginsAgainstLinkTargets)
  .superRefine(checkMailLinkOrigins)
  .superRefine((market, context) => {
    // Every region a postcode can fall in has a name on the seller map, and no other has.
    if (market.sellerMap === undefined) return;
    for (const message of regionNameIssues(market.sellerMap, market.shipping?.postcodeRegions)) {
      context.addIssue({ code: 'custom', message, path: ['sellerMap', 'regions'] });
    }
  })
  .superRefine((market, context) => {
    // A postcode's region must be one the Market's customer addresses know.
    const table = market.shipping?.postcodeRegions;
    const regions = market.customers?.address?.regions;
    if (table === undefined || regions === undefined) return;
    for (const region of Object.keys(table)) {
      if (!regions.includes(region)) {
        context.addIssue({
          code: 'custom',
          message: `shipping.postcodeRegions names ${region}, which is not in customers.address.regions`,
          path: ['shipping', 'postcodeRegions', region],
        });
      }
    }
  })
  .superRefine((market, context) => {
    // The built-in tax rates name the rate of every tax category a product may carry: one left
    // out would be taxed at the default rate, an unknown one is a typing error.
    if (market.tax === undefined) return;
    const codes = (market.catalog?.taxCategories ?? []).map((category) => category.code);
    const rated = Object.keys(market.tax.categoryRatesBps);
    for (const code of codes.filter((one) => !rated.includes(one))) {
      context.addIssue({
        code: 'custom',
        message: `tax.categoryRatesBps has no rate for the tax category ${code}`,
        path: ['tax', 'categoryRatesBps', code],
      });
    }
    for (const code of rated.filter((one) => !codes.includes(one))) {
      context.addIssue({
        code: 'custom',
        message: `tax.categoryRatesBps names ${code}, which is not in catalog.taxCategories`,
        path: ['tax', 'categoryRatesBps', code],
      });
    }
  })
  .superRefine((market, context) => {
    // A discount that the platform pays leaves the whole tax inside a smaller amount (ADR-0073): at the
    // highest cap the buyer must still pay at least the tax, or checkout refuses the order.
    if (market.tax === undefined || market.promotions === undefined) return;
    if (!market.pricesIncludeTax) return;
    const rate = Math.max(market.tax.defaultRateBps, ...Object.values(market.tax.categoryRatesBps));
    const cap = market.promotions.lineDiscountCapBps;
    if (rate * 10000 > (10000 - cap) * (10000 + rate)) {
      context.addIssue({
        code: 'custom',
        message: `promotions.lineDiscountCapBps leaves less of a price than the tax inside it at ${rate} bps`,
        path: ['promotions', 'lineDiscountCapBps'],
      });
    }
  })
  .superRefine((market, context) => {
    // The most points a shop can give cost it at most half of the goods (loyalty `highestPriceFor`).
    const shops = market.loyalty?.shopPoints;
    if (shops === undefined) return;
    const half = (50 * 10 ** minorUnitExponent(market.defaultCurrency)) / shops.maxPerMajor;
    if (shops.startPricePer100Minor > half) {
      context.addIssue({
        code: 'custom',
        message:
          'loyalty.shopPoints.startPricePer100Minor costs a shop more than half of its goods',
        path: ['loyalty', 'shopPoints', 'startPricePer100Minor'],
      });
    }
  })
  .superRefine((market, context) => {
    // Buyers are told about a loss by a mail that links to their points.
    if (market.loyalty?.lossNoticeOn === true && market.notifications?.pointsPage === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'loyalty.lossNoticeOn needs notifications.pointsPage',
        path: ['loyalty', 'lossNoticeOn'],
      });
    }
  })
  .superRefine((market, context) => {
    // Every payment with store credit asks identity first: without its rules none could go on.
    if (
      market.wallet?.spendAtCheckout?.enabled === true &&
      market.identity.creditConfirmation?.enabled !== true
    ) {
      context.addIssue({
        code: 'custom',
        message: 'wallet.spendAtCheckout needs identity.creditConfirmation switched on',
        path: ['wallet', 'spendAtCheckout', 'enabled'],
      });
    }
  })
  .superRefine((market, context) => {
    // A transfer limit in another currency than the Market's would cap the wrong money.
    const payments = market.payments;
    if (payments === undefined) return;
    for (const name of ['maxTransferAmount', 'dailyTransferAlertThreshold'] as const) {
      if (payments[name].currency !== market.defaultCurrency) {
        context.addIssue({
          code: 'custom',
          message: `payments.${name}.currency must be the Market's defaultCurrency`,
          path: ['payments', name, 'currency'],
        });
      }
    }
  });

/** Market configuration as code (ADR-0003 decision 5). */
export type MarketConfig = Readonly<z.infer<typeof marketSchema>>;

export class InvalidMarketConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMarketConfigError';
  }
}

/**
 * Reads `<CODE>.json` for each hosted market from the given directories and validates it.
 * Throws when a hosted market has no configuration or an invalid one, so a Region Stack
 * never starts half-configured.
 */
export function loadMarketConfigs(
  directories: readonly string[],
  hostedMarkets: readonly MarketId[],
): ReadonlyMap<MarketId, MarketConfig> {
  const files = new Map<string, string>();
  for (const directory of directories) {
    for (const name of readdirSync(directory)) {
      if (!name.endsWith('.json')) continue;
      const code = path.basename(name, '.json');
      if (files.has(code)) {
        throw new InvalidMarketConfigError(`Market "${code}" is configured more than once`);
      }
      files.set(code, path.join(directory, name));
    }
  }

  const markets = new Map<MarketId, MarketConfig>();
  for (const code of hostedMarkets) {
    const file = files.get(code);
    if (file === undefined) {
      throw new InvalidMarketConfigError(
        `Hosted market "${code}" has no configuration file (${code}.json)`,
      );
    }

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new InvalidMarketConfigError(`${file} is not valid JSON`);
    }
    const parsed = marketSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'market'}: ${issue.message}`)
        .join('; ');
      throw new InvalidMarketConfigError(`${file} is invalid: ${issues}`);
    }
    if (parsed.data.code !== code) {
      throw new InvalidMarketConfigError(
        `${file} declares code "${parsed.data.code}"; it must match the file name`,
      );
    }
    markets.set(code, deepFreeze(parsed.data));
  }
  return markets;
}

/** Freezes the parsed configuration and every nested section: it never changes after boot. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

/**
 * The tag a Market formats money, numbers and dates with (`Intl`): its default language with the
 * Market's code as region (`en` + `AU` -> `en-AU`). Never a key of a text (ADR-0057 decision 3).
 */
export function marketIntlLocale(config: Pick<MarketConfig, 'code' | 'defaultLocale'>): string {
  return intlLocale(config.defaultLocale, config.code);
}
