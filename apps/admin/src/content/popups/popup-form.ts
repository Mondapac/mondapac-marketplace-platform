import { instantToLocal, localToInstant } from '../slides/zone-time.ts';
import {
  ALT_MAX,
  BENEFIT_MAX,
  BODY_MAX,
  CTA_MAX,
  CTA_PATH_ROOTS,
  DEFAULT_PRIORITY,
  DEFAULT_WINDOW_DAYS,
  DESCRIPTION_MAX,
  EYEBROW_MAX,
  HEADLINE_MAX,
  HOLDOUT_MAX,
  MAX_AREAS,
  MAX_BENEFITS,
  MAX_PAGES,
  MAX_WINDOW_DAYS,
  NAME_MAX,
  PAGE_NUMBER_MAX,
  PAGE_NUMBER_MIN,
  PRIORITY_MAX,
  PRIORITY_MIN,
  SCOPES_WITH_ID,
  currentVersion,
  namesOffer,
  type PopupAlignment,
  type PopupDetail,
  type PopupDevices,
  type PopupFormat,
  type PopupLayout,
  type PopupOfferRef,
  type PopupOfferView,
  type PopupPageScope,
  type PopupTrigger,
  type SignUpLook,
  type SignUpPictures,
} from './popup-types.ts';

// The popup editor as form state, the request body it makes and the checks that run before a
// request is sent. The API checks the same things and answers `validation.failed` with
// `details.fields`; those paths are mapped back onto the fields here.

export interface PageRow {
  /** A stable key for the row in the list (not sent). */
  readonly key: string;
  readonly scope: PopupPageScope;
  readonly scopeId: string;
  readonly includeSubcategories: boolean;
}

/** The pictures of a sign-up form in one language; the empty code: the Market's default language. */
export interface ArtRow {
  readonly language: string;
  /** Empty: none yet. */
  readonly pictureRef: string;
  readonly phoneRef: string;
  readonly description: string;
  /** There are no words on it; it counts only beside text ({@link isDecorative}). */
  readonly decorative: boolean;
}
export const newArtRow = (language = ''): ArtRow => ({
  language,
  pictureRef: '',
  phoneRef: '',
  description: '',
  decorative: false,
});

export interface PopupFormState {
  readonly format: PopupFormat;
  /** Chosen with the template when the popup was started; all but `card` are for a window only. */
  readonly layout: PopupLayout;
  readonly internalName: string;
  readonly eyebrow: string;
  readonly headline: string;
  readonly body: string;
  /** The lines of a sign-up form, always {@link MAX_BENEFITS}; an empty one is not sent. */
  readonly benefits: readonly string[];
  /** Of a sign-up form. */
  readonly look: SignUpLook;
  /** Its pictures, the default language first and always there; kept while the look is `text`. */
  readonly art: readonly ArtRow[];
  readonly ctaLabel: string;
  readonly ctaPath: string;
  readonly dismissLabel: string;
  readonly imageRef: string;
  readonly alt: string;
  /** The picture phones show instead of `imageRef`; empty: the same one. */
  readonly phoneRef: string;
  readonly decorative: boolean;
  /** The designed picture of the `picture` layout and its tall one for phones; empty: none yet. */
  readonly pictureRef: string;
  readonly picturePhoneRef: string;
  readonly description: string;
  /** Whether that picture opens a page, and which. */
  readonly linked: boolean;
  readonly linkPath: string;
  /** The linked offer, sent on every save; null: none. */
  readonly offer: PopupOfferRef | null;
  /** Where the text of a top bar stands; sent for a top bar only. */
  readonly alignment: PopupAlignment;
  /** Of a sign-up form: the per cent of guests that never sees it. */
  readonly holdoutPercent: string;
  readonly devices: PopupDevices;
  /** Delivery area codes, one per line or separated by commas. */
  readonly areas: string;
  readonly pages: readonly PageRow[];
  readonly trigger: PopupTrigger;
  readonly delaySeconds: string;
  /** Of a sign-up form: the page of the visit it opens from. */
  readonly pageNumber: string;
  readonly restDays: string;
  /** No rest: a closed popup is never shown to that browser again. */
  readonly neverAgain: boolean;
  readonly maxViews: string;
  readonly priority: string;
  readonly startsAt: string;
  readonly endsAt: string;
  /** No end date (a sign-up form only); `endsAt` is kept for when it is turned off again. */
  readonly noEnd: boolean;
  /** End with the linked offer; it counts only beside one that can end ({@link followsOffer}). */
  readonly endsWithOffer: boolean;
}

