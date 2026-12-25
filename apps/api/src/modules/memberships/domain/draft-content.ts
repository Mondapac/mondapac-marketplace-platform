import { parsePlainText } from '@mondapac/shared-kernel';
import type { ValueIssue } from './entitlements';
import { benefitPiece, parseBenefitValue } from './library/benefits';
import { conditionPiece } from './library/conditions';
import {
  isRecord,
  MONEY_MAX_MINOR,
  parsePieceValue,
  unknownFields,
  type PieceContext,
} from './library/piece';
import type { ProgramAudience } from './programs';
import {
  NO_CONDITIONS,
  OFFER_KINDS,
  plainContent,
  PLAN_TONES,
  PLAN_VISIBILITIES,
  type BenefitUse,
  type ConditionGroup,
  type ConditionTree,
  type ConditionUse,
  type DraftContent,
  type PlanLifeCycle,
  type PlanOffer,
  type PlanPresentation,
} from './version-content';

// The check of a draft before it is stored (ADR-0063 decisions 2 and 4). It is about shape and bounds
// only: a draft may hold a `planned` piece or stay incomplete; what may go live is the publish
// step's business (build PR 0.4).

export const MAX_CONDITIONS = 10;
export const MAX_BENEFITS = 20;
export const MAX_OFFERS = 10;
/** Room for every language of the supported-language registry; draft-content.spec checks it. */
export const MAX_LANGUAGES = 20;
export const NAME_MAX = 60;
export const DESCRIPTION_MAX = 500;

/** The most bytes each part may take as stored JSON: the CHECKs of the migration. */
const PART_MAX_BYTES = {
  presentation: 32_768,
  audience: 16_384,
  entryConditions: 16_384,
  stayConditions: 16_384,
  benefits: 32_768,
  lifeCycle: 4_096,
} as const;

/** The bytes of `value` as jsonb text, never less: PostgreSQL puts a space after each `,` and `:`. */
const storedBytes = (value: unknown): number =>
  Buffer.byteLength(JSON.stringify(value).replace(/[,:]/g, '$& '), 'utf8');

type Issues = ValueIssue[];
const FIELDS = [
  'presentation',
  'audience',
  'entryConditions',
  'stayConditions',
  'benefits',
  'lifeCycle',
  'offers',
] as const;

/** A closed object, or null with its issue. Unknown fields are reported and the rest is read. */
function closed(raw: unknown, allowed: readonly string[], path: string, issues: Issues) {
  if (!isRecord(raw)) {
    issues.push({ path, code: 'type' });
    return null;
  }
  issues.push(...unknownFields(raw, allowed, path));
  return raw;
}

function texts(raw: unknown, max: number, path: string, issues: Issues): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isRecord(raw)) {
    issues.push({ path, code: 'type' });
    return out;
  }
  const entries = Object.entries(raw);
  if (entries.length > MAX_LANGUAGES) {
    issues.push({ path, code: 'too-many' });
    return out;
  }
  for (const [language, value] of entries) {
    if (!/^[a-z]{2,3}$/.test(language)) {
      issues.push({ path, code: 'language' });
      continue;
    }
    const text = typeof value === 'string' ? value.trim() : '';
    if (text === '' || [...text].length > max || !parsePlainText(text).ok) {
      issues.push({ path: `${path}.${language}`, code: 'value' });
      continue;
    }
    out[language] = text;
  }
  return out;
}

function integer(
  raw: unknown,
  min: number,
  max: number,
  path: string,
  issues: Issues,
  optional = false,
): number | null {
  if (raw === null && optional) return null;
  if (!Number.isSafeInteger(raw)) issues.push({ path, code: 'type' });
  else if ((raw as number) < min || (raw as number) > max) issues.push({ path, code: 'range' });
  else return raw as number;
  return null;
}

function oneOf<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  path: string,
  issues: Issues,
): T {
  if ((allowed as readonly unknown[]).includes(raw)) return raw as T;
  issues.push({ path, code: 'value' });
  return allowed[0]!;
}

