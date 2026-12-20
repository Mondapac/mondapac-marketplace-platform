import { err, ok } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BRAND_NAME_MAX, tidyBrandName } from '../../domain/brand';
import type { BrandPickCandidate, BrandPicker } from '../ports/brand-picker';
import { closedInput, invalid, type ValidationFailure } from './brand-views';

/** The default and largest number of brands one picker answer offers. */
export const BRAND_PICK_DEFAULT = 20;
export const BRAND_PICK_MAX = 50;
/** How many matching brands are read before they are ranked (a prefix match is never cut off). */
export const BRAND_PICK_READ = 200;

/** One brand the Brand field offers. */
export interface BrandPickItem {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  /** The other spelling the typed text was found in, when the name itself does not hold it. */
  readonly matchedAlias: string | null;
}

/** The Brand field's answer for a typed text. */
export interface BrandPickOutput {
  readonly items: readonly BrandPickItem[];
  /**
   * The brand the typed text would be linked to when the product is published (the publish rule:
   * exact name, slug, name apart from case, alias); null when it names none and with no text.
   * The form shows "Not in the brand list" for a text with no match.
   */
  readonly match: { readonly id: string; readonly name: string } | null;
}

export type BrandPickFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface BrandPickDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandPicker: BrandPicker;
}

/**
 * Ranks the candidates for a typed text: the name equal to it (any case) first, then names that
 * start with it, then names with a word that starts with it, then an alias that holds it, then
 * the rest; by name within a rank. Without a text, by name.
 */
export function rankBrandPicks(
  candidates: readonly BrandPickCandidate[],
  search: string | null,
  limit: number,
): BrandPickItem[] {
  const typed = search === null ? null : search.toLowerCase();
  const scored = candidates.map((candidate) => {
    const name = candidate.brand.name.toLowerCase();
    let rank = 4;
    let matchedAlias: string | null = null;
    if (typed !== null) {
      if (name === typed) rank = 0;
      else if (name.startsWith(typed)) rank = 1;
      else if (name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(typed))) rank = 2;
      if (!name.includes(typed)) {
        const alias = candidate.aliases.find((spelling) => spelling.toLowerCase().includes(typed));
        if (alias !== undefined) {
          matchedAlias = alias;
          rank = alias.toLowerCase() === typed ? 0 : 3;
        }
      }
    }
    return { candidate, rank, matchedAlias };
  });
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.candidate.brand.name.localeCompare(b.candidate.brand.name, 'en') ||
      a.candidate.brand.id.localeCompare(b.candidate.brand.id),
  );
  return scored.slice(0, limit).map(({ candidate, matchedAlias }) => ({
    id: candidate.brand.id,
    slug: candidate.brand.slug,
    name: candidate.brand.name,
    matchedAlias,
  }));
}

/**
 * The shared body of the seller and admin picker use cases: a closed query (`search`, `limit`),
 * one read-only unit, the ranked items and the brand the text would be linked to.
 */
export async function pickBrands(
  deps: BrandPickDependencies,
  market: MarketContext,
  input: unknown,
): Promise<Result<BrandPickOutput, BrandPickFailure>> {
  const body = closedInput(input, ['search', 'limit']);
  if (!body.ok) return body;
  let search: string | null = null;
  const rawSearch = body.value['search'];
  if (rawSearch !== undefined && rawSearch !== null) {
    if (typeof rawSearch !== 'string') return invalid('search', 'type');
    const tidy = tidyBrandName(rawSearch);
    if (tidy.length > BRAND_NAME_MAX) return invalid('search', 'too-long');
    search = tidy === '' ? null : tidy;
  }
  let limit = BRAND_PICK_DEFAULT;
  const rawLimit = body.value['limit'];
  if (rawLimit !== undefined && rawLimit !== null) {
    if (
      typeof rawLimit !== 'number' ||
      !Number.isInteger(rawLimit) ||
      rawLimit < 1 ||
      rawLimit > BRAND_PICK_MAX
    ) {
      return invalid('limit', 'range');
    }
    limit = rawLimit;
  }
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const candidates = await deps.brandPicker.findActive(market, search, BRAND_PICK_READ);
      const match = search === null ? null : await deps.brandPicker.resolve(market, search);
      return ok({ candidates, match });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  return ok({
    items: rankBrandPicks(read.value.candidates, search, limit),
    match:
      read.value.match === null ? null : { id: read.value.match.id, name: read.value.match.name },
  });
}