const benefitRows = (lines: readonly string[]): string[] =>
  Array.from({ length: MAX_BENEFITS }, (_, index) => lines[index] ?? '');

const artRowOf = (language: string, pictures: SignUpPictures): ArtRow => ({
  language,
  pictureRef: pictures.desktop.ref,
  phoneRef: pictures.phone?.ref ?? '',
  description: pictures.description ?? '',
  decorative: pictures.description === null,
});

/** Whether a picture says nothing: a designed one always does. */
export const isDecorative = (look: SignUpLook, row: ArtRow): boolean =>
  look === 'picture-text' && row.decorative;

const DAY_MS = 24 * 60 * 60 * 1000;

let rowCounter = 0;
export const newRow = (scope: PopupPageScope = 'home'): PageRow => ({
  key: `row-${(rowCounter += 1)}`,
  scope,
  scopeId: '',
  includeSubcategories: false,
});

/** The end a popup starts with: some weeks after its start. */
const firstEnd = (start: number, zone: string): string =>
  instantToLocal(new Date(start + DEFAULT_WINDOW_DAYS * DAY_MS).toISOString(), zone);

/** A new popup: a modal for the home page, shown after 8 seconds, resting 7 days. */
export function emptyForm(now: Date, zone: string): PopupFormState {
  return {
    format: 'modal',
    layout: 'card',
    internalName: '',
    eyebrow: '',
    headline: '',
    body: '',
    benefits: benefitRows([]),
    look: 'text',
    art: [newArtRow()],
    ctaLabel: '',
    ctaPath: '/offers',
    dismissLabel: '',
    imageRef: '',
    alt: '',
    phoneRef: '',
    decorative: false,
    pictureRef: '',
    picturePhoneRef: '',
    description: '',
    linked: true,
    linkPath: '',
    offer: null,
    alignment: 'center',
    holdoutPercent: String(HOLDOUT_MAX),
    devices: 'all',
    areas: '',
    pages: [newRow('home')],
    trigger: 'delay',
    delaySeconds: '8',
    pageNumber: '3',
    restDays: '7',
    neverAgain: false,
    maxViews: '3',
    priority: String(DEFAULT_PRIORITY),
    startsAt: instantToLocal(now.toISOString(), zone),
    endsAt: firstEnd(now.getTime(), zone),
    noEnd: false,
    endsWithOffer: false,
  };
}

export function formOf(popup: PopupDetail, zone: string): PopupFormState {
  const version = currentVersion(popup);
  const content = version?.content ?? null;
  const targeting = version?.targeting ?? null;
  const timing = version?.timing ?? null;
  const picture = content?.picture ?? null;
  const art = content?.art ?? null;
  const { startsAt, endsAt, noEnd = false } = version ?? popup;
  return {
    format: popup.format,
    layout: content?.layout ?? 'card',
    internalName: version?.internalName ?? popup.internalName,
    eyebrow: content?.eyebrow ?? '',
    headline: content?.headline ?? '',
    body: content?.body ?? '',
    benefits: benefitRows(content?.benefits ?? []),
    look: content?.look ?? 'text',
    art:
      art === null
        ? [newArtRow()]
        : [
            artRowOf('', art),
            ...Object.entries(art.byLanguage).map(([language, own]) => artRowOf(language, own)),
          ],
    ctaLabel: content?.ctaLabel ?? '',
    ctaPath: content?.ctaPath ?? '/offers',
    dismissLabel: content?.dismissLabel ?? '',
    imageRef: content?.image?.ref ?? '',
    alt: content?.image?.alt ?? '',
    phoneRef: content?.image?.phone?.ref ?? '',
    decorative: content?.image?.decorative ?? false,
    pictureRef: picture?.desktop.ref ?? '',
    picturePhoneRef: picture?.phone?.ref ?? '',
    description: picture?.description ?? '',
    linked: picture === null || picture.linkPath !== null,
    linkPath: picture?.linkPath ?? '',
    offer: content?.offer ?? null,
    alignment: content?.alignment ?? 'center',
    holdoutPercent: String(targeting?.holdoutPercent ?? HOLDOUT_MAX),
    devices: targeting?.devices ?? 'all',
    areas: (targeting?.areas ?? []).join('\n'),
    pages:
      targeting === null || targeting.pages.length === 0
        ? [newRow('home')]
        : targeting.pages.map((page) => ({
            ...newRow(page.scope),
            scopeId: page.scopeId ?? '',
            includeSubcategories: page.includeSubcategories,
          })),
    trigger: timing?.trigger ?? 'delay',
    delaySeconds: String(timing?.delaySeconds ?? 8),
    pageNumber: String(timing?.pageNumber ?? 3),
    restDays: timing?.restDays === null ? '7' : String(timing?.restDays ?? 7),
    neverAgain: timing !== null && timing.restDays === null,
    maxViews: String(timing?.maxViews ?? 3),
    priority: String(version?.priority ?? popup.priority),
    startsAt: instantToLocal(startsAt, zone),
    endsAt: noEnd ? firstEnd(Date.parse(startsAt), zone) : instantToLocal(endsAt, zone),
    noEnd,
    endsWithOffer: version?.endsWithOffer ?? false,
  };
}

