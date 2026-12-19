import { ALLERGEN_CODES, err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';

/**
 * The allergens a seller handles on site (diet and allergen plan, decision P2, 18 Dec 2026): set
 * once in the store settings, applied by catalog as "may contain" to every fresh product of the
 * seller's own. Codes of the shared allergen list (`ALLERGEN_CODES`, a superset of every Market's
 * legal list); catalog applies only the codes the Market offers.
 */

/** The most codes a list may hold (the CHECK on the column). */
export const HANDLED_ALLERGENS_MAX = 32;

export interface HandledAllergensRefusal {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

/**
 * The list as stored: each code known, no repeats, in the shared list's order (so the same set is
 * always the same value and a save that changes nothing is seen as such). Not an array, an
 * unknown code, a repeat or too many codes is `validation.failed`; a value is never echoed.
 */
export function parseHandledAllergens(
  value: unknown,
): Result<readonly string[], HandledAllergensRefusal> {
  if (!Array.isArray(value)) {
    return err({ code: 'validation.failed', fields: [{ path: 'handledAllergens', code: 'type' }] });
  }
  if (value.length > HANDLED_ALLERGENS_MAX) {
    return err({ code: 'validation.failed', fields: [{ path: 'handledAllergens', code: 'size' }] });
  }
  const known = ALLERGEN_CODES as readonly string[];
  const fields: { path: string; code: string }[] = [];
  const seen = new Set<string>();
  value.forEach((code: unknown, index) => {
    if (typeof code !== 'string' || !known.includes(code)) {
      fields.push({ path: `handledAllergens.${index}`, code: 'unknown' });
    } else if (seen.has(code)) {
      fields.push({ path: `handledAllergens.${index}`, code: 'duplicate' });
    } else {
      seen.add(code);
    }
  });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok(known.filter((code) => seen.has(code)));
}

/** Whether two stored lists are the same (both are in the shared list's order). */
export const sameAllergens = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((code, index) => b[index] === code);
