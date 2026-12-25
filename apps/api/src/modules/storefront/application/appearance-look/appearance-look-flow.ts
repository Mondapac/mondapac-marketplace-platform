import { Logger } from '@nestjs/common';
import { err, isLanguageCode, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { StorefrontAppearanceChanged } from '../../domain/audit';
import {
  BUILT_IN_CODES,
  BUILT_IN_PALETTES,
  CORNER_RADII,
  CORNER_STYLES,
  CUSTOM_CODES,
  DEFAULT_LOOK,
  FONT_CHOICES,
  FONT_ROLES,
  MAX_CUSTOM_PALETTES,
  MAX_PICKER_LANGUAGES,
  ON_ACCENT_CHOICES,
  PALETTE_ROLES,
  TEXT_SCALE,
  TEXT_SIZE_STEPS,
  changedSections,
  failingRoles,
  isCustomCode,
  isHexColour,
  normalisePaletteName,
  offeredLanguages,
  type AppearanceLook,
  type CornerStyle,
  type CustomPalette,
  type FontChoices,
  type PaletteColors,
  type TextSizeStep,
} from '../../domain/appearance-look';
import { closedObject, isRecord, problem, type Problems } from '../../domain/fields';
import { adminOf } from '../page-flow';
import type { AppearanceLookDependencies } from '../storefront-dependencies';

// The look of the buyer site (Appearance tab, john 16 Dec 2026): palettes, corners, text size,
// fonts and the language picker of the store header. An admin saves the whole look at once; it is an insert-only version, so two admins cannot
// overwrite each other, and buyers see it at once (the buyer app caches it for a minute).

const logger = new Logger('StorefrontAppearanceLook');

export type AppearanceLookFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.conflict' };

export interface PaletteView {
  readonly code: string;
  readonly name: string;
  readonly builtIn: boolean;
  readonly archived: boolean;
  /** Buyers may pick it in Personalization. */
  readonly buyerChoosable: boolean;
  readonly colors: PaletteColors;
}

export interface AppearanceLookView {
  readonly version: number;
  readonly defaultPalette: string;
  readonly buyerChoice: boolean;
  readonly palettes: readonly PaletteView[];
  readonly shape: {
    readonly corners: CornerStyle;
    readonly textSize: TextSizeStep;
    /** Pixels of `--sf-radius-card`, `-tile` and `-hero`. */
    readonly radii: { readonly card: number; readonly tile: number; readonly hero: number };
    /** The multiplier of the storefront text scale. */
    readonly textScale: number;
  };
  readonly fonts: FontChoices;
  /** The closed list of font ids per role, for the admin card. */
  readonly fontChoices?: Readonly<Record<string, readonly string[]>>;
  /** Admin only: the language picker switch and its ticks (without the default language). */
  readonly languagePicker?: boolean;
  readonly pickerLanguages?: readonly string[];
  /** Admin only: the published languages, the default first; null when they cannot be read. */
  readonly siteLanguages?: readonly string[] | null;
  /** Public only: what the store header offers, the default first; empty means no picker. */
  readonly headerLanguages?: readonly string[];
}

/** Who the view is for, with the languages that reader needs. */
type Audience =
  | { readonly kind: 'admin'; readonly siteLanguages: readonly string[] | null }
  | { readonly kind: 'public'; readonly published: readonly string[] };

/** A stored font id that is no longer in the closed list answers `default`, never a missing font. */
function knownFonts(stored: FontChoices): FontChoices {
  const out: Record<string, string> = {};
  for (const role of FONT_ROLES) {
    out[role] = FONT_CHOICES[role].includes(stored[role]) ? stored[role] : 'default';
  }
  return out as unknown as FontChoices;
}

function viewOf(version: number, look: AppearanceLook, reader: Audience): AppearanceLookView {
  const forPublic = reader.kind === 'public';
  const choosable = new Set(look.buyerPalettes);
  const all: PaletteView[] = [
    ...BUILT_IN_PALETTES.map((p) => ({
      code: p.code,
      name: p.name,
      builtIn: true,
      archived: false,
      buyerChoosable: choosable.has(p.code),
      colors: p.colors,
    })),
    ...look.customPalettes.map((p) => ({
      code: p.code,
      name: p.name,
      builtIn: false,
      archived: p.archived,
      buyerChoosable: !p.archived && choosable.has(p.code),
      colors: p.colors,
    })),
  ];
  return {
    version,
    defaultPalette: look.defaultPalette,
    buyerChoice: look.buyerChoice,
    palettes: forPublic ? all.filter((p) => !p.archived) : all,
    shape: {
      corners: look.corners,
      textSize: look.textSize,
      radii: CORNER_RADII[look.corners],
      textScale: TEXT_SCALE[look.textSize],
    },
    fonts: knownFonts(look.fonts),
    ...(reader.kind === 'public'
      ? { headerLanguages: offeredLanguages(look, reader.published) }
      : {
          fontChoices: FONT_CHOICES,
          languagePicker: look.languagePicker,
          pickerLanguages: look.pickerLanguages,
          siteLanguages: reader.siteLanguages,
        }),
  };
}

/** The languages published on the site, the default first; null when they cannot be read. */
async function siteLanguagesOf(
  deps: AppearanceLookDependencies,
  context: CallContext,
): Promise<readonly string[] | null> {
  try {
    const languages = await deps.contentLanguages.contentLanguages(context);
    return languages?.filter((l) => l.state === 'published').map((l) => l.code) ?? null;
  } catch {
    return null;
  }
}

async function current(deps: AppearanceLookDependencies, context: CallContext) {
  const record = await deps.appearanceLooks.latest(context.market);
  return record === null
    ? { version: 0, look: DEFAULT_LOOK }
    : { version: record.version, look: record.look };
}

async function read(
  deps: AppearanceLookDependencies,
  context: CallContext,
  reader: Audience,
): Promise<Result<AppearanceLookView, AppearanceLookFailure>> {
  try {
    return await deps.unitOfWork.run<AppearanceLookView, AppearanceLookFailure>(
      context.market,
      async () => {
        const { version, look } = await current(deps, context);
        return ok(viewOf(version, look, reader));
      },
      { readOnly: true },
    );
  } catch {
    return err({ code: 'access.unavailable' });
  }
}

/** The look in force with its palettes, for the admin tab. */
export async function viewAdminLook(
  deps: AppearanceLookDependencies,
  context: CallContext,
): Promise<Result<AppearanceLookView, AppearanceLookFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  return read(deps, context, {
    kind: 'admin',
    siteLanguages: await siteLanguagesOf(deps, context),
  });
}

