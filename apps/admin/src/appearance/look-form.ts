import type { FieldChange } from '@mondapac/ui';
import {
  CUSTOM_CODES,
  failingChecks,
  type CornerStyle,
  type LookAnswer,
  type PaletteColors,
  type TextSize,
} from './look-types.ts';

/** One palette of the admin's own, as the form holds it. */
export interface CustomDraft {
  readonly code: string;
  readonly name: string;
  readonly colors: PaletteColors;
  readonly archived: boolean;
}

/** What the admin edits: colours, fonts, shape and the store header. */
export interface LookDraft {
  readonly defaultPalette: string;
  readonly buyerChoice: boolean;
  /** The codes buyers may pick, built-in or custom. */
  readonly buyerPalettes: readonly string[];
  readonly custom: readonly CustomDraft[];
  readonly corners: CornerStyle;
  readonly textSize: TextSize;
  readonly fonts: Readonly<Record<string, string>>;
  readonly languagePicker: boolean;
  readonly pickerLanguages: readonly string[];
}

export const lookToDraft = (answer: LookAnswer): LookDraft => ({
  defaultPalette: answer.defaultPalette,
  buyerChoice: answer.buyerChoice,
  buyerPalettes: answer.palettes.filter((p) => p.buyerChoosable).map((p) => p.code),
  custom: answer.palettes
    .filter((p) => !p.builtIn)
    .map((p) => ({ code: p.code, name: p.name, colors: p.colors, archived: p.archived })),
  corners: answer.corners,
  textSize: answer.textSize,
  fonts: answer.fonts,
  languagePicker: answer.languagePicker,
  pickerLanguages: answer.pickerLanguages,
});

/** The body of the save call. */
export const lookBodyOf = (draft: LookDraft, expectedVersion: number) => ({
  expectedVersion,
  defaultPalette: draft.defaultPalette,
  buyerChoice: draft.buyerChoice,
  buyerPalettes: draft.buyerPalettes,
  customPalettes: draft.custom.map((p) => ({
    code: p.code,
    name: p.name.trim(),
    colors: p.colors,
    archived: p.archived,
  })),
  corners: draft.corners,
  textSize: draft.textSize,
  fonts: draft.fonts,
  languagePicker: draft.languagePicker,
  pickerLanguages: draft.pickerLanguages,
});

const sameList = (a: readonly string[], b: readonly string[]) =>
  [...a].sort().join(',') === [...b].sort().join(',');

/** Whether two picker lists hold the same languages; their order carries no meaning. */
export const samePickerLanguages = sameList;

/** Which parts of the look differ from the saved one (for the dirty count and the compare view). */
export function lookDiff(saved: LookDraft, draft: LookDraft) {
  const customChanged = JSON.stringify(saved.custom) !== JSON.stringify(draft.custom);
  return {
    defaultPalette: saved.defaultPalette !== draft.defaultPalette,
    buyerChoice: saved.buyerChoice !== draft.buyerChoice,
    buyerPalettes: !sameList(saved.buyerPalettes, draft.buyerPalettes),
    custom: customChanged,
    corners: saved.corners !== draft.corners,
    textSize: saved.textSize !== draft.textSize,
    fonts: JSON.stringify(saved.fonts) !== JSON.stringify(draft.fonts),
    languagePicker: saved.languagePicker !== draft.languagePicker,
    pickerLanguages: !sameList(saved.pickerLanguages, draft.pickerLanguages),
  };
}

export type LookChangeNames = Readonly<{
  defaultPalette: string;
  buyerChoice: string;
  buyerPalettes: string;
  custom: string;
  corners: string;
  textSize: string;
  fonts: string;
  languagePicker: string;
  pickerLanguages: string;
}>;

/** The changed fields as text rows; `show` words one field's value. */
export function lookChanges(
  saved: LookDraft,
  draft: LookDraft,
  names: LookChangeNames,
  show: (field: keyof LookChangeNames, d: LookDraft) => string,
): readonly FieldChange[] {
  const diff = lookDiff(saved, draft);
  return (Object.keys(names) as (keyof LookChangeNames)[])
    .filter((key) => diff[key])
    .map((key) => ({
      key,
      label: names[key],
      saved: show(key, saved),
      yours: show(key, draft),
    }));
}

/** The first free code P1 to P8, or null when all eight are taken. */
export function nextCustomCode(custom: readonly CustomDraft[]): string | null {
  const used = new Set(custom.map((p) => p.code));
  return CUSTOM_CODES.find((code) => !used.has(code)) ?? null;
}

/** A palette in the form: valid when named and readable (the API checks again). */
export const paletteProblems = (palette: CustomDraft) => ({
  name: palette.name.trim() === '' ? 'name-required' : null,
  weak: palette.archived ? [] : failingChecks(palette.colors),
});

/** Codes of the palettes in the form that are not accepted: unnamed, or not readable while live. */
export function failingPalettes(draft: LookDraft): readonly string[] {
  return draft.custom
    .filter((p) => {
      const problems = paletteProblems(p);
      return problems.name !== null || problems.weak.length > 0;
    })
    .map((p) => p.code);
}