function presentation(raw: unknown, issues: Issues): PlanPresentation {
  const path = 'presentation';
  const value =
    closed(raw, ['names', 'descriptions', 'tone', 'visibility'], path, issues) ?? undefined;
  if (value === undefined) return plainContent('-', []).presentation;
  const names = texts(value.names, NAME_MAX, `${path}.names`, issues);
  if (isRecord(value.names) && Object.keys(value.names).length === 0) {
    issues.push({ path: `${path}.names`, code: 'required' });
  }
  return {
    names,
    descriptions: texts(value.descriptions, DESCRIPTION_MAX, `${path}.descriptions`, issues),
    tone: oneOf(value.tone, PLAN_TONES, `${path}.tone`, issues),
    visibility: oneOf(value.visibility, PLAN_VISIBILITIES, `${path}.visibility`, issues),
  };
}

function conditionTree(
  raw: unknown,
  path: string,
  audience: ProgramAudience,
  context: PieceContext,
  issues: Issues,
): ConditionTree {
  let total = 0;
  const use = (item: Record<string, unknown>, at: string): ConditionUse | null => {
    total += 1;
    issues.push(...unknownFields(item, ['key', 'value'], at));
    const piece = conditionPiece(item.key);
    if (piece === null || !piece.audiences.includes(audience)) {
      issues.push({ path: `${at}.key`, code: 'value' });
      return null;
    }
    const parsed = parsePieceValue(piece, item.value, `${at}.value`, context);
    if (!parsed.ok) {
      issues.push(...parsed.issues);
      return null;
    }
    return { key: piece.key, value: parsed.value };
  };
  const group = (value: unknown, at: string, depth: 1 | 2): ConditionTree => {
    const record = closed(value, ['mode', 'items'], at, issues);
    if (record === null) return NO_CONDITIONS;
    const mode = oneOf(record.mode, ['all', 'any'] as const, `${at}.mode`, issues);
    if (!Array.isArray(record.items)) {
      issues.push({ path: `${at}.items`, code: 'type' });
      return NO_CONDITIONS;
    }
    if (record.items.length > MAX_CONDITIONS) {
      issues.push({ path: `${at}.items`, code: 'too-many' });
      return NO_CONDITIONS;
    }
    // An empty inner group would say nothing; an empty tree means "no condition".
    if (depth === 2 && record.items.length === 0) {
      issues.push({ path: `${at}.items`, code: 'required' });
    }
    const items: (ConditionUse | ConditionGroup)[] = [];
    record.items.forEach((item: unknown, index) => {
      const here = `${at}.items.${index}`;
      if (!isRecord(item)) issues.push({ path: here, code: 'type' });
      else if (Object.hasOwn(item, 'mode') || Object.hasOwn(item, 'items')) {
        if (depth === 2) issues.push({ path: here, code: 'depth' });
        else items.push(group(item, here, 2) as ConditionGroup);
      } else {
        const parsed = use(item, here);
        if (parsed !== null) items.push(parsed);
      }
    });
    return { mode, items };
  };
  const tree = group(raw, path, 1);
  if (total > MAX_CONDITIONS) issues.push({ path, code: 'too-many' });
  return tree;
}

function benefits(
  raw: unknown,
  audience: ProgramAudience,
  context: PieceContext,
  issues: Issues,
): readonly BenefitUse[] {
  if (!Array.isArray(raw)) {
    issues.push({ path: 'benefits', code: 'type' });
    return [];
  }
  if (raw.length > MAX_BENEFITS) {
    issues.push({ path: 'benefits', code: 'too-many' });
    return [];
  }
  const out: BenefitUse[] = [];
  raw.forEach((item: unknown, index) => {
    const path = `benefits.${index}`;
    const record = closed(item, ['key', 'value'], path, issues);
    if (record === null) return;
    const piece = benefitPiece(record.key);
    if (piece === null || !piece.audiences.includes(audience)) {
      issues.push({ path: `${path}.key`, code: 'value' });
      return;
    }
    if (out.some((entry) => entry.key === piece.key)) {
      issues.push({ path: `${path}.key`, code: 'duplicate' });
      return;
    }
    const parsed = parseBenefitValue(piece, record.value, `${path}.value`, context);
    if (parsed.ok) out.push({ key: piece.key, value: parsed.value });
    else issues.push(...parsed.issues);
  });
  return out;
}