/** The look the buyer site renders, with no session; archived palettes are left out. */
export function viewPublicLook(deps: AppearanceLookDependencies, context: CallContext) {
  return read(deps, context, {
    kind: 'public',
    published: deps.locales.published(context.market),
  });
}

const SAVE_KEYS = [
  'expectedVersion',
  'defaultPalette',
  'buyerChoice',
  'buyerPalettes',
  'customPalettes',
  'corners',
  'textSize',
  'fonts',
  'languagePicker',
  'pickerLanguages',
] as const;

function parseColours(fields: Problems, path: string, raw: unknown): PaletteColors | null {
  if (!closedObject(fields, path, raw, [...PALETTE_ROLES, 'onAccent'])) return null;
  const colours: Record<string, string> = {};
  let good = true;
  for (const role of PALETTE_ROLES) {
    const value = raw[role];
    if (!isHexColour(value)) {
      problem(fields, `${path}.${role}`, value === undefined ? 'required' : 'format');
      good = false;
    } else colours[role] = value.toLowerCase();
  }
  const onAccent = raw['onAccent'];
  if (!(ON_ACCENT_CHOICES as readonly unknown[]).includes(onAccent)) {
    problem(fields, `${path}.onAccent`, onAccent === undefined ? 'required' : 'value');
    good = false;
  }
  return good ? ({ ...colours, onAccent } as unknown as PaletteColors) : null;
}

