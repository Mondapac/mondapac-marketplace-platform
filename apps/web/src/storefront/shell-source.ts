import 'server-only';
import type { ApiRead } from './api.ts';
import { readOnce, topCategories, treeOf } from './category-tree.ts';
import { validSupportEmail } from '../assistant/assistant.ts';
import { footerDetailsOf, NO_FOOTER_DETAILS } from './footer-details.ts';
import { footerPageOf } from './footer-page.ts';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';
import { browseCategoriesOf, browseShortcutsOf, leftMenuOf } from './site-menus.ts';
import { popularSearchesOf } from './search-settings.ts';
import { siteLogoOf } from './site-logo.ts';
import { storefrontApiConfig } from './config.ts';
import { SAMPLE_CONTENT } from './sample-home.ts';
import type { StorefrontContent } from './types.ts';

// The shell's menu (Browse drawer, search panel, 404 pages) from the published site menus
// (`GET storefront/menus?language=`) and the live category tree (`GET catalog/categories`). The
// delivery area is not read here (it stays the sample's label until the deliver-to PR); the shell
// carries no sellers and no home sections. A failed or malformed read never breaks a page: the
// shell shows less, as below, and logs one line. With the API on no sample content is shown.
//
// Categories: the Browse menu's chosen list when it has a live one; else the live tree's top
// level; else none. Popular searches: the site search settings' list (`GET
// storefront/search-settings`), else none.
// Left menu: exactly the published live links; the usual links when there are none. Browse
// shortcuts: exactly the published live ones (none hides them); the usual ones when the menus read
// failed.

export interface ShellReads {
  readonly tree: ApiRead<unknown>;
  /** `GET storefront/menus?language=`: the left menu and the Browse menu. */
  readonly menus: ApiRead<unknown>;
  /** `GET storefront/search-settings?language=`; absent or failed shows no popular searches. */
  readonly searchSettings?: ApiRead<unknown>;
  /** `GET settings/public/footer`; absent or failed shows no social links and no ABN. */
  readonly footer?: ApiRead<unknown>;
  /** `GET storefront/footer?language=`; absent or failed draws the built-in footer. */
  readonly footerPage?: ApiRead<unknown>;
  /** `GET notifications/support-contact`; absent or failed keeps the built-in address. */
  readonly supportContact?: ApiRead<unknown>;
  /** `GET storefront/appearance`; absent or failed shows the built-in icon and store name. */
  readonly appearance?: ApiRead<unknown>;
}

/** The public read of the support address an admin set for the Market. */
export const SUPPORT_CONTACT_PATH = 'notifications/support-contact';

/** The support address of that read; null (absent, failed or not a plain address) keeps the built-in one. */
export function supportEmailOf(read: ApiRead<unknown> | undefined): string | null {
  const contact = read?.kind === 'ok' ? read.body : null;
  return typeof contact === 'object' && contact !== null && 'email' in contact
    ? validSupportEmail(contact.email)
    : null;
}

/** The shell content from the API's answers (see the rules above). */
export function shellFrom(
  reads: ShellReads,
  sample: StorefrontContent = SAMPLE_CONTENT,
  mediaOrigin: string | null = null,
): StorefrontContent {
  const rows = reads.tree.kind === 'ok' ? treeOf(reads.tree.body) : null;
  // Entries name categories by id, so they can only be read together with the tree.
  const chosen =
    rows !== null && reads.menus.kind === 'ok' ? browseCategoriesOf(reads.menus.body, rows) : null;
  // The left menu's entries carry their address, so they do not wait for the tree.
  const leftMenu = reads.menus.kind === 'ok' ? leftMenuOf(reads.menus.body) : [];
  const shortcuts = reads.menus.kind === 'ok' ? browseShortcutsOf(reads.menus.body) : null;
  const top = rows === null ? [] : topCategories(rows);
  const categories = chosen !== null && chosen.length > 0 ? chosen : top;
  const popularSearches =
    reads.searchSettings?.kind === 'ok' ? popularSearchesOf(reads.searchSettings.body) : [];
  // Only the delivery area is the sample's; no sample sellers or home sections leak.
  const footer =
    reads.footer?.kind === 'ok' ? footerDetailsOf(reads.footer.body) : NO_FOOTER_DETAILS;
  const footerPage = reads.footerPage?.kind === 'ok' ? footerPageOf(reads.footerPage.body) : null;
  const supportEmail = supportEmailOf(reads.supportContact);
  const logo =
    reads.appearance?.kind === 'ok' ? siteLogoOf(reads.appearance.body, mediaOrigin) : undefined;
  return {
    delivery: sample.delivery,
    popularSearches,
    categories,
    sellers: [],
    home: [],
    footer,
    ...(leftMenu.length === 0 ? {} : { leftMenu }),
    ...(shortcuts === null ? {} : { shortcuts }),
    ...(footerPage === null ? {} : { footerPage }),
    ...(supportEmail === null ? {} : { supportEmail }),
    ...(logo === undefined ? {} : { logo }),
  };
}

/** A read of one public route, as `apiGet` answers it. */
export type ShellReader = (path: string) => Promise<ApiRead<unknown>>;

const log = (line: Readonly<Record<string, unknown>>): void => {
  console.log(JSON.stringify(line));
};

/** The shell's content: from the API when API_BASE_URL is set, else the sample. */
export async function loadShellContent(
  read: ShellReader = readOnce,
  language: string = DEFAULT_LOCALE,
): Promise<StorefrontContent> {
  // Another language asks for the Reviewed translations of the footer, the menus' labels and the
  // popular searches; English texts stay where one is missing.
  const query =
    language !== DEFAULT_LOCALE && /^[a-z]{2,3}$/u.test(language)
      ? `?language=${encodeURIComponent(language)}`
      : '';
  const [tree, menus, searchSettings, footer, footerPage, supportContact, appearance] =
    await Promise.all([
      read('catalog/categories'),
      read(`storefront/menus${query}`),
      read(`storefront/search-settings${query}`),
      read('settings/public/footer'),
      read(`storefront/footer${query}`),
      read(SUPPORT_CONTACT_PATH),
      read('storefront/appearance'),
    ]);
  if (tree.kind === 'off' && menus.kind === 'off') return SAMPLE_CONTENT;
  const content = shellFrom(
    { tree, menus, searchSettings, footer, footerPage, supportContact, appearance },
    SAMPLE_CONTENT,
    storefrontApiConfig()?.imageOrigin ?? null,
  );
  // `apiGet` logs a refused or unreachable read; this line says the shell showed less.
  const rows = tree.kind === 'ok' ? treeOf(tree.body) : null;
  if (rows === null) log({ msg: 'storefront.shell-categories-unusable' });
  else if (menus.kind !== 'ok' || browseCategoriesOf(menus.body, rows) === null)
    log({ msg: 'storefront.shell-menus-unusable' });
  return content;
}
