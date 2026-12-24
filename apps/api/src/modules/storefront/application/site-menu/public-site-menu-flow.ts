import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import { FOOTER_INFO_PAGES } from '../../domain/footer';
import type { MenuTarget } from '../../domain/link-targets';
import {
  siteMenuEntries,
  SITE_MENUS,
  type BrowseMenuDocument,
  type LeftMenuDocument,
} from '../../domain/site-menu';
import {
  publicBrowseMenuOf,
  publicLeftMenuOf,
  siteMenuTextPrefix,
  siteMenuTextsOf,
  type PublicBrowseMenu,
  type PublicLeftMenu,
} from '../../domain/site-menu-public';
import { BriefMemory } from '../brief-memory';
import type { PublicSiteMenuDependencies } from '../storefront-dependencies';
import { siteCatalogFacts, targetPageFacts } from '../target-facts';
import { withOpenPages } from '../plan-pages';
import { publishedSiteMenu } from './site-menu-flow';

// The left menu and the Browse menu as the buyer site draws them (Menus upgrade design v7, section
// 10, PR 2.2), in one read with no session, in place of the older `GET storefront/navigation`: so a
// page asks nothing more than before. What buyers see is the newest published version, stored or
// converted from the navigation page by the reading the editor has, so the site does not change on
// the day it moves to this read. Whether a link is live is asked of its owner on every drawing; a
// drawing is kept in the process for a few seconds (`SITE_MENU_MEMORY_MS`), by Market and language
// only, never by version: a publish, a hidden category or a paused product shows within a minute
// with the site's own 45 seconds.

const logger = new Logger('StorefrontPublicSiteMenus');

/** How long a drawing of both menus, and the languages of the site, are reused. */
export const SITE_MENU_MEMORY_MS = 15_000;
/** Languages x Markets this process serves; more only means more reads. */
const KEPT = 50;

/** A language code as the languages module writes it. */
const LANGUAGE = /^[a-z]{2,3}$/u;

export interface PublicSiteMenus {
  /** The language whose translations were used; null: the texts as the admin wrote them. */
  readonly language: string | null;
  /** The published version drawn (0: the default menu, nothing published yet). */
  readonly left: PublicLeftMenu & { readonly version: number };
  readonly browse: PublicBrowseMenu & { readonly version: number };
}

export type PublicSiteMenusFailure =
  /** The menus cannot be read now; the site shows its usual links and the top categories. */
  { readonly code: 'access.unavailable' };

/** What one process remembers between requests, held by the use case. */
export class PublicSiteMenuMemory {
  readonly menus: BriefMemory<PublicSiteMenus>;
  readonly languages: BriefMemory<readonly string[] | null>;

  constructor(clock: Clock) {
    this.menus = new BriefMemory(clock, SITE_MENU_MEMORY_MS, KEPT);
    this.languages = new BriefMemory(clock, SITE_MENU_MEMORY_MS, KEPT);
  }
}

const keyOf = (market: MarketContext, ...parts: readonly string[]): string =>
  [market.marketId, market.tenantId, ...parts].join('|');

/**
 * The asked language when buyers can read the site in it, else null: the default. So made-up codes
 * neither fill the memory nor ask for translations.
 */
async function languageOf(
  deps: PublicSiteMenuDependencies,
  memory: PublicSiteMenuMemory,
  context: CallContext,
  asked: unknown,
): Promise<string | null> {
  if (typeof asked !== 'string' || !LANGUAGE.test(asked)) return null;
  const languages = await memory.languages.read(keyOf(context.market), async () => {
    const value = await deps.siteTargets.languages(context);
    return { value, keep: value !== null };
  });
  return languages?.includes(asked) === true ? asked : null;
}

interface Published {
  readonly left: { readonly version: number; readonly document: LeftMenuDocument };
  readonly browse: { readonly version: number; readonly document: BrowseMenuDocument };
}

/** Both menus as buyers see them now, in one read-only unit. */
async function readPublished(
  deps: PublicSiteMenuDependencies,
  market: MarketContext,
): Promise<Result<Published, never>> {
  return deps.unitOfWork.run<Published, never>(
    market,
    async () => {
      const left = await publishedSiteMenu(deps, market, 'left');
      const browse = await publishedSiteMenu(deps, market, 'browse');
      return ok({
        left: { version: left.version, document: left.document as LeftMenuDocument },
        browse: { version: browse.version, document: browse.document as BrowseMenuDocument },
      });
    },
    { readOnly: true },
  );
}