function parseCustom(fields: Problems, raw: unknown): CustomPalette[] | null {
  if (!Array.isArray(raw)) {
    problem(fields, 'customPalettes', raw === undefined ? 'required' : 'type');
    return null;
  }
  if (raw.length > MAX_CUSTOM_PALETTES) {
    problem(fields, 'customPalettes', 'too-many');
    return null;
  }
  const out: CustomPalette[] = [];
  const seen = new Set<string>();
  raw.forEach((entry: unknown, index: number) => {
    const path = `customPalettes.${index}`;
    if (!closedObject(fields, path, entry, ['code', 'name', 'colors', 'archived'])) return;
    const code = entry['code'];
    if (!isCustomCode(code)) {
      problem(fields, `${path}.code`, code === undefined ? 'required' : 'value');
      return;
    }
    if (seen.has(code)) problem(fields, `${path}.code`, 'duplicate');
    seen.add(code);
    const name = typeof entry['name'] === 'string' ? normalisePaletteName(entry['name']) : false;
    if (name === false)
      problem(fields, `${path}.name`, entry['name'] === undefined ? 'required' : 'length');
    const archived = entry['archived'];
    if (typeof archived !== 'boolean') {
      problem(fields, `${path}.archived`, archived === undefined ? 'required' : 'type');
    }
    const colors = parseColours(fields, `${path}.colors`, entry['colors']);
    if (name === false || typeof archived !== 'boolean' || colors === null) return;
    // The gate: a palette whose text would be hard to read cannot be saved. An archived one is not shown.
    if (!archived) {
      for (const role of failingRoles(colors))
        problem(fields, `${path}.colors.${role}`, 'contrast');
    }
    out.push({ code, name, colors, archived });
  });
  return out;
}

function parseFonts(fields: Problems, raw: unknown): FontChoices | null {
  if (!closedObject(fields, 'fonts', raw, FONT_ROLES)) return null;
  const out: Record<string, string> = {};
  let good = true;
  for (const role of FONT_ROLES) {
    const value = raw[role];
    if (typeof value !== 'string' || !FONT_CHOICES[role].includes(value)) {
      problem(fields, `fonts.${role}`, value === undefined ? 'required' : 'value');
      good = false;
    } else out[role] = value;
  }
  return good ? (out as unknown as FontChoices) : null;
}

type HeaderLook = Pick<AppearanceLook, 'languagePicker' | 'pickerLanguages'>;

/** What a save says about the store header; a part that is left out keeps the saved value. */
function parseHeader(body: Record<string, unknown>, fields: Problems): Partial<HeaderLook> {
  const picker = body['languagePicker'];
  if (picker !== undefined && typeof picker !== 'boolean') {
    problem(fields, 'languagePicker', 'type');
  }
  const raw = body['pickerLanguages'];
  const languages: string[] = [];
  if (raw !== undefined && !Array.isArray(raw)) problem(fields, 'pickerLanguages', 'type');
  else if (raw !== undefined && raw.length > MAX_PICKER_LANGUAGES) {
    problem(fields, 'pickerLanguages', 'too-many');
  } else {
    for (const code of (raw ?? []) as unknown[]) {
      if (typeof code !== 'string' || !isLanguageCode(code) || languages.includes(code)) {
        problem(fields, 'pickerLanguages', 'value');
        break;
      }
      languages.push(code);
    }
  }
  return {
    ...(typeof picker === 'boolean' ? { languagePicker: picker } : {}),
    // Sorted, so the same ticks in another order are not a change.
    ...(raw === undefined ? {} : { pickerLanguages: languages.sort() }),
  };
}

function parseLook(
  body: Record<string, unknown>,
  fields: Problems,
): Omit<AppearanceLook, keyof HeaderLook> | null {
  const custom = parseCustom(fields, body['customPalettes']);
  const fonts = parseFonts(fields, body['fonts']);
  const corners = body['corners'];
  if (!(CORNER_STYLES as readonly unknown[]).includes(corners)) {
    problem(fields, 'corners', corners === undefined ? 'required' : 'value');
  }
  const textSize = body['textSize'];
  if (!(TEXT_SIZE_STEPS as readonly unknown[]).includes(textSize)) {
    problem(fields, 'textSize', textSize === undefined ? 'required' : 'value');
  }
  const buyerChoice = body['buyerChoice'];
  if (typeof buyerChoice !== 'boolean') {
    problem(fields, 'buyerChoice', buyerChoice === undefined ? 'required' : 'type');
  }
  const rawList = body['buyerPalettes'];
  const buyerPalettes: string[] = [];
  if (!Array.isArray(rawList))
    problem(fields, 'buyerPalettes', rawList === undefined ? 'required' : 'type');
  else {
    for (const code of rawList as unknown[]) {
      if (typeof code !== 'string' || buyerPalettes.includes(code)) {
        problem(fields, 'buyerPalettes', 'value');
        break;
      }
      buyerPalettes.push(code);
    }
  }
  const defaultPalette = body['defaultPalette'];
  if (typeof defaultPalette !== 'string') {
    problem(fields, 'defaultPalette', defaultPalette === undefined ? 'required' : 'type');
  }
  if (
    fields.length > 0 ||
    custom === null ||
    fonts === null ||
    typeof buyerChoice !== 'boolean' ||
    typeof defaultPalette !== 'string'
  ) {
    return null;
  }
  // Only a known palette that is not archived may be the default or offered to buyers.
  const live = new Set<string>([
    ...BUILT_IN_CODES,
    ...custom.filter((p) => !p.archived).map((p) => p.code),
  ]);
  if (!live.has(defaultPalette)) problem(fields, 'defaultPalette', 'value');
  if (buyerPalettes.some((code) => !live.has(code))) problem(fields, 'buyerPalettes', 'value');
  if (buyerChoice && buyerPalettes.length === 0) problem(fields, 'buyerPalettes', 'required');
  if (fields.length > 0) return null;
  return {
    defaultPalette,
    buyerChoice,
    buyerPalettes: BUILT_IN_CODES.concat(CUSTOM_CODES).filter((code) =>
      buyerPalettes.includes(code),
    ),
    customPalettes: [...custom].sort((a, b) => a.code.localeCompare(b.code)),
    corners: corners as CornerStyle,
    textSize: textSize as TextSizeStep,
    fonts,
  };
}

