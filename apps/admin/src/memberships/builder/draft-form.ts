import { decimalsOf } from '../../wallet/money.ts';
import type {
  Audience,
  ConditionGroup,
  ConditionTree,
  Library,
  Offer,
  Piece,
  PieceField,
  PieceUse,
  PlanContent,
} from './types.ts';

// A plan's draft while it is edited, and the check before it is sent. Every number is held as the
// text typed. An issue has the path the API gives the same field (`benefits.0.value.minimum`), so
// a refusal of the server lands on the same control. The API checks every rule again.

/** What a field holds while typed: text, a switch, a list of codes; anything else is kept as sent. */
export type FieldState = unknown;

export interface PieceForm {
  /** Names the row on screen only. */
  readonly uid: number;
  readonly key: string;
  readonly fields: Readonly<Record<string, FieldState>>;
  /** The value as read: sent back untouched for a piece this library does not have. */
  readonly raw: unknown;
}
export interface GroupForm {
  readonly uid: number;
  readonly mode: 'all' | 'any';
  readonly items: readonly PieceForm[];
}
export interface TreeForm {
  readonly mode: 'all' | 'any';
  readonly items: readonly (PieceForm | GroupForm)[];
}
export interface OfferForm {
  readonly uid: number;
  readonly kind: string;
  readonly price: string;
  readonly months: string;
  readonly trialDays: string;
  readonly capacity: string;
}
export interface DraftForm {
  /** The languages on show, the Market's default first. */
  readonly languages: readonly string[];
  readonly names: Readonly<Record<string, string>>;
  readonly descriptions: Readonly<Record<string, string>>;
  readonly tone: string;
  readonly visibility: string;
  readonly audience: TreeForm;
  /** The way in by conditions is on. Off sends no condition; what was typed stays until a reload. */
  readonly entryOn: boolean;
  readonly entry: TreeForm;
  readonly stay: TreeForm;
  readonly benefits: readonly PieceForm[];
  readonly lengthDays: string;
  readonly graceDays: string;
  readonly reminderDays: string;
  /** The offer kinds that are on. */
  readonly offersOn: readonly string[];
  readonly offers: readonly OfferForm[];
}

export type Issues = ReadonlyMap<string, string>;

export const PLAN_TABS = [
  'details',
  'audience',
  'ways-in',
  'benefits',
  'life-cycle',
  'review',
] as const;
export type PlanTab = (typeof PLAN_TABS)[number];

const LENGTH_DAYS_MAX = 3_660;
const GRACE_DAYS_MAX = 90;
const REMINDERS_MAX = 5;
const REMINDER_DAY_MAX = 90;
export const OFFER_BOUNDS = {
  months: { min: 1, max: 60 },
  trialDays: { min: 0, max: 365 },
  capacity: { min: 1, max: 1_000_000 },
} as const;
const OFFER_PRICE_MAX_MINOR = 1_000_000_000;

/** Offer kinds that are sold: they need a price. */
export const isSold = (kind: string): boolean => kind !== 'invite';

let lastUid = 0;
const uid = () => (lastUid += 1);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The text of a number field; anything else reads as empty. */
export const textOf = (state: FieldState): string => (typeof state === 'string' ? state : '');

export const isGroup = (item: PieceForm | GroupForm): item is GroupForm => 'items' in item;

// Numbers -------------------------------------------------------------------------------------

/** How many digits after the point an integer field shows: bps as percent, micro USD as dollars. */
const DECIMALS_OF_UNIT: Readonly<Record<string, number>> = { bps: 2, 'micro-usd': 6 };
const unitDecimals = (unit: string | undefined) => DECIMALS_OF_UNIT[unit ?? ''] ?? 0;

/** An integer of small units as a decimal text, without needless zeros ("1650" at 2: "16.5"). */
export function decimalText(value: number, decimals: number, keep = 0): string {
  if (decimals === 0) return String(value);
  const digits = String(value).padStart(decimals + 1, '0');
  const fraction = digits.slice(-decimals).replace(/0+$/, '').padEnd(keep, '0');
  return `${digits.slice(0, -decimals)}${fraction === '' ? '' : `.${fraction}`}`;
}

/** A decimal text as an integer of small units, or null. Exact: no floating point. */
export function unitsOf(text: string, decimals: number): number | null {
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(text.trim());
  if (match === null) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) return null;
  const units = Number(`${match[1]!}${fraction.padEnd(decimals, '0')}`);
  return Number.isSafeInteger(units) ? units : null;
}

const currencyDecimals = (currency: string) => decimalsOf(currency) ?? 2;
export const moneyText = (minor: number, currency: string): string => {
  const decimals = currencyDecimals(currency);
  return minor % 10 ** decimals === 0
    ? decimalText(minor, decimals)
    : decimalText(minor, decimals, decimals);
};

