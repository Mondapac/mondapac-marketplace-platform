import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import {
  BRAND_NAME_MAX,
  MAX_BRAND_ALIASES,
  brandNameKey,
  sameBrandSpelling,
  tidyBrandName,
  type BrandState,
} from '../../domain/brand';
import type { BrandRepository } from '../ports/brand.repository';
import { SIMILAR_LIMIT, similarOf } from '../use-cases/brand-create.use-case';
import type { SpellingTaken } from './brand-spellings';
import { invalid, type ValidationFailure } from './brand-views';

// The other spellings of a brand as an admin edits them: the whole list, checked and written the
// same way by `brand.aliases-set` and by the page save (brands upgrade PR 3.1).

/** The longest list one request may send (the saved list is at most {@link MAX_BRAND_ALIASES}). */
const MAX_LIST = 100;
/** The most products one save links through new spellings; the rest link on their next publish. */
export const ALIAS_LINK_LIMIT = 1000;
/** Linking up to {@link ALIAS_LINK_LIMIT} products needs more than the unit's default time. */
export const ALIAS_SAVE_TIMEOUT_MS = 30_000;

/** What a change of the list would do; both empty when the list is the stored one. */
export interface AliasPlan {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export type AliasRefusal =
  { readonly code: 'brand.alias-limit'; readonly max: number } | SpellingTaken | ValidationFailure;

export interface AliasOutcome {
  readonly added: number;
  readonly removed: number;
  /** Published products of the request's Market that the new spellings linked to the brand. */
  readonly productsLinked: number;
  /** True when more products may match than one save links; they link on their next publish. */
  readonly moreToLink: boolean;
}

/** Reads the list: tidy text, 1 to 120 characters with a letter or digit, duplicates folded. */
export function parseAliasList(raw: unknown): Result<string[], ValidationFailure> {
  if (!Array.isArray(raw)) return invalid('aliases', raw === undefined ? 'required' : 'type');
  if (raw.length > MAX_LIST) return invalid('aliases', 'too-many');
  const list: string[] = [];
  for (const [index, item] of raw.entries()) {
    const path = `aliases.${index}`;
    if (typeof item !== 'string') return invalid(path, 'type');
    const alias = tidyBrandName(item);
    if (alias === '' || alias.length > BRAND_NAME_MAX) return invalid(path, 'length');
    if (/[\p{C}\p{Zl}\p{Zp}]/u.test(alias)) return invalid(path, 'chars');
    if (brandNameKey(alias) === '') return invalid(path, 'no-letters');
    if (list.some((other) => sameBrandSpelling(other, alias))) continue;
    list.push(alias);
  }
  return ok(list);
}

/**
 * Compares the wanted list with the stored one and checks what is new: within the limit, not the
 * brand's own name (`brand.name`, the name after the same save), and held by no other brand.
 */
export async function planAliases(
  brands: BrandRepository,
  market: MarketContext,
  brand: Pick<BrandState, 'id' | 'name'>,
  wanted: readonly string[],
): Promise<Result<AliasPlan, AliasRefusal>> {
  const current = await brands.aliasesOf(market, brand.id);
  const added = wanted.filter(
    (alias) => !current.some((stored) => sameBrandSpelling(stored, alias)),
  );
  const removed = current.filter(
    (stored) => !wanted.some((alias) => sameBrandSpelling(stored, alias)),
  );
  if (added.length > 0 && current.length - removed.length + added.length > MAX_BRAND_ALIASES) {
    return err({ code: 'brand.alias-limit', max: MAX_BRAND_ALIASES });
  }
  for (const alias of added) {
    if (sameBrandSpelling(alias, brand.name)) {
      return invalid(`aliases.${wanted.indexOf(alias)}`, 'same-as-name');
    }
    const holders = await brands.spellingHolders(market, alias, brand.id, SIMILAR_LIMIT);
    if (holders.length > 0) {
      return err({ code: 'brand.alias-taken', alias, brands: holders.map(similarOf) });
    }
  }
  return ok({ added, removed });
}

/**
 * Writes a plan. On an active brand, published products of the Market without a brand whose text is
 * a new spelling are linked. `conflict.retry` when another save took a spelling between the check
 * and the insert (the unique index skipped it): the caller keeps nothing of the save.
 */
export async function applyAliases(
  brands: BrandRepository,
  market: MarketContext,
  brand: { readonly id: Id<'Brand'>; readonly status: BrandState['status'] },
  plan: AliasPlan,
  now: Temporal.Instant,
): Promise<Result<AliasOutcome, { readonly code: 'conflict.retry' }>> {
  const removed = await brands.removeAliases(market, brand.id, plan.removed);
  const added = await brands.addAliases(market, brand.id, plan.added, now);
  if (added.length !== plan.added.length) return err({ code: 'conflict.retry' });
  const link =
    brand.status === 'active'
      ? await brands.linkUnbranded(market, brand.id, added, ALIAS_LINK_LIMIT)
      : { linked: 0, more: false };
  return ok({
    added: added.length,
    removed,
    productsLinked: link.linked,
    moreToLink: link.more,
  });
}