/**
 * An admin saves the whole look. `expectedVersion` is the version the screen was loaded from. A
 * saved custom palette cannot be dropped (buyers may hold its code): archive it instead.
 */
export async function saveLook(
  deps: AppearanceLookDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<AppearanceLookView, AppearanceLookFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  if (!isRecord(input)) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const fields: Problems = [];
  for (const key of Object.keys(input)) {
    if (!(SAVE_KEYS as readonly string[]).includes(key)) problem(fields, key, 'unknown');
  }
  const expected = input['expectedVersion'];
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) {
    problem(fields, 'expectedVersion', expected === undefined ? 'required' : 'type');
  }
  const parsed = parseLook(input, fields);
  const header = parseHeader(input, fields);
  if (fields.length > 0 || parsed === null || typeof expected !== 'number') {
    return err({ code: 'validation.failed', fields });
  }
  const now = deps.clock.now();
  // A read-only unit of the languages module, so it runs before this one opens.
  const siteLanguages = await siteLanguagesOf(deps, context);
  const reader: Audience = { kind: 'admin', siteLanguages };
  try {
    return await deps.unitOfWork.run<AppearanceLookView, AppearanceLookFailure>(
      context.market,
      async () => {
        const { version: currentVersion, look: before } = await current(deps, context);
        if (expected !== currentVersion) return err({ code: 'storefront.conflict' } as const);
        const next: AppearanceLook = {
          ...parsed,
          languagePicker: header.languagePicker ?? before.languagePicker,
          pickerLanguages: header.pickerLanguages ?? before.pickerLanguages,
        };
        const kept = new Set(next.customPalettes.map((p) => p.code));
        const dropped = before.customPalettes.filter((p) => !kept.has(p.code));
        if (dropped.length > 0) {
          return err({
            code: 'validation.failed',
            fields: [{ path: 'customPalettes', code: 'removed' }],
          } as const);
        }
        // A language can be ticked only while it is published; a saved tick stays allowed after its
        // language is turned off. The default language is always shown and is never ticked.
        const ticked = next.pickerLanguages.filter((l) => !before.pickerLanguages.includes(l));
        if (ticked.length > 0) {
          if (siteLanguages === null) return err({ code: 'access.unavailable' } as const);
          if (ticked.some((language) => !siteLanguages.slice(1).includes(language))) {
            return err({
              code: 'validation.failed',
              fields: [{ path: 'pickerLanguages', code: 'value' }],
            } as const);
          }
        }
        const sections = changedSections(before, next);
        if (sections.length === 0) return ok(viewOf(currentVersion, before, reader));
        const version = currentVersion + 1;
        const written = await deps.appearanceLooks.append(context.market, {
          version,
          look: next,
          changedAt: now,
          changedBy: admin.accountId,
        });
        if (!written) return err({ code: 'storefront.conflict' } as const);
        await deps.audit.record(
          context,
          StorefrontAppearanceChanged.entry('appearance-look', {
            before: { version: currentVersion },
            after: { version, changed: sections },
          }),
        );
        return ok(viewOf(version, next, reader));
      },
    );
  } catch (error) {
    logger.error({
      msg: 'storefront.appearance-look-save.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}
