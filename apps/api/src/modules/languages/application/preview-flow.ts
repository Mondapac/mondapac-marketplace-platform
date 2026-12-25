import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { LanguagePreviewStarted } from '../domain/audit';
import { PREVIEW_LIFETIME_SECONDS, PREVIEW_SITE_PATH, PREVIEWABLE_STATES } from '../domain/preview';
import type { SupportedLanguageCode } from '../domain/supported-languages';
import { supportedLanguage } from '../domain/supported-languages';
import { allowsLanguage, allowsSite } from '../domain/translator-scope';
import { adminAccountId } from './languages-flow';
import type { MarketDefaultLanguage } from './ports/market-default-language';
import type { MarketLanguageRepository } from './ports/market-language.repository';
import type { PreviewSecrets } from './ports/preview-secrets';
import type {
  PreviewSessionRecord,
  PreviewSessionRepository,
} from './ports/preview-session.repository';
import type { PreviewSite } from './ports/preview-site';
import type { PreviewStaffCheck } from './ports/preview-staff-check';
import type { TranslationRepository } from './ports/translation.repository';
import type { TranslatorAccessReader } from './ports/translator-access';

// The staff preview of a Draft language (ADR-0057 decision 10). Four steps, each its own use case:
//   1. start (admin): a one-time link token bound to the admin's account and session, the Market and
//      the language, valid one hour; only its hash is stored; an audit row (no token);
//   2. redeem (the buyer site, anonymous): the link is spent once, in one UPDATE, and a preview
//      cookie secret is minted in its place (hash stored);
//   3. read (the buyer site, anonymous, every request with the cookie): the language and its saved
//      texts, only while the preview is live, the admin's session is live and the admin still holds
//      the permission, and the language is still a Draft or Published language of the Market;
//   4. end (Exit): the preview is closed.
// A preview changes the language the site shows and nothing else. No secret is logged or audited.

const logger = new Logger('LanguagePreviewFlow');

export interface PreviewDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly previews: PreviewSessionRepository;
  readonly languages: MarketLanguageRepository;
  readonly defaults: MarketDefaultLanguage;
  readonly translations: TranslationRepository;
  readonly secrets: PreviewSecrets;
  readonly staff: PreviewStaffCheck;
  readonly site: PreviewSite;
  /** A scoped translator previews only a language and a surface of their scope. */
  readonly translators: TranslatorAccessReader;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export type PreviewFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** Not an added Draft or Published language of the Market (the default language included). */
  | { readonly code: 'languages.not-found' }
  /** The Market lists no buyer-site origin to open. */
  | { readonly code: 'languages.preview-unavailable' }
  /** Unknown, spent, expired or ended link or cookie, or the admin no longer may see it. */
  | { readonly code: 'languages.preview-invalid' };

export interface StartedPreview {
  /** The buyer-site address that carries the link token; shown to the admin's browser once. */
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
}

export interface RedeemedPreview {
  /** The preview cookie's value; the site sets it HttpOnly and never shows it. */
  readonly cookie: string;
  readonly language: string;
  readonly expiresAt: Temporal.Instant;
}

export interface PreviewCatalogue {
  readonly language: string;
  readonly expiresAt: Temporal.Instant;
  /** Saved texts of every status but Obsolete, by key; a key with no text shows its English. */
  readonly messages: Readonly<Record<string, string>>;
}

const INVALID: PreviewFailure = Object.freeze({ code: 'languages.preview-invalid' });

