import { SLUG_MAX, SLUG_PATTERN, TITLE_MAX, type DynamicTemplate } from './page-types.ts';

// The form of "New page": plain values, the checks the API makes (storefront `parseNewPage`), and
// the body it takes. The API stays the judge: these checks only save a round trip.

/** Slugs a dynamic page may not take (storefront `RESERVED_SLUGS`, apps/api storefront domain/templates.ts: keep the two in step), so `/l/<slug>` is never a system word. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'home',
  'offers',
  'express',
  'category',
  'search',
  'product',
  'sellers',
  'seller',
  'cart',
  'checkout',
  'order-confirmation',
  'account',
  'navigation',
  'help',
  'help-delivery',
  'help-returns',
  'help-contact',
  'help-certificates',
  'about',
  'terms',
  'privacy',
  'cookies',
  'seller-guidelines',
  'seller-terms',
  'review-policy',
  'club',
  'sell-plans',
  'admin',
  'api',
  'c',
  'p',
  's',
  'l',
  'login',
  'sign-in',
  'sign-up',
  'orders',
  'plans',
  'membership',
  'new',
  'preview',
  'draft',
]);

export type FormField =
  'start' | 'copyOf' | 'template' | 'title' | 'slug' | 'linkedId' | 'startsAt' | 'endsAt';
export type FieldCode =
  'required' | 'too-long' | 'format' | 'reserved' | 'taken' | 'before-start' | 'invalid';
export type FieldErrors = Partial<Record<FormField, FieldCode>>;

/**
 * Where the page starts (page editor PR 3.1): `arrangement:<key>`, `saved:<layout id>`, `copy`
 * (of the page named by `copyOf`), `blank` (the template below) or '' (not chosen yet).
 */
export type StartChoice = string;
export const START_BLANK = 'blank';
export const START_COPY = 'copy';
export const arrangementStart = (key: string): StartChoice => `arrangement:${key}`;
export const savedStart = (id: string): StartChoice => `saved:${id}`;

export interface NewPageForm {
  readonly start: StartChoice;
  /** The landing page a copy starts from. */
  readonly copyOf: string;
  readonly template: DynamicTemplate | '';
  readonly title: string;
  readonly slug: string;
  /** True once the person typed in the slug field: the title no longer rewrites it. */
  readonly slugEdited: boolean;
  /** The category the page is linked to ('' none). */
  readonly linkedId: string;
  /** datetime-local values on the Market's clock; '' none. */
  readonly startsAt: string;
  readonly endsAt: string;
}

export const EMPTY_FORM: NewPageForm = {
  start: '',
  copyOf: '',
  template: '',
  title: '',
  slug: '',
  slugEdited: false,
  linkedId: '',
  startsAt: '',
  endsAt: '',
};

/** A slug from a title: lower case, letters and digits, single hyphens, at most 80 characters. */
export function slugOf(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return base.slice(0, SLUG_MAX).replace(/-+$/u, '');
}

export function validate(form: NewPageForm): FieldErrors {
  const errors: { -readonly [K in FormField]?: FieldCode } = {};
  if (form.start === '') errors.start = 'required';
  else if (form.start === START_COPY && form.copyOf === '') errors.copyOf = 'required';
  else if (form.start === START_BLANK && form.template === '') errors.template = 'required';
  const title = form.title.trim();
  if (title === '') errors.title = 'required';
  else if ([...title].length > TITLE_MAX) errors.title = 'too-long';
  if (form.slug === '') errors.slug = 'required';
  else if (form.slug.length > SLUG_MAX || !SLUG_PATTERN.test(form.slug)) errors.slug = 'format';
  else if (RESERVED_SLUGS.has(form.slug)) errors.slug = 'reserved';
  if (form.startsAt !== '' && form.endsAt !== '' && form.endsAt <= form.startsAt) {
    errors.endsAt = 'before-start';
  }
  return errors;
}

/** The API's field problems (`validation.failed` details) as form errors; the rest is `other`. */
export function mapProblems(
  problems: readonly { readonly path: string; readonly code: string }[],
): {
  readonly fields: FieldErrors;
  readonly other: readonly string[];
} {
  const fields: { -readonly [K in FormField]?: FieldCode } = {};
  const other: string[] = [];
  for (const { path, code } of problems) {
    const field: FormField | null =
      path === 'title'
        ? 'title'
        : path.startsWith('startFrom')
          ? path === 'startFrom.pageId'
            ? 'copyOf'
            : 'start'
          : path === 'slug'
            ? 'slug'
            : path === 'templateKey'
              ? 'template'
              : path === 'startsAt' || path === 'endsAt'
                ? path
                : path.startsWith('linked')
                  ? 'linkedId'
                  : null;
    if (field === null) {
      other.push(`${path}:${code}`);
      continue;
    }
    fields[field] =
      code === 'reserved'
        ? 'reserved'
        : code === 'required'
          ? 'required'
          : code === 'before-start'
            ? 'before-start'
            : code === 'format' && field === 'slug'
              ? 'format'
              : code === 'too-long' || code === 'max-length'
                ? 'too-long'
                : 'invalid';
  }
  return { fields, other };
}

/** The body of `POST storefront/admin/pages`; the live window is sent as instants. */
export function requestOf(
  form: NewPageForm,
  toInstant: (local: string) => string | null,
): Record<string, unknown> {
  return {
    ...startOf(form),
    title: form.title.trim(),
    slug: form.slug,
    linked: form.linkedId === '' ? null : { type: 'category', id: form.linkedId },
    startsAt: form.startsAt === '' ? null : toInstant(form.startsAt),
    endsAt: form.endsAt === '' ? null : toInstant(form.endsAt),
  };
}

/** The part of the body that says where the page starts. */
function startOf(form: NewPageForm): Record<string, unknown> {
  if (form.start.startsWith('arrangement:')) {
    return { startFrom: { kind: 'arrangement', key: form.start.slice('arrangement:'.length) } };
  }
  if (form.start.startsWith('saved:')) {
    return { startFrom: { kind: 'saved', layoutId: form.start.slice('saved:'.length) } };
  }
  if (form.start === START_COPY) return { startFrom: { kind: 'copy', pageId: form.copyOf } };
  return { templateKey: form.template };
}

export const sameForm = (a: NewPageForm, b: NewPageForm): boolean =>
  a.start === b.start &&
  a.copyOf === b.copyOf &&
  a.template === b.template &&
  a.title === b.title &&
  a.slug === b.slug &&
  a.linkedId === b.linkedId &&
  a.startsAt === b.startsAt &&
  a.endsAt === b.endsAt;
