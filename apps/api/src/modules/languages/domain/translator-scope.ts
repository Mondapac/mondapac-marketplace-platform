import { supportedLanguage } from './supported-languages';
import { kindsOfSurface, LANGUAGE_SURFACES, parseSurface, type LanguageSurface } from './surfaces';
import { KEY_KINDS, type KeyKind } from './translation';

// What a translator's account may work on (ADR-0068: an outside translator is limited to languages
// and surfaces). Pure: no I/O. Every use case that reads or writes a translation for a person asks it.

export interface TranslatorScope {
  readonly languages: readonly string[];
  readonly surfaces: readonly LanguageSurface[];
}

/** What the asking account may work on; `null` languages: every language. */
export interface TranslatorAccess {
  readonly languages: readonly string[] | null;
  readonly kinds: readonly KeyKind[];
}

export const FULL_ACCESS: TranslatorAccess = { languages: null, kinds: KEY_KINDS };
export const NO_ACCESS: TranslatorAccess = { languages: [], kinds: [] };

/**
 * A scope row always limits its account. Without one, only an account that manages the Market's
 * languages is unlimited; any other account with the translation keys may do nothing until it gets a
 * scope.
 */
export function accessOf(
  scope: TranslatorScope | null,
  managesLanguages: boolean,
): TranslatorAccess {
  if (scope === null) return managesLanguages ? FULL_ACCESS : NO_ACCESS;
  return { languages: scope.languages, kinds: scope.surfaces.flatMap(kindsOfSurface) };
}

export const allowsLanguage = (access: TranslatorAccess, language: string): boolean =>
  access.kinds.length > 0 && (access.languages === null || access.languages.includes(language));

export const allowsKind = (access: TranslatorAccess, kind: KeyKind): boolean =>
  access.kinds.includes(kind);

/** Whether the account may work on every text of a surface. */
export const allowsSurface = (access: TranslatorAccess, surface: LanguageSurface): boolean =>
  kindsOfSurface(surface).every((kind) => access.kinds.includes(kind));

/** Whether the account may speak for the whole site (its native review). */
export const allowsSite = (access: TranslatorAccess): boolean => allowsSurface(access, 'site');

const distinct = (raw: unknown): readonly unknown[] | null =>
  Array.isArray(raw) && raw.length > 0 && raw.length <= 50 && new Set(raw).size === raw.length
    ? raw
    : null;

/** 1 or more languages of the registry, none twice, in code order; else null. */
export function parseScopeLanguages(raw: unknown): readonly string[] | null {
  const values = distinct(raw)?.map((value) => supportedLanguage(value)?.code ?? null);
  if (values === undefined || values.includes(null)) return null;
  return (values as string[]).sort();
}

/** 1 to 3 surfaces, none twice, in the order of {@link LANGUAGE_SURFACES}; else null. */
export function parseScopeSurfaces(raw: unknown): readonly LanguageSurface[] | null {
  const values = distinct(raw)?.map(parseSurface);
  if (values === undefined || values.includes(null)) return null;
  return LANGUAGE_SURFACES.filter((surface) => values.includes(surface));
}
