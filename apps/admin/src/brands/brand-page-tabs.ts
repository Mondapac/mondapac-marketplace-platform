import type { BrandFormState, FieldErrors, FieldName } from './brand-form.ts';

// The brand page's tabs (brands upgrade 1.1): which tabs a page has, which tab holds each field,
// which tabs have unsaved changes or mistakes, and the tab in the page address (?tab=…).

export const BRAND_TABS = [
  'details',
  'logo',
  'translations',
  'seo',
  'spellings',
  'history',
] as const;
export type BrandTab = (typeof BRAND_TABS)[number];

/** The tabs of a page: a new brand has no History yet. */
export const tabsOf = (isNew: boolean): readonly BrandTab[] =>
  isNew ? BRAND_TABS.filter((tab) => tab !== 'history') : BRAND_TABS;

/** The tab of `?tab=`, or Details for a missing or unknown one. */
export function tabOfParam(value: string | null | undefined, tabs: readonly BrandTab[]): BrandTab {
  return tabs.find((tab) => tab === value) ?? 'details';
}

/** The page address with this tab: Details is the page without `?tab=`. */
export function hrefWithTab(href: string, tab: BrandTab): string {
  const url = new URL(href);
  if (tab === 'details') url.searchParams.delete('tab');
  else url.searchParams.set('tab', tab);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The tab that holds a field of the form. The short description is the source text. */
export const TAB_OF_FIELD: Readonly<Record<FieldName, BrandTab>> = {
  name: 'details',
  slug: 'details',
  originCountry: 'details',
  summary: 'translations',
  logo: 'logo',
  logoAlt: 'logo',
  header: 'logo',
};

/** How many mistakes each tab holds. */
export function errorCounts(errors: FieldErrors): Partial<Record<BrandTab, number>> {
  const counts: Partial<Record<BrandTab, number>> = {};
  for (const [field, code] of Object.entries(errors)) {
    if (code === undefined) continue;
    const tab = TAB_OF_FIELD[field as FieldName];
    counts[tab] = (counts[tab] ?? 0) + 1;
  }
  return counts;
}

/** The first tab, in the page's order, that holds a mistake; null when there is none. */
export function firstErrorTab(
  errors: FieldErrors,
  tabs: readonly BrandTab[] = BRAND_TABS,
): BrandTab | null {
  const counts = errorCounts(errors);
  return tabs.find((tab) => (counts[tab] ?? 0) > 0) ?? null;
}

const samePicture = (a: BrandFormState['logo'], b: BrandFormState['logo']) =>
  (a?.imageId ?? null) === (b?.imageId ?? null);

/** The tabs whose fields differ from what is saved. */
export function dirtyTabs(form: BrandFormState, saved: BrandFormState): ReadonlySet<BrandTab> {
  const tabs = new Set<BrandTab>();
  if (form.name !== saved.name || form.slug !== saved.slug) tabs.add('details');
  if (form.originCountry !== saved.originCountry) tabs.add('details');
  if (form.summary !== saved.summary) tabs.add('translations');
  if (
    !samePicture(form.logo, saved.logo) ||
    !samePicture(form.header, saved.header) ||
    form.logoAlt !== saved.logoAlt
  ) {
    tabs.add('logo');
  }
  if (form.aliases.join('\n') !== saved.aliases.join('\n')) tabs.add('spellings');
  return tabs;
}

/**
 * One line of the «Ready for the site» list: done or not, the tab that completes it and the field
 * there that gets the focus (a CSS selector inside the tab).
 */
export interface ReadyItem {
  readonly id: 'logo' | 'header' | 'description';
  readonly done: boolean;
  readonly tab: BrandTab;
  readonly field: string;
}

/**
 * What the brand's page on the site has. The search text is not counted: it is always the automatic
 * text today (the brand's own search fields come with a later part of this upgrade), so the side
 * column shows it as a plain line.
 */
export function readyItems(form: BrandFormState): readonly ReadyItem[] {
  return [
    { id: 'logo', done: form.logo !== null, tab: 'logo', field: '[data-ready="logo"]' },
    { id: 'header', done: form.header !== null, tab: 'logo', field: '[data-ready="header"]' },
    {
      id: 'description',
      done: form.summary.trim() !== '',
      tab: 'translations',
      field: 'textarea[name="summary"]',
    },
  ];
}