/** Whether the popup ends with its offer: asked for, and beside an offer that can end. */
export const followsOffer = (form: Pick<PopupFormState, 'endsWithOffer' | 'offer'>): boolean =>
  form.endsWithOffer &&
  form.offer !== null &&
  form.offer.kind !== 'first-order' &&
  namesOffer(form.offer);

/**
 * The form with the end approval would give it now: the offer's, at most 90 days after the start
 * (what the API's `offerEndAt` does). The end as it stands while the offer could not be read, or
 * when the popup has an end of its own.
 */
export function withOfferEnd(
  form: PopupFormState,
  offer: PopupOfferView | undefined,
  zone: string,
): PopupFormState {
  const start = localToInstant(form.startsAt, zone);
  if (!followsOffer(form) || offer?.status !== 'found' || start === null) return form;
  const latest = Date.parse(start) + MAX_WINDOW_DAYS * DAY_MS;
  const end = offer.endsAt === null ? latest : Math.min(Date.parse(offer.endsAt), latest);
  return { ...form, endsAt: instantToLocal(new Date(end).toISOString(), zone) };
}

/** Whether two forms hold the same values (a row's key is not a value). */
const valuesOf = (form: PopupFormState): string =>
  JSON.stringify({
    ...form,
    // Their order means nothing: a page taken out and put back is no change.
    pages: form.pages
      .map((row) => [row.scope, row.scopeId, row.includeSubcategories].join('|'))
      .sort(),
  });
export const sameForm = (a: PopupFormState, b: PopupFormState): boolean =>
  valuesOf(a) === valuesOf(b);

/** Characters as the API counts them (code points, after trimming). */
export const countOf = (value: string): number => Array.from(value.trim()).length;

/** The field of each line of a sign-up form. */
export const BENEFIT_FIELDS = ['benefit1', 'benefit2', 'benefit3'] as const;

/** The fields of one language's pictures: `art.fa.phone`, `art.main.picture`. */
export type ArtPart = 'picture' | 'phone' | 'description';
export type ArtField = `art.${string}.${ArtPart}`;
export const artField = (language: string, part: ArtPart): ArtField =>
  `art.${language === '' ? 'main' : language}.${part}`;

export type FormField =
  | ArtField
  | (typeof BENEFIT_FIELDS)[number]
  | 'internalName'
  | 'eyebrow'
  | 'headline'
  | 'body'
  | 'ctaLabel'
  | 'ctaPath'
  | 'dismissLabel'
  | 'imageRef'
  | 'phoneRef'
  | 'alt'
  | 'pictureRef'
  | 'picturePhoneRef'
  | 'description'
  | 'linkPath'
  | 'offer'
  | 'holdoutPercent'
  | 'areas'
  | 'pages'
  | 'trigger'
  | 'delaySeconds'
  | 'pageNumber'
  | 'restDays'
  | 'maxViews'
  | 'priority'
  | 'startsAt'
  | 'endsAt';

