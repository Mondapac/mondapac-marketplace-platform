import type { useTranslations } from 'next-intl';
import type { SearchSelectOption } from '@mondapac/ui';
import type { LinkPage } from '../../shared/picker/page-picker-field.tsx';
import type { PickerReads } from '../../shared/picker/picker-lookup.ts';
import type { MenuCode } from './menu-document.ts';
import type { LinkStatus, MenuLimits, MenuLink, MenuTarget } from './menu-types.ts';
import type { MenuFacts } from './use-menu-facts.ts';

export type MenuTranslate = ReturnType<typeof useTranslations<'content.mega-menus'>>;

/** What every part of the editor needs beside the piece of the document it edits. */
export interface MenuTools {
  readonly facts: MenuFacts;
  readonly limits: MenuLimits;
  /** Entries the menu may still take (150 in all). */
  readonly room: number;
  readonly disabled: boolean;
  /** Where a library picture is shown from: just uploaded, or the panel's relay. */
  readonly pictureUrl: (ref: string) => string;
  /** Null when this admin may not upload to the picture library. */
  readonly upload: {
    readonly csrfToken: string;
    readonly remember: (ref: string, preview: string) => void;
  } | null;
  /** The page list of another editor's own route (CMS › Menus); absent: the mega menus' one. */
  readonly pages?: PickerReads<LinkPage>;
}

export function errorText(
  t: MenuTranslate,
  code: MenuCode | null | undefined,
  max: number,
): string | undefined {
  if (code === null || code === undefined) return undefined;
  return code === 'too-long' ? t('error.too-long', { max }) : t(`error.${code}`);
}

/** The short warning beside an entry buyers do not get now, or null. */
export const statusNote = (t: MenuTranslate, status: LinkStatus | null): string | null =>
  status === null || status === 'live' ? null : t(`status.${status}`);

/** An entry's own label, or the live name of what it links to. */
export const nameOf = (
  entry: { readonly label: string | null; readonly target: MenuTarget | null },
  facts: MenuFacts,
  fallback: string,
): string => {
  const own = entry.label?.trim() ?? '';
  if (own !== '') return own;
  return entry.target === null ? fallback : facts.of(entry.target).name;
};

/** A link as a row of a list: its name, what it is and where it goes, and why buyers miss it. */
export function rowOfLink(link: MenuLink, tools: MenuTools, t: MenuTranslate): SearchSelectOption {
  const known = tools.facts.of(link.target);
  const note = statusNote(t, tools.facts.statusOf(link.id, link.target));
  return {
    value: link.id,
    label: nameOf(link, tools.facts, ''),
    description: known.detail,
    ...(link.target.kind === 'product' ? { image: known.picture } : {}),
    ...(note === null ? {} : { note }),
  };
}
