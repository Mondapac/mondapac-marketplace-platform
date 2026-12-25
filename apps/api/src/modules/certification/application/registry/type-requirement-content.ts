import {
  MAX_REQUIREMENT_CHOICES,
  MAX_REQUIREMENTS,
  type RequirementChoice,
  type RequirementKind,
  type RequirementText,
  type TypeRequirement,
} from '../../domain/type-requirement';

// The input shape of the requirements of a type revision (build brief 1.1a): closed objects. Only
// the shape is checked here; the values are the domain's (`validateRequirements`).

export type ContentProblem = { readonly path: string; readonly code: string };

const REQUIREMENT_KEYS = ['key', 'kind', 'required', 'locales', 'choices'] as const;
const TEXT_KEYS = ['title', 'help'] as const;
const CHOICE_KEYS = ['key', 'labels'] as const;
const MAX_LOCALES = 16;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const closed = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));

/** A text that may have line breaks: `\n` only, outer space removed; blank and null are none. */
export function multilineTextIn(value: string | null): string | null {
  const text = (value ?? '').replaceAll('\r\n', '\n').trim();
  return text === '' ? null : text;
}

function textIn(value: unknown): RequirementText | null {
  if (!isRecord(value) || !closed(value, TEXT_KEYS) || typeof value.title !== 'string') return null;
  const help = value.help ?? null;
  if (help !== null && typeof help !== 'string') return null;
  return { title: value.title.trim(), help: multilineTextIn(help) };
}

function choiceIn(value: unknown): RequirementChoice | null {
  if (!isRecord(value) || !closed(value, CHOICE_KEYS)) return null;
  const { key, labels } = value;
  if (typeof key !== 'string' || !isRecord(labels)) return null;
  const entries = Object.entries(labels);
  if (entries.length > MAX_LOCALES) return null;
  if (!entries.every((entry): entry is [string, string] => typeof entry[1] === 'string')) {
    return null;
  }
  return { key, labels: Object.fromEntries(entries.map(([l, label]) => [l, label.trim()])) };
}

/** Every item converted, or null when one is not of the shape. */
function all<T>(values: readonly unknown[], convert: (value: unknown) => T | null): T[] | null {
  const out: T[] = [];
  for (const value of values) {
    const converted = convert(value);
    if (converted === null) return null;
    out.push(converted);
  }
  return out;
}

function requirementIn(
  raw: unknown,
  path: string,
): { ok: true; value: TypeRequirement } | { ok: false; problem: ContentProblem } {
  const refused = (field: string, code: string) =>
    ({ ok: false, problem: { path: field === '' ? path : `${path}.${field}`, code } }) as const;
  if (!isRecord(raw)) return refused('', 'type');
  const unknown = Object.keys(raw).find(
    (key) => !(REQUIREMENT_KEYS as readonly string[]).includes(key),
  );
  if (unknown !== undefined) return refused(unknown.slice(0, 64), 'unknown-field');
  if (typeof raw.key !== 'string') return refused('key', 'type');
  if (typeof raw.kind !== 'string') return refused('kind', 'type');
  if (typeof raw.required !== 'boolean') return refused('required', 'type');
  if (!isRecord(raw.locales)) return refused('locales', 'type');
  const texts = Object.entries(raw.locales);
  if (texts.length > MAX_LOCALES) return refused('locales', 'too-many');
  const converted = all(
    texts.map(([, text]) => text),
    textIn,
  );
  if (converted === null) return refused('locales', 'type');
  const rawChoices = raw.choices ?? [];
  if (!Array.isArray(rawChoices)) return refused('choices', 'type');
  if (rawChoices.length > MAX_REQUIREMENT_CHOICES) return refused('choices', 'too-many');
  const choices = all(rawChoices, choiceIn);
  if (choices === null) return refused('choices', 'type');
  return {
    ok: true,
    value: {
      key: raw.key,
      kind: raw.kind as RequirementKind,
      required: raw.required,
      locales: Object.fromEntries(texts.map(([locale], i) => [locale, converted[i]!])),
      choices,
    },
  };
}

/** The requirements of a request body, in the order shown, or what is not of their shape. */
export function requirementsIn(
  raw: unknown,
  path: string,
):
  | { ok: true; value: readonly TypeRequirement[] }
  | { ok: false; problems: readonly ContentProblem[] } {
  if (!Array.isArray(raw)) return { ok: false, problems: [{ path, code: 'type' }] };
  if (raw.length > MAX_REQUIREMENTS) return { ok: false, problems: [{ path, code: 'too-many' }] };
  const parsed = Array.from(raw as unknown[], (entry, i) => requirementIn(entry, `${path}.${i}`));
  const problems = parsed.flatMap((entry) => (entry.ok ? [] : [entry.problem]));
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: parsed.flatMap((entry) => (entry.ok ? [entry.value] : [])) };
}