/**
 * The targets whose owners are asked. A site path typed by hand may name an information page, so
 * then every information page is asked as well (the rule of `siteMenuLinkStatus`).
 */
function targetsOf({ left, browse }: Published): MenuTarget[] {
  const shown = [left.document, browse.document].flatMap((document) => siteMenuEntries(document));
  const targets = shown.map((entry) => entry.target);
  return targets.some((to) => to.kind === 'path')
    ? [...targets, ...FOOTER_INFO_PAGES.map(({ key }) => ({ kind: 'info-page' as const, key }))]
    : targets;
}

/** Draws both menus; kept only when every owner answered. */
async function drawMenus(
  deps: PublicSiteMenuDependencies,
  context: CallContext,
  language: string | null,
): Promise<{ readonly value: PublicSiteMenus; readonly keep: boolean }> {
  const { market } = context;
  const read = await readPublished(deps, market);
  if (!read.ok) throw new Error('storefront.site-menus-read-refused');
  const published = read.value;
  const targets = targetsOf(published);
  const pages = await deps.unitOfWork.run(
    market,
    async () => ok(await targetPageFacts(deps, market, targets)),
    { readOnly: true },
  );
  if (!pages.ok) throw new Error('storefront.site-menus-pages-refused');
  const [openPageFacts, catalog, translated] = await Promise.all([
    withOpenPages(deps, context, pages.value),
    siteCatalogFacts(deps, context, targets, language),
    language === null
      ? null
      : deps.pageTranslations.textsOf(
          context,
          language,
          SITE_MENUS.map((menu) => siteMenuTextPrefix(menu)),
        ),
  ]);
  const used = translated !== null && Object.keys(translated).length > 0;
  const sources = {
    facts: { ...openPageFacts, ...catalog },
    translated: used ? translated : null,
  };
  return {
    value: {
      language: used ? language : null,
      left: {
        version: published.left.version,
        ...publicLeftMenuOf(published.left.document, sources),
      },
      browse: {
        version: published.browse.version,
        ...publicBrowseMenuOf(published.browse.document, sources),
      },
    },
    keep: catalog.categories !== null && catalog.products !== null,
  };
}

/** Both menus of the buyer site, in `language` where translated. Rule `anonymous`. */
export async function viewPublicSiteMenus(
  deps: PublicSiteMenuDependencies,
  memory: PublicSiteMenuMemory,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<PublicSiteMenus, PublicSiteMenusFailure>> {
  try {
    const language = await languageOf(deps, memory, context, input?.language);
    return ok(
      await memory.menus.read(keyOf(context.market, language ?? ''), () =>
        drawMenus(deps, context, language),
      ),
    );
  } catch (error) {
    logger.error({
      msg: 'storefront.public-site-menus.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}

// ---- translations ---------------------------------------------------------------------------

export type SiteMenuTextsOutcome = {
  readonly code: 'storefront.site-menu-texts-synced';
  readonly texts: number;
};

export type SiteMenuTextsFailure =
  | { readonly code: 'access.denied' }
  /** The menus could not be read, or languages refused the texts (a fault): the delivery is retried. */
  | { readonly code: 'storefront.site-menu-translation-refused' };

/**
 * The handler `storefront.sync-site-menu-texts`: reads what buyers see of both menus now (not what
 * the event saw, so a late or repeated delivery converges) and makes the labels the admin wrote the
 * texts under `page.sm-left.` and `page.sm-browse.`. Rule `system`.
 */
export async function syncSiteMenuTexts(
  deps: PublicSiteMenuDependencies,
  context: CallContext,
): Promise<Result<SiteMenuTextsOutcome, SiteMenuTextsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const { market } = context;
  const refused = (outcome: string) => {
    logger.warn({
      msg: 'storefront.site-menu-translation-refused',
      outcome,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'storefront.site-menu-translation-refused' } as const);
  };
  const read = await readPublished(deps, market).catch(() => null);
  if (read === null || !read.ok) return refused('read-failed');
  let count = 0;
  for (const menu of SITE_MENUS) {
    const texts = siteMenuTextsOf(menu, read.value[menu].document);
    const answer = await deps.pageTranslations.sync(context, siteMenuTextPrefix(menu), texts);
    if (!answer.ok) return refused(answer.code);
    count += texts.length;
  }
  return ok({ code: 'storefront.site-menu-texts-synced', texts: count });
}