// Pieces --------------------------------------------------------------------------------------

function fieldState(field: PieceField, value: unknown, currency: string): FieldState {
  switch (field.type) {
    case 'integer':
      return typeof value === 'number' ? decimalText(value, unitDecimals(field.unit)) : '';
    case 'money':
      return isRecord(value) && typeof value.amountMinor === 'number'
        ? moneyText(value.amountMinor, currency)
        : '';
    case 'boolean':
      return value === true;
    case 'choice':
      return typeof value === 'string' ? value : '';
    case 'choices':
    case 'refs':
      return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : [];
    default:
      return value;
  }
}

function pieceForm(use: PieceUse, pieces: readonly Piece[], currency: string): PieceForm {
  const piece = pieces.find((each) => each.key === use.key);
  const value = isRecord(use.value) ? use.value : {};
  return {
    uid: uid(),
    key: use.key,
    raw: use.value,
    fields: Object.fromEntries(
      (piece?.fields ?? []).map((field) => [
        field.name,
        fieldState(field, value[field.name], currency),
      ]),
    ),
  };
}

/** A piece just added: empty numbers, the first choice when there is only one. */
export function newPiece(piece: Piece): PieceForm {
  return {
    uid: uid(),
    key: piece.key,
    raw: {},
    fields: Object.fromEntries(
      piece.fields.map((field): [string, FieldState] => {
        if (field.type === 'boolean') return [field.name, true];
        if (field.type === 'choice')
          return [field.name, field.options?.length === 1 ? field.options[0] : ''];
        if (field.type === 'choices' || field.type === 'refs') return [field.name, []];
        return [field.name, field.type === 'integer' || field.type === 'money' ? '' : null];
      }),
    ),
  };
}

export const newGroup = (first: PieceForm, mode: 'all' | 'any'): GroupForm => ({
  uid: uid(),
  mode,
  items: [first],
});
export const newOffer = (kind: string): OfferForm => ({
  uid: uid(),
  kind,
  price: '',
  months: '',
  trialDays: '0',
  capacity: '',
});

/** The value of one field to send, or undefined when what is typed does not fit. */
function fieldValue(field: PieceField, state: FieldState, currency: string): unknown {
  const empty = typeof state === 'string' && state.trim() === '';
  if (field.optional === true && empty) return null;
  switch (field.type) {
    case 'integer': {
      const units = unitsOf(textOf(state), unitDecimals(field.unit));
      const fits =
        units !== null && units >= (field.min ?? 0) && units <= (field.max ?? Number.MAX_VALUE);
      return fits ? units : undefined;
    }
    case 'money': {
      const amountMinor = unitsOf(textOf(state), currencyDecimals(currency));
      const fits =
        amountMinor !== null &&
        amountMinor >= (field.minMinor ?? 0) &&
        amountMinor <= (field.maxMinor ?? Number.MAX_VALUE);
      return fits ? { amountMinor, currency } : undefined;
    }
    case 'choice':
      return field.options?.includes(String(state)) === true ? state : undefined;
    case 'choices':
      return Array.isArray(state) && state.length >= (field.min ?? 0) ? state : undefined;
    case 'refs':
      return Array.isArray(state) &&
        state.length >= 1 &&
        state.length <= (field.max ?? Number.MAX_VALUE)
        ? state
        : undefined;
    default:
      return state;
  }
}

/** The value to send, and where it does not fit. A piece the library lacks goes back as it was. */
export function pieceValue(
  form: PieceForm,
  piece: Piece | undefined,
  currency: string,
): { readonly value: unknown; readonly bad: readonly string[] } {
  if (piece === undefined) return { value: form.raw, bad: [] };
  const bad: string[] = [];
  const value = Object.fromEntries(
    piece.fields.map((field) => {
      const sent = fieldValue(field, form.fields[field.name], currency);
      if (sent === undefined) bad.push(field.name);
      return [field.name, sent];
    }),
  );
  return { value, bad };
}

// The whole draft -----------------------------------------------------------------------------

const isGroupUse = (item: PieceUse | ConditionGroup): item is ConditionGroup => 'items' in item;

function treeForm(tree: ConditionTree, library: Library): TreeForm {
  const one = (use: PieceUse) => pieceForm(use, library.conditions, library.currency);
  return {
    mode: tree.mode,
    items: tree.items.map((item) =>
      isGroupUse(item) ? { uid: uid(), mode: item.mode, items: item.items.map(one) } : one(item),
    ),
  };
}

