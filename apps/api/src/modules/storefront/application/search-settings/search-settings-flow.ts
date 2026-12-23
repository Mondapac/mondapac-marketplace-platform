import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { StorefrontSearchSettingsChanged } from '../../domain/audit';
import type { Problems } from '../../domain/fields';
import type { MenuCategory } from '../../domain/link-targets';
import {
  EMPTY_SEARCH_SETTINGS,
  SEARCH_SETTINGS_LIMITS,
  changedSearchSettings,
  parseSearchSettings,
  publicPopularSearches,
  searchSettingsTexts,
  type PublicPopularSearch,
  type SearchSettings,
} from '../../domain/search-settings';
import { blockedPaths } from '../blocked-fields';
import { adminOf } from '../page-flow';
import type { SearchSettingsRecord } from '../ports/search-settings.store';
import type { SearchSettingsDependencies } from '../storefront-dependencies';
import { closedInput, expectedVersionOf } from '../versioned-input';

// The site search settings (Settings › Storefront › Site search). Like the other settings pages
// there is no draft: an admin saves the whole document and buyers see it at once. Every save
// appends a version, so two admins cannot overwrite each other. Whether a category is live is asked
// of catalog on every read, for the admin and for buyers, and never stored.

const logger = new Logger('StorefrontSearchSettings');

export type SearchSettingsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  /** Another admin saved since this screen was loaded. */
  | { readonly code: 'storefront.conflict' };

export interface SearchSettingsAdminView {
  /** The newest version (0 before the first one); send it back as `expectedVersion`. */
  readonly version: number;
  readonly changedAt: Temporal.Instant | null;
  readonly document: SearchSettings;
  /** Words that hold a blocked word: a warning only, by path; never the text or the word. */
  readonly blockedFields: readonly string[];
  /**
   * The site's category tree, depth first: what "Add categories" offers and what names the chosen
   * ones. `inMenu` false, or a chosen id that is not here: hidden on the site. Null: catalog could
   * not answer now.
   */
  readonly categories: readonly Pick<MenuCategory, 'id' | 'parentId' | 'name' | 'inMenu'>[] | null;
  readonly limits: typeof SEARCH_SETTINGS_LIMITS;
}

export interface PublicSearchSettingsView {
  readonly popular: readonly PublicPopularSearch[];
}

const LANGUAGE = /^[a-z]{2,3}$/u;

const failed = (error: unknown, msg: string, context: CallContext) => {
  logger.error({
    msg,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'access.unavailable' } as const);
};

async function latest(
  deps: SearchSettingsDependencies,
  context: CallContext,
): Promise<SearchSettingsRecord | null> {
  const read = await deps.unitOfWork.run<SearchSettingsRecord | null, never>(
    context.market,
    async () => ok(await deps.searchSettings.latest(context.market)),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('unavailable');
  return read.value;
}

/** The settings for the admin page. */
export async function viewSearchSettings(
  deps: SearchSettingsDependencies,
  context: CallContext,
): Promise<Result<SearchSettingsAdminView, SearchSettingsFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  try {
    const record = await latest(deps, context);
    // Outside the unit: catalog's own read.
    const categories = await deps.menuTargets.categories(context);
    const document = record?.settings ?? EMPTY_SEARCH_SETTINGS;
    return ok({
      version: record?.version ?? 0,
      changedAt: record?.changedAt ?? null,
      document,
      blockedFields: blockedPaths(
        searchSettingsTexts(document),
        deps.blockedWords.termsFor(context.market),
      ),
      categories:
        categories?.map(({ id, parentId, name, inMenu }) => ({ id, parentId, name, inMenu })) ??
        null,
      limits: SEARCH_SETTINGS_LIMITS,
    });
  } catch (error) {
    return failed(error, 'storefront.search-settings-view.failed', context);
  }
}

/**
 * An admin saves the whole document (`{ expectedVersion, document }`); buyers see it at once. The
 * same document again changes nothing. Audited.
 */
export async function saveSearchSettings(
  deps: SearchSettingsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SearchSettingsAdminView, SearchSettingsFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['expectedVersion', 'document']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const next = parseSearchSettings(fields, 'document', closed['document']);
  if (fields.length > 0 || next === null || expected === null) {
    return err({ code: 'validation.failed', fields });
  }
  const now = deps.clock.now();
  try {
    const written = await deps.unitOfWork.run<null, SearchSettingsFailure>(
      context.market,
      async () => {
        const before = await deps.searchSettings.latest(context.market);
        const version = before?.version ?? 0;
        if (version !== expected) return err({ code: 'storefront.conflict' });
        const changed = changedSearchSettings(before?.settings ?? EMPTY_SEARCH_SETTINGS, next);
        if (changed.length === 0) return ok(null);
        const appended = await deps.searchSettings.append(context.market, {
          version: version + 1,
          settings: next,
          changedAt: now,
          changedBy: admin.accountId,
        });
        if (!appended) return err({ code: 'storefront.conflict' });
        await deps.audit.record(
          context,
          StorefrontSearchSettingsChanged.entry('search-settings', {
            before: { version },
            after: { version: version + 1, changed },
          }),
        );
        return ok(null);
      },
    );
    if (!written.ok) return written;
  } catch (error) {
    return failed(error, 'storefront.search-settings-save.failed', context);
  }
  return viewSearchSettings(deps, context);
}

/** What the buyer site's search shows, with no session. */
export async function viewPublicSearchSettings(
  deps: SearchSettingsDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<PublicSearchSettingsView, SearchSettingsFailure>> {
  try {
    const settings = (await latest(deps, context))?.settings ?? EMPTY_SEARCH_SETTINGS;
    const language = input?.language;
    const categories = settings.popular.some((entry) => entry.kind === 'category')
      ? await deps.menuTargets.categories(
          context,
          typeof language === 'string' && LANGUAGE.test(language) ? language : undefined,
        )
      : [];
    return ok({ popular: publicPopularSearches(settings, categories) });
  } catch (error) {
    return failed(error, 'storefront.search-settings-public.failed', context);
  }
}