export type FieldCode =
  | 'required'
  | 'length'
  | 'markup'
  | 'url'
  | 'format'
  | 'path'
  | 'range'
  | 'count'
  | 'duplicate'
  | 'before-start'
  | 'too-long'
  | 'not-allowed'
  | 'gone'
  | 'shape'
  | 'too-large'
  | 'no-cap'
  | 'invalid';

export type FieldErrors = { readonly [K in FormField]?: FieldCode };
/** A problem of one page row, by the row's key. */
export type RowErrors = Readonly<Record<string, FieldCode>>;

const MARKUP = /[<>]/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const isUuid = (value: string): boolean => UUID.test(value.trim());

/** Whether a button path is a site path of the allowed first segments (as the API checks it). */
export function ctaPathAllowed(value: string): boolean {
  if (!/^\/[^\s\\]*$/u.test(value) || value.startsWith('//') || value.includes('..')) {
    return false;
  }
  const root = value.slice(1).split(/[/?]/u)[0] ?? '';
  return CTA_PATH_ROOTS.includes(root);
}

/** A service area's code (apps/api `AREA_CODE`): an area has no other id. */
const AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;
export const areaCodes = (areas: string): string[] =>
  areas
    .split(/[\s,]+/u)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '');

const whole = (value: string): number | null => {
  const trimmed = value.trim();
  return /^\d{1,4}$/u.test(trimmed) ? Number(trimmed) : null;
};

function rangeProblem(value: string, min: number, max: number): FieldCode | undefined {
  const number = whole(value);
  return number === null || number < min || number > max ? 'range' : undefined;
}

function textProblem(value: string, max: number, optional: boolean): FieldCode | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return optional ? undefined : 'required';
  if (MARKUP.test(trimmed)) return 'markup';
  if (Array.from(trimmed).length > max) return 'length';
  return undefined;
}

/**
 * Whether the popup may open on this trigger: "leaving" needs a mouse that leaves the window, so it
 * is for popup windows on desktops (the API checks the same).
 */
export const triggerAllowed = (
  trigger: PopupTrigger,
  form: Pick<PopupFormState, 'format' | 'devices'>,
): boolean => trigger !== 'exit-intent' || (form.format === 'modal' && form.devices !== 'mobile');

/** Whether a popup that opens this way waits some seconds after the page is ready. */
export const waits = (trigger: PopupTrigger): boolean =>
  trigger === 'delay' || trigger === 'page-number';

export interface Checked {
  readonly fields: FieldErrors;
  readonly rows: RowErrors;
}