function log(context: CallContext, action: string, outcome: string, language?: string): void {
  // Codes only: never a token, a cookie or a text.
  logger.log({
    msg: `languages.preview-${action}`,
    outcome,
    ...(language === undefined ? {} : { language }),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** A Draft or Published added language of the Market, never the default; else null. */
async function previewable(
  deps: PreviewDependencies,
  context: CallContext,
  language: unknown,
): Promise<string | null> {
  if (typeof language !== 'string') return null;
  if (language === deps.defaults.defaultLanguage(context.market)) return null;
  const record = await deps.languages.find(context.market, language);
  if (record === null) return null;
  return (PREVIEWABLE_STATES as readonly string[]).includes(record.state) ? record.language : null;
}

export async function startPreview(
  deps: PreviewDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<StartedPreview, PreviewFailure>> {
  const adminId = adminAccountId(context);
  const actor = context.actor;
  if (adminId === null || actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const asked = supportedLanguage(input?.language);
  if (asked === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'language', code: 'value' }] });
  }
  const limit = await deps.translators.limitOf(context);
  if (!allowsLanguage(limit, asked.code) || !allowsSite(limit)) {
    log(context, 'start', 'access.denied', asked.code);
    return err({ code: 'access.denied' });
  }
  const origin = deps.site.originOf(context.market);
  if (origin === null) {
    log(context, 'start', 'unavailable');
    return err({ code: 'languages.preview-unavailable' });
  }
  const now = deps.clock.now();
  const link = deps.secrets.mint('link');
  const result = await deps.unitOfWork.run<StartedPreview, PreviewFailure>(
    context.market,
    async () => {
      const language = await previewable(deps, context, input?.language);
      if (language === null) return err({ code: 'languages.not-found' });
      const record: PreviewSessionRecord = {
        id: deps.ids.next<'LanguagePreview'>(),
        language,
        adminAccountId: adminId,
        adminSessionId: actor.sessionId,
        createdAt: now,
        expiresAt: now.add({ seconds: PREVIEW_LIFETIME_SECONDS }),
        redeemedAt: null,
        endedAt: null,
      };
      await deps.previews.add(context.market, record, link.hash);
      await deps.audit.record(
        context,
        LanguagePreviewStarted.entry(record.id, {
          after: {
            language: language as SupportedLanguageCode,
            lifetimeSeconds: PREVIEW_LIFETIME_SECONDS,
          },
        }),
      );
      const url = new URL(PREVIEW_SITE_PATH, origin);
      url.searchParams.set('token', link.secret);
      return ok({ url: url.href, expiresAt: record.expiresAt });
    },
  );
  log(context, 'start', result.ok ? 'started' : result.error.code, String(input?.language));
  return result;
}

export async function redeemPreview(
  deps: PreviewDependencies,
  context: CallContext,
  input: { readonly token?: unknown },
): Promise<Result<RedeemedPreview, PreviewFailure>> {
  const tokenHash = deps.secrets.hashOf('link', input?.token);
  if (tokenHash === null) {
    log(context, 'redeem', 'malformed');
    return err(INVALID);
  }
  const cookie = deps.secrets.mint('cookie');
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<RedeemedPreview, PreviewFailure>(
    context.market,
    async () => {
      const redeemed = await deps.previews.redeem(context.market, tokenHash, cookie.hash, now);
      if (redeemed === null) return err(INVALID);
      return ok({
        cookie: cookie.secret,
        language: redeemed.language,
        expiresAt: redeemed.expiresAt,
      });
    },
  );
  log(context, 'redeem', result.ok ? 'redeemed' : result.error.code);
  return result;
}

export async function readPreview(
  deps: PreviewDependencies,
  context: CallContext,
  input: { readonly cookie?: unknown },
): Promise<Result<PreviewCatalogue, PreviewFailure>> {
  const cookieHash = deps.secrets.hashOf('cookie', input?.cookie);
  if (cookieHash === null) return err(INVALID);
  const now = deps.clock.now();
  const found = await deps.unitOfWork.run<PreviewSessionRecord | null, never>(
    context.market,
    async () => ok(await deps.previews.findLive(context.market, cookieHash, now)),
    { readOnly: true },
  );
  const preview = found.ok ? found.value : null;
  if (preview === null) {
    log(context, 'read', 'invalid');
    return err(INVALID);
  }
  // Outside any unit of ours: identity reads in a read-only unit of its own.
  const holds = await deps.staff
    .stillHolds(context, { accountId: preview.adminAccountId, sessionId: preview.adminSessionId })
    .catch(() => false);
  if (!holds) {
    log(context, 'read', 'holder-lost', preview.language);
    return err(INVALID);
  }
  const read = await deps.unitOfWork.run<PreviewCatalogue | null, never>(
    context.market,
    async () => {
      const language = await previewable(deps, context, preview.language);
      if (language === null) return ok(null);
      const texts = await deps.translations.previewTexts(context.market, language);
      return ok({ language, expiresAt: preview.expiresAt, messages: Object.fromEntries(texts) });
    },
    { readOnly: true },
  );
  const value = read.ok ? read.value : null;
  if (value === null) {
    log(context, 'read', 'language-gone', preview.language);
    return err(INVALID);
  }
  return ok(value);
}

export async function endPreview(
  deps: PreviewDependencies,
  context: CallContext,
  input: { readonly cookie?: unknown },
): Promise<Result<{ readonly ended: boolean }, never>> {
  const cookieHash = deps.secrets.hashOf('cookie', input?.cookie);
  if (cookieHash === null) return ok({ ended: false });
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<{ ended: boolean }, never>(context.market, async () =>
    ok({ ended: await deps.previews.end(context.market, cookieHash, now) }),
  );
  const value = result.ok ? result.value : { ended: false };
  log(context, 'end', value.ended ? 'ended' : 'none');
  return ok(value);
}