export function formOf(content: PlanContent, library: Library): DraftForm {
  const { names, descriptions, tone, visibility } = content.presentation;
  const others = [...new Set([...Object.keys(names), ...Object.keys(descriptions)])]
    .filter((code) => code !== library.defaultLocale)
    .sort();
  return {
    languages: [library.defaultLocale, ...others],
    names,
    descriptions,
    tone,
    visibility,
    audience: treeForm(content.audience, library),
    entryOn: content.entryConditions.items.length > 0,
    entry: treeForm(content.entryConditions, library),
    stay: treeForm(content.stayConditions, library),
    benefits: content.benefits.map((use) => pieceForm(use, library.benefits, library.currency)),
    lengthDays: content.lifeCycle.lengthDays === null ? '' : String(content.lifeCycle.lengthDays),
    graceDays: String(content.lifeCycle.graceDays),
    reminderDays: content.lifeCycle.reminderDays.join(', '),
    offersOn: [...new Set(content.offers.map((offer) => offer.kind))],
    offers: content.offers.map((offer) => ({
      uid: uid(),
      kind: offer.kind,
      price: offer.price === null ? '' : moneyText(offer.price.amountMinor, offer.price.currency),
      months: String(offer.months),
      trialDays: String(offer.trialDays),
      capacity: offer.capacity === null ? '' : String(offer.capacity),
    })),
  };
}

const wholeIn = (text: string, min: number, max: number): number | null => {
  const whole = unitsOf(text, 0);
  return whole !== null && whole >= min && whole <= max ? whole : null;
};

/** "30, 7" as days, largest first; null when one is not a day from 1 to 90 or is there twice. */
export function reminderDaysOf(text: string): readonly number[] | null {
  if (text.trim() === '') return [];
  const days = text.split(',').map((part) => wholeIn(part, 1, REMINDER_DAY_MAX));
  if (days.length > REMINDERS_MAX || days.includes(null) || new Set(days).size !== days.length) {
    return null;
  }
  return (days as number[]).sort((a, b) => b - a);
}

const written = (texts: Readonly<Record<string, string>>, languages: readonly string[]) =>
  Object.fromEntries(
    languages
      .map((code) => [code, (texts[code] ?? '').trim()] as const)
      .filter(([, text]) => text !== ''),
  );

/** The offers a save sends, in their order: those of a kind that is on. */
export const offersSent = (form: DraftForm): readonly OfferForm[] =>
  form.offers.filter((offer) => form.offersOn.includes(offer.kind));