export function validate(form: PopupFormState, zone: string): Checked {
  const fields: { -readonly [K in FormField]?: FieldCode } = {};
  const rows: Record<string, FieldCode> = {};
  const set = (field: FormField, code: FieldCode | undefined) => {
    if (code !== undefined) fields[field] = code;
  };
  set('internalName', textProblem(form.internalName, NAME_MAX, false));
  set('dismissLabel', textProblem(form.dismissLabel, CTA_MAX, true));
  if (form.layout === 'picture') {
    set('pictureRef', form.pictureRef === '' ? 'required' : undefined);
    set('description', textProblem(form.description, DESCRIPTION_MAX, false));
    set('linkPath', !form.linked || ctaPathAllowed(form.linkPath.trim()) ? undefined : 'path');
  } else if (form.layout === 'sign-up') {
    set('headline', textProblem(form.headline, HEADLINE_MAX, false));
    set('body', textProblem(form.body, BODY_MAX, true));
    const lines = form.benefits.map((line) => line.trim());
    BENEFIT_FIELDS.forEach((field, index) => {
      const line = lines[index] ?? '';
      const again = line !== '' && lines.indexOf(line) < index;
      set(field, again ? 'duplicate' : textProblem(line, BENEFIT_MAX, true));
    });
    for (const row of form.look === 'text' ? [] : form.art) {
      const at = (part: ArtPart) => artField(row.language, part);
      set(at('picture'), row.pictureRef === '' ? 'required' : undefined);
      if (!isDecorative(form.look, row)) {
        set(at('description'), textProblem(row.description, DESCRIPTION_MAX, false));
      }
    }
    set('holdoutPercent', rangeProblem(form.holdoutPercent, 0, HOLDOUT_MAX));
    set('pageNumber', rangeProblem(form.pageNumber, PAGE_NUMBER_MIN, PAGE_NUMBER_MAX));
  } else {
    set('eyebrow', textProblem(form.eyebrow, EYEBROW_MAX, true));
    set('headline', textProblem(form.headline, HEADLINE_MAX, false));
    set('body', textProblem(form.body, BODY_MAX, true));
    set('ctaLabel', textProblem(form.ctaLabel, CTA_MAX, false));
    set('ctaPath', ctaPathAllowed(form.ctaPath.trim()) ? undefined : 'path');
    if (form.imageRef !== '' && !form.decorative) set('alt', textProblem(form.alt, ALT_MAX, false));
  }

  // A kind was chosen, but not yet which platform offer or product.
  if (form.offer !== null && !namesOffer(form.offer)) fields.offer = 'required';

  const codes = areaCodes(form.areas);
  if (codes.length > MAX_AREAS) fields.areas = 'count';
  else if (codes.some((code) => !AREA_CODE.test(code))) fields.areas = 'format';
  else if (new Set(codes).size !== codes.length) fields.areas = 'duplicate';

  if (form.pages.length < 1 || form.pages.length > MAX_PAGES) fields.pages = 'count';
  const seen = new Set<string>();
  for (const row of form.pages) {
    const id = row.scopeId.trim().toLowerCase();
    const needsId = row.scope === 'seller' || row.scope === 'landing';
    // "Include subcategories" needs its category; without one the row means every category page.
    const oneCategory = row.scope === 'category' && row.includeSubcategories;
    if ((needsId || oneCategory) && id === '') rows[row.key] = 'required';
    else if (id !== '' && !UUID.test(id)) rows[row.key] = 'format';
    else if (seen.has(`${row.scope}|${id}`)) rows[row.key] = 'duplicate';
    seen.add(`${row.scope}|${id}`);
  }

  if (!triggerAllowed(form.trigger, form)) fields.trigger = 'not-allowed';
  if (waits(form.trigger)) set('delaySeconds', rangeProblem(form.delaySeconds, 0, 60));
  if (!form.neverAgain) {
    const rest = whole(form.restDays);
    if (rest === null || rest < 1 || rest > 30) fields.restDays = 'range';
  }
  const views = whole(form.maxViews);
  if (views === null || views < 1 || views > 10) fields.maxViews = 'range';
  const priority = whole(form.priority);
  if (priority === null || priority < PRIORITY_MIN || priority > PRIORITY_MAX) {
    fields.priority = 'range';
  }

  const startIso = localToInstant(form.startsAt, zone);
  const endIso = localToInstant(form.endsAt, zone);
  if (form.startsAt === '') fields.startsAt = 'required';
  else if (startIso === null) fields.startsAt = 'format';
  if (form.noEnd) return { fields, rows };
  if (form.endsAt === '') fields.endsAt = 'required';
  else if (endIso === null) fields.endsAt = 'format';
  if (startIso !== null && endIso !== null) {
    const span = Date.parse(endIso) - Date.parse(startIso);
    if (span <= 0) fields.endsAt = 'before-start';
    else if (span > MAX_WINDOW_DAYS * 24 * 60 * 60 * 1000) fields.endsAt = 'too-long';
  }
  return { fields, rows };
}

export const hasErrors = (checked: Checked): boolean =>
  Object.keys(checked.fields).length > 0 || Object.keys(checked.rows).length > 0;

const clean = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const refOf = (ref: string): { readonly ref: string } | null => (ref === '' ? null : { ref });

/** One line for a screen reader; the API refuses a line break. */
const oneLine = (value: string): string => value.trim().replace(/\s+/gu, ' ');

/** The pictures of a sign-up form as the API takes them; null for a form of text alone. */
function artOf({ look, art }: PopupFormState): Record<string, unknown> | null {
  if (look === 'text') return null;
  const picturesOf = (row: ArtRow) => ({
    desktop: refOf(row.pictureRef),
    phone: refOf(row.phoneRef),
    description: isDecorative(look, row) ? null : oneLine(row.description),
  });
  const [main = newArtRow(), ...others] = art;
  return {
    ...picturesOf(main),
    byLanguage: Object.fromEntries(others.map((row) => [row.language, picturesOf(row)])),
  };
}

