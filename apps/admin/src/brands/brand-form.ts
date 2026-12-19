import {
  ALIAS_MAX,
  ALT_MAX,
  NAME_MAX,
  SUMMARY_MAX,
  type BrandDetail,
  type BrandPicture,
} from './types.ts';

// The brand page's form as state, the request bodies it makes and the checks that run before a
// request is sent (the API checks the same things and answers `validation.failed` with
// `details.fields`). The pictures are uploaded when chosen and only named here; the other
// spellings are saved by their own route after the content.

export interface BrandFormState {
  readonly name: string;
  readonly slug: string;
  readonly summary: string;
  readonly originCountry: string;
  readonly logo: BrandPicture | null;
  readonly logoAlt: string;
  readonly header: BrandPicture | null;
  readonly aliases: readonly string[];
}

export const EMPTY_FORM: BrandFormState = {
  name: '',
  slug: '',
  summary: '',
  originCountry: '',
  logo: null,
  logoAlt: '',
  header: null,
  aliases: [],
};

export const formOf = (brand: BrandDetail): BrandFormState => ({
  name: brand.name,
  slug: brand.slug,
  summary: brand.summary ?? '',
  originCountry: brand.originCountry ?? '',
  logo: brand.logo,
  logoAlt: brand.logoAlt ?? '',
  header: brand.header,
  aliases: brand.aliases,
});

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COUNTRY = /^[A-Z]{2}$/;

export type FieldName =
  'name' | 'slug' | 'summary' | 'originCountry' | 'logo' | 'logoAlt' | 'header';
export type FieldErrors = Partial<Record<FieldName, string>>;

/** Message keys under `brands.form.error` by field; empty when the form can be sent. */
export function checkForm(form: BrandFormState, slugEditable: boolean): FieldErrors {
  const errors: FieldErrors = {};
  const name = form.name.trim();
  if (name === '') errors.name = 'name-required';
  else if (name.length > NAME_MAX) errors.name = 'name-long';
  if (slugEditable && form.slug.trim() !== '' && !SLUG.test(form.slug.trim())) {
    errors.slug = 'slug-format';
  }
  if (form.summary.trim().length > SUMMARY_MAX) errors.summary = 'summary-long';
  if (form.originCountry !== '' && !COUNTRY.test(form.originCountry)) {
    errors.originCountry = 'country-format';
  }
  if (form.logo !== null && form.logoAlt.trim() === '') errors.logoAlt = 'alt-required';
  if (form.logoAlt.trim().length > ALT_MAX) errors.logoAlt = 'alt-long';
  return errors;
}

const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/**
 * The body of create and edit. An edit replaces the whole content, so an empty field is sent as
 * null (cleared). The slug is sent only while it can change. Without a logo its alt text goes too.
 */
export function bodyOf(form: BrandFormState, slugEditable: boolean): Record<string, unknown> {
  return {
    name: form.name.trim(),
    ...(slugEditable && form.slug.trim() !== '' ? { slug: form.slug.trim() } : {}),
    summary: orNull(form.summary),
    originCountry: form.originCountry === '' ? null : form.originCountry,
    logoImageId: form.logo?.imageId ?? null,
    logoAlt: form.logo === null ? null : orNull(form.logoAlt),
    headerImageId: form.header?.imageId ?? null,
  };
}

/** The parts of the content the brand route saves (everything but the other spellings). */
export function sameContent(a: BrandFormState, b: BrandFormState): boolean {
  return (
    a.name === b.name &&
    a.slug === b.slug &&
    a.summary === b.summary &&
    a.originCountry === b.originCountry &&
    a.logo?.imageId === b.logo?.imageId &&
    a.logoAlt === b.logoAlt &&
    a.header?.imageId === b.header?.imageId
  );
}

/** Two spellings are the same apart from case and runs of spaces (as the API compares them). */
export const sameSpelling = (a: string, b: string): boolean =>
  a.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en') ===
  b.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en');

export function sameAliases(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((alias, index) => alias === b[index]);
}

/**
 * One typed spelling added to the list, or the reason it is not (a key under
 * `brands.page.aliases.error`).
 */
export function addAlias(
  list: readonly string[],
  typed: string,
  name: string,
):
  | { readonly ok: true; readonly list: readonly string[] }
  | { readonly ok: false; readonly error: string } {
  const alias = typed.trim().replace(/\s+/gu, ' ');
  if (alias === '') return { ok: false, error: 'empty' };
  if (alias.length > NAME_MAX) return { ok: false, error: 'long' };
  if (!/\p{L}/u.test(alias)) return { ok: false, error: 'no-letters' };
  if (sameSpelling(alias, name)) return { ok: false, error: 'same-as-name' };
  if (list.some((other) => sameSpelling(other, alias))) return { ok: false, error: 'duplicate' };
  if (list.length >= ALIAS_MAX) return { ok: false, error: 'limit' };
  return { ok: true, list: [...list, alias] };
}

/**
 * The API's refused paths as form fields; an unknown path is dropped. A path refused for a word
 * that is not allowed says so (`blocked-term`, unified blocked words phase 4).
 */
export function fieldsOf(paths: readonly string[], blocked: readonly string[] = []): FieldErrors {
  const FIELD: Readonly<Record<string, FieldName>> = {
    name: 'name',
    slug: 'slug',
    summary: 'summary',
    originCountry: 'originCountry',
    logoImageId: 'logo',
    logoAlt: 'logoAlt',
    headerImageId: 'header',
  };
  const out: FieldErrors = {};
  for (const path of paths) {
    const field = FIELD[path];
    if (field !== undefined) out[field] = blocked.includes(path) ? 'blocked-term' : 'refused';
  }
  return out;
}