function lifeCycle(raw: unknown, issues: Issues): PlanLifeCycle {
  const path = 'lifeCycle';
  const value = closed(raw, ['lengthDays', 'graceDays', 'reminderDays'], path, issues);
  if (value === null) return plainContent('-', []).lifeCycle;
  const reminders = value.reminderDays;
  const remindersOk =
    Array.isArray(reminders) &&
    reminders.length <= 5 &&
    reminders.every((day) => Number.isSafeInteger(day) && day >= 1 && day <= 90) &&
    new Set(reminders).size === reminders.length;
  if (!remindersOk) issues.push({ path: `${path}.reminderDays`, code: 'value' });
  return {
    lengthDays: integer(value.lengthDays, 1, 3_660, `${path}.lengthDays`, issues, true),
    graceDays: integer(value.graceDays, 0, 90, `${path}.graceDays`, issues) ?? 0,
    reminderDays: remindersOk ? [...(reminders as number[])].sort((a, b) => b - a) : [],
  };
}

function offers(raw: unknown, context: PieceContext, issues: Issues): readonly PlanOffer[] {
  if (!Array.isArray(raw)) {
    issues.push({ path: 'offers', code: 'type' });
    return [];
  }
  if (raw.length > MAX_OFFERS) {
    issues.push({ path: 'offers', code: 'too-many' });
    return [];
  }
  const out: PlanOffer[] = [];
  raw.forEach((item: unknown, index) => {
    const path = `offers.${index}`;
    const value = closed(item, ['kind', 'price', 'months', 'trialDays', 'capacity'], path, issues);
    if (value === null) return;
    const kind = oneOf(value.kind, OFFER_KINDS, `${path}.kind`, issues);
    let price: PlanOffer['price'] = null;
    if (kind === 'invite') {
      if (value.price !== null) issues.push({ path: `${path}.price`, code: 'value' });
    } else {
      const parsed = parsePieceValue(
        {
          fields: [
            { name: 'price', label: '', type: 'money', minMinor: 1, maxMinor: MONEY_MAX_MINOR },
          ],
        },
        { price: value.price },
        path,
        context,
      );
      if (parsed.ok) price = parsed.value.price as PlanOffer['price'];
      else issues.push(...parsed.issues);
    }
    out.push({
      kind,
      price,
      months: integer(value.months, 1, 60, `${path}.months`, issues) ?? 1,
      trialDays: integer(value.trialDays, 0, 365, `${path}.trialDays`, issues) ?? 0,
      capacity: integer(value.capacity, 1, 1_000_000, `${path}.capacity`, issues, true),
    });
  });
  return out;
}

/** A stored condition tree, or null when the library no longer reads it. */
export function parseConditionTree(
  raw: unknown,
  path: string,
  audience: ProgramAudience,
  context: PieceContext,
): ConditionTree | null {
  const issues: Issues = [];
  const tree = conditionTree(raw, path, audience, context, issues);
  return issues.length > 0 ? null : tree;
}

/** Parses a draft of a plan for `audience`: a closed object with every part. */
export function parseDraftContent(
  raw: unknown,
  audience: ProgramAudience,
  context: PieceContext,
): { ok: true; value: DraftContent } | { ok: false; issues: ValueIssue[] } {
  if (!isRecord(raw)) return { ok: false, issues: [{ path: '', code: 'type' }] };
  const issues: Issues = unknownFields(raw, FIELDS, '');
  const tree = (part: 'audience' | 'entryConditions' | 'stayConditions') =>
    conditionTree(raw[part], part, audience, context, issues);
  const value: DraftContent = {
    presentation: presentation(raw.presentation, issues),
    audience: tree('audience'),
    entryConditions: tree('entryConditions'),
    stayConditions: tree('stayConditions'),
    benefits: benefits(raw.benefits, audience, context, issues),
    lifeCycle: lifeCycle(raw.lifeCycle, issues),
    offers: offers(raw.offers, context, issues),
  };
  for (const [part, max] of Object.entries(PART_MAX_BYTES)) {
    if (storedBytes(value[part as keyof typeof PART_MAX_BYTES]) > max) {
      issues.push({ path: part, code: 'too-large' });
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value };
}