/** The content a save sends, and every place that does not fit. */
export function contentOf(
  form: DraftForm,
  library: Library,
): { readonly content: PlanContent; readonly issues: Issues } {
  const issues = new Map<string, string>();
  const { currency, limits, defaultLocale } = library;
  const use = (item: PieceForm, pieces: readonly Piece[], path: string): PieceUse => {
    const piece = pieces.find((each) => each.key === item.key);
    const { value, bad } = pieceValue(item, piece, currency);
    for (const name of bad) issues.set(`${path}.value.${name}`, 'value');
    return { key: item.key, value };
  };
  const tree = (source: TreeForm, path: string): ConditionTree => {
    let total = 0;
    const items = source.items.map((item, index) => {
      const at = `${path}.items.${index}`;
      if (!isGroup(item)) {
        total += 1;
        return use(item, library.conditions, at);
      }
      total += item.items.length;
      return {
        mode: item.mode,
        items: item.items.map((inner, position) =>
          use(inner, library.conditions, `${at}.items.${position}`),
        ),
      };
    });
    if (total > limits.conditions) issues.set(path, 'too-many');
    return { mode: source.mode, items };
  };

  const names = written(form.names, form.languages);
  const descriptions = written(form.descriptions, form.languages);
  if (names[defaultLocale] === undefined)
    issues.set(`presentation.names.${defaultLocale}`, 'required');
  for (const [part, texts, max] of [
    ['names', names, limits.nameLength],
    ['descriptions', descriptions, limits.descriptionLength],
  ] as const) {
    for (const [code, text] of Object.entries(texts)) {
      if ([...text].length > max) issues.set(`presentation.${part}.${code}`, 'too-long');
    }
  }

  const entry = form.entryOn
    ? tree(form.entry, 'entryConditions')
    : { mode: form.entry.mode, items: [] };
  if (form.entryOn && entry.items.length === 0) issues.set('entryConditions', 'required');

  const lengthDays =
    form.lengthDays.trim() === '' ? null : wholeIn(form.lengthDays, 1, LENGTH_DAYS_MAX);
  if (form.lengthDays.trim() !== '' && lengthDays === null) {
    issues.set('lifeCycle.lengthDays', 'range');
  }
  const graceDays = wholeIn(form.graceDays, 0, GRACE_DAYS_MAX);
  if (graceDays === null) issues.set('lifeCycle.graceDays', 'range');
  const reminderDays = reminderDaysOf(form.reminderDays);
  if (reminderDays === null) issues.set('lifeCycle.reminderDays', 'value');

  for (const kind of form.offersOn) {
    if (!form.offers.some((offer) => offer.kind === kind)) issues.set(`offers.${kind}`, 'required');
  }
  const offers = offersSent(form).map((offer, index): Offer => {
    const path = `offers.${index}`;
    const sold = isSold(offer.kind);
    const amountMinor = unitsOf(offer.price, currencyDecimals(currency));
    const priced = amountMinor !== null && amountMinor >= 1 && amountMinor <= OFFER_PRICE_MAX_MINOR;
    if (sold && !priced) issues.set(`${path}.price`, 'value');
    const months = wholeIn(offer.months, OFFER_BOUNDS.months.min, OFFER_BOUNDS.months.max);
    if (months === null) issues.set(`${path}.months`, 'range');
    const trialDays = wholeIn(
      offer.trialDays,
      OFFER_BOUNDS.trialDays.min,
      OFFER_BOUNDS.trialDays.max,
    );
    if (trialDays === null) issues.set(`${path}.trialDays`, 'range');
    const capacity =
      offer.capacity.trim() === ''
        ? null
        : wholeIn(offer.capacity, OFFER_BOUNDS.capacity.min, OFFER_BOUNDS.capacity.max);
    if (offer.capacity.trim() !== '' && capacity === null) issues.set(`${path}.capacity`, 'range');
    return {
      kind: offer.kind,
      price: sold ? { amountMinor: amountMinor ?? 0, currency } : null,
      months: months ?? 0,
      trialDays: trialDays ?? 0,
      capacity,
    };
  });
  if (offers.length > limits.offers) issues.set('offers', 'too-many');

  return {
    issues,
    content: {
      presentation: { names, descriptions, tone: form.tone, visibility: form.visibility },
      audience: tree(form.audience, 'audience'),
      entryConditions: entry,
      stayConditions: tree(form.stay, 'stayConditions'),
      benefits: form.benefits.map((item, index) =>
        use(item, library.benefits, `benefits.${index}`),
      ),
      lifeCycle: { lengthDays, graceDays: graceDays ?? 0, reminderDays: reminderDays ?? [] },
      offers,
    },
  };
}

// Tabs ----------------------------------------------------------------------------------------

/** The tab that holds the field of an issue. */
export function tabOfPath(path: string): PlanTab {
  const part = path.split('.')[0];
  if (part === 'audience') return 'audience';
  if (part === 'entryConditions' || part === 'offers') return 'ways-in';
  if (part === 'benefits') return 'benefits';
  if (part === 'stayConditions' || part === 'lifeCycle') return 'life-cycle';
  return 'details';
}

export function errorCounts(issues: Issues): Partial<Record<PlanTab, number>> {
  const counts: Partial<Record<PlanTab, number>> = {};
  for (const path of issues.keys()) {
    const tab = tabOfPath(path);
    counts[tab] = (counts[tab] ?? 0) + 1;
  }
  return counts;
}

/** Text of a part of the form without the row names, to compare two states. */
const print = (part: unknown) =>
  JSON.stringify(part, (key, value: unknown) =>
    key === 'uid' || key === 'raw' ? undefined : value,
  );

const PARTS_OF_TAB: Readonly<Record<PlanTab, (form: DraftForm) => unknown>> = {
  details: (form) => [
    written(form.names, form.languages),
    written(form.descriptions, form.languages),
    form.tone,
    form.visibility,
  ],
  audience: (form) => form.audience,
  'ways-in': (form) => [form.entryOn, form.entry, [...form.offersOn].sort(), form.offers],
  benefits: (form) => form.benefits,
  'life-cycle': (form) => [form.stay, form.lengthDays, form.graceDays, form.reminderDays],
  review: () => null,
};

/** The tabs whose fields differ from what is saved. */
export const dirtyTabs = (form: DraftForm, saved: DraftForm): readonly PlanTab[] =>
  PLAN_TABS.filter((tab) => print(PARTS_OF_TAB[tab](form)) !== print(PARTS_OF_TAB[tab](saved)));

export const tabOfParam = (value: string | null | undefined): PlanTab =>
  PLAN_TABS.find((tab) => tab === value) ?? 'details';

/** The pieces of one side that this audience may use. */
export const piecesFor = (pieces: readonly Piece[], audience: Audience): readonly Piece[] =>
  pieces.filter((piece) => piece.audiences.includes(audience));