/** What buyers see: the fields of the popup's own layout only, as the API refuses the others. */
function contentOf(form: PopupFormState): Record<string, unknown> {
  const dismissLabel = clean(form.dismissLabel);
  if (form.layout === 'picture') {
    return {
      layout: 'picture',
      picture: {
        desktop: refOf(form.pictureRef),
        phone: refOf(form.picturePhoneRef),
        description: oneLine(form.description),
        linkPath: form.linked ? form.linkPath.trim() : null,
      },
      dismissLabel,
      offer: form.offer,
    };
  }
  if (form.layout === 'sign-up') {
    return {
      layout: 'sign-up',
      headline: form.headline.trim(),
      body: clean(form.body),
      benefits: form.benefits.flatMap((line) => clean(line) ?? []),
      look: form.look,
      art: artOf(form),
      dismissLabel,
      // The server writes its amount and terms into the form at the save.
      offer: form.offer,
    };
  }
  return {
    eyebrow: clean(form.eyebrow),
    headline: form.headline.trim(),
    body: clean(form.body),
    ctaLabel: form.ctaLabel.trim(),
    ctaPath: form.ctaPath.trim(),
    dismissLabel,
    image:
      form.imageRef === ''
        ? null
        : {
            ref: form.imageRef,
            alt: form.decorative ? '' : form.alt.trim(),
            decorative: form.decorative,
            phone: refOf(form.phoneRef),
          },
    offer: form.offer,
    ...(form.format === 'top-bar' ? { alignment: form.alignment } : {}),
  };
}

/** The body of create (with `format`) or of a whole-draft change (the format is the popup's own). */
export function requestOf(
  form: PopupFormState,
  zone: string,
  creating: boolean,
): Record<string, unknown> | null {
  const startsAt = localToInstant(form.startsAt, zone);
  const endsAt = localToInstant(form.endsAt, zone);
  if (startsAt === null || (endsAt === null && !form.noEnd)) return null;
  const signUp = form.layout === 'sign-up';
  return {
    ...(creating ? { format: form.format } : {}),
    internalName: form.internalName.trim(),
    content: contentOf(form),
    targeting: {
      audience: signUp ? 'guests' : 'everyone',
      ...(signUp ? { holdoutPercent: whole(form.holdoutPercent) ?? HOLDOUT_MAX } : {}),
      devices: form.devices,
      areas: areaCodes(form.areas),
      pages: form.pages.map((row) => {
        const id = row.scopeId.trim().toLowerCase();
        return {
          scope: row.scope,
          ...(SCOPES_WITH_ID.includes(row.scope) && id !== '' ? { scopeId: id } : {}),
          ...(row.scope === 'category' && id !== ''
            ? { includeSubcategories: row.includeSubcategories }
            : {}),
        };
      }),
    },
    timing: {
      trigger: form.trigger,
      ...(waits(form.trigger) ? { delaySeconds: whole(form.delaySeconds) ?? 0 } : {}),
      ...(signUp ? { pageNumber: whole(form.pageNumber) ?? 3 } : {}),
      restDays: form.neverAgain ? null : (whole(form.restDays) ?? 7),
      maxViews: whole(form.maxViews) ?? 3,
    },
    priority: whole(form.priority) ?? DEFAULT_PRIORITY,
    startsAt,
    ...(form.noEnd ? { noEnd: true } : { endsAt }),
    endsWithOffer: followsOffer(form),
  };
}

const API_FIELDS: Readonly<Record<string, FormField>> = {
  internalName: 'internalName',
  'content.eyebrow': 'eyebrow',
  'content.headline': 'headline',
  'content.body': 'body',
  'content.ctaLabel': 'ctaLabel',
  'content.ctaPath': 'ctaPath',
  'content.dismissLabel': 'dismissLabel',
  'content.image': 'imageRef',
  'content.image.ref': 'imageRef',
  'content.image.alt': 'alt',
  'content.image.decorative': 'alt',
  'content.image.phone': 'phoneRef',
  'content.image.phone.ref': 'phoneRef',
  'content.picture': 'pictureRef',
  'content.picture.desktop': 'pictureRef',
  'content.picture.desktop.ref': 'pictureRef',
  'content.picture.phone': 'picturePhoneRef',
  'content.picture.phone.ref': 'picturePhoneRef',
  'content.picture.description': 'description',
  'content.picture.linkPath': 'linkPath',
  'content.offer': 'offer',
  'content.offer.kind': 'offer',
  'content.offer.id': 'offer',
  'content.offer.productId': 'offer',
  'targeting.holdoutPercent': 'holdoutPercent',
  'targeting.areas': 'areas',
  'targeting.pages': 'pages',
  'timing.trigger': 'trigger',
  'timing.delaySeconds': 'delaySeconds',
  'timing.pageNumber': 'pageNumber',
  'timing.restDays': 'restDays',
  'timing.maxViews': 'maxViews',
  priority: 'priority',
  startsAt: 'startsAt',
  endsAt: 'endsAt',
  noEnd: 'endsAt',
  endsWithOffer: 'endsAt',
};

const API_CODES: Readonly<Record<string, FieldCode>> = {
  required: 'required',
  length: 'length',
  markup: 'markup',
  url: 'url',
  format: 'format',
  path: 'path',
  range: 'range',
  count: 'count',
  duplicate: 'duplicate',
  'before-start': 'before-start',
  'too-long': 'too-long',
  'not-allowed': 'not-allowed',
  'not-allowed-here': 'not-allowed',
  'desktop-only': 'not-allowed',
  // Only a picture is looked up by the API: one that is not in the library.
  'not-found': 'gone',
  // It is there, but was not uploaded in the shape this place needs.
  shape: 'shape',
  'no-cap': 'no-cap',
  'too-large': 'too-large',
};

/** `content.art.byLanguage.fa.desktop.ref` as the field it was typed in; undefined: no such one. */
function artFieldOf(
  form: PopupFormState,
  problem: { readonly path: string; readonly code: string },
): FormField | undefined {
  const { path } = problem;
  const found =
    /^content\.art(?:\.byLanguage\.([^.]+))?(?:\.(desktop|phone|description))?(?:\.ref)?$/u.exec(
      path,
    );
  if (found === null) return undefined;
  const [, language = '', part = 'desktop'] = found;
  if (path === 'content.art' && problem.code === 'too-large') {
    // The descriptions make the size: the first one there is to shorten.
    const row = form.art.find((each) => !isDecorative(form.look, each));
    return artField(row?.language ?? '', row === undefined ? 'picture' : 'description');
  }
  // The list itself, not a language of it.
  if (path === 'content.art.byLanguage') return artField('', 'picture');
  return artField(language, part === 'desktop' ? 'picture' : (part as ArtPart));
}

export interface MappedProblems {
  readonly fields: FieldErrors;
  readonly rows: RowErrors;
  /** Problems this form has no field for. */
  readonly other: readonly { readonly path: string; readonly code: string }[];
}

/** The API's `details.fields` as errors of this form's fields and page rows. */
export function mapProblems(
  form: PopupFormState,
  problems: readonly { readonly path: string; readonly code: string }[],
): MappedProblems {
  const fields: { -readonly [K in FormField]?: FieldCode } = {};
  const rows: Record<string, FieldCode> = {};
  const other: { path: string; code: string }[] = [];
  for (const problem of problems) {
    const code = API_CODES[problem.code] ?? 'invalid';
    const pageRow = /^targeting\.pages\[(\d+)\]/u.exec(problem.path);
    if (pageRow !== null) {
      const row = form.pages[Number(pageRow[1])];
      if (row !== undefined && rows[row.key] === undefined) rows[row.key] = code;
      continue;
    }
    const line = /^content\.benefits\[(\d+)\]$/u.exec(problem.path);
    if (line !== null) {
      // The empty lines were not sent, so the API counts only the others.
      const sent = BENEFIT_FIELDS.filter((_, index) => form.benefits[index]?.trim() !== '');
      const at = sent[Number(line[1])];
      if (at !== undefined && fields[at] === undefined) fields[at] = code;
      continue;
    }
    // One field picks all the areas, so a problem of one of them is the field's.
    const field =
      API_FIELDS[problem.path.replace(/^targeting\.areas\[\d+\]$/u, 'targeting.areas')] ??
      artFieldOf(form, problem);
    if (field === undefined) other.push(problem);
    else if (fields[field] === undefined) fields[field] = code;
  }
  return { fields, rows, other };
}
