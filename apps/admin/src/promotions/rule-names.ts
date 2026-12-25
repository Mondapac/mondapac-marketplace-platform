'use client';

import { callApi } from '../api/client.ts';
import { BRANDS } from '../content/showcases/showcase-brand-field.tsx';
import type { CustomerGroup, CustomerGroupsAnswer } from '../customers/groups-types.ts';
import { COLLECTIONS } from '../shared/picker/collection-picker-field.tsx';
import { useRowLookup, type PageAnswer, type PickerCalls } from '../shared/picker/picker-lookup.ts';
import { PRODUCTS } from '../shared/picker/product-picker-field.tsx';
import type { SiteCategory } from '../shared/picker/site-category-picker-field.tsx';
import type { RuleNames } from './promotion-rule.ts';
import type { RuleNameGates } from './rule-name-gates.ts';
import { GOODS_FIELDS, goodsKindOf, type GoodsKind, type PromotionDetail } from './types.ts';

/** The most goods a rule names; the rest is a number. */
const NAMED = 5;

/** A list that is read whole, as a lookup by ids. */
function wholeList<T>(
  idOf: (row: T) => string,
  read: () => ReturnType<PickerCalls<T>['lookup']>,
): PickerCalls<T> {
  return {
    idOf,
    lookup: async (ids) => {
      const result = await read();
      if (!result.ok) return result;
      const items = result.body.items.filter((row) => ids.includes(idOf(row)));
      return { ...result, body: { items, total: items.length } };
    },
    search: read,
  };
}

const page = <T>(items: readonly T[]): PageAnswer<T> => ({ items, total: items.length });
const CATEGORIES = wholeList<SiteCategory>(
  (row) => row.id,
  async () => {
    const read = await callApi<{ readonly categories: readonly SiteCategory[] }>(
      'GET',
      'catalog/categories',
    );
    return read.ok ? { ...read, body: page(read.body.categories) } : read;
  },
);
const GROUPS = wholeList<CustomerGroup>(
  (row) => row.groupId,
  async () => {
    const read = await callApi<CustomerGroupsAnswer>('GET', 'customers/admin/groups');
    return read.ok ? { ...read, body: page(read.body.items) } : read;
  },
);

const NO_IDS: readonly string[] = [];

/**
 * The names a rule in words needs: the goods the promotion is for, its customer group and
 * its gift. Until they are read, or when one cannot be, the rule says how many there are.
 */
export function useRuleNames(
  promotion: Pick<
    PromotionDetail,
    (typeof GOODS_FIELDS)[GoodsKind] | 'segment' | 'giftProductId'
  > | null,
  gates: RuleNameGates,
): RuleNames {
  const kind = promotion === null ? null : goodsKindOf(promotion);
  const all = promotion === null || kind === null ? NO_IDS : promotion[GOODS_FIELDS[kind]];
  const ids = all.slice(0, NAMED);
  const of = (wanted: GoodsKind, allowed: boolean) => (kind === wanted && allowed ? ids : NO_IDS);
  const products = useRowLookup(of('PRODUCT', gates.products), PRODUCTS);
  const categories = useRowLookup(of('CATEGORY', true), CATEGORIES);
  const brands = useRowLookup(of('BRAND', gates.brands), BRANDS);
  const collections = useRowLookup(of('COLLECTION', gates.collections), COLLECTIONS);
  const groupId = promotion?.segment?.groupId ?? null;
  const groups = useRowLookup(groupId === null || !gates.customers ? NO_IDS : [groupId], GROUPS);

  const giftId = promotion?.giftProductId ?? null;
  const gifts = useRowLookup(giftId === null || !gates.products ? NO_IDS : [giftId], PRODUCTS);

  const nameOf: Readonly<Record<GoodsKind, (id: string) => string | null | undefined>> = {
    PRODUCT: (id) => products.rowOf(id)?.name,
    CATEGORY: (id) => categories.rowOf(id)?.name,
    BRAND: (id) => brands.rowOf(id)?.name,
    COLLECTION: (id) => collections.rowOf(id)?.internalName,
  };
  const names = kind === null ? [] : ids.map(nameOf[kind]);
  const known = names.filter((name): name is string => typeof name === 'string');
  return {
    goods: known.length > 0 && known.length === ids.length ? known : null,
    group: groupId === null ? null : (groups.rowOf(groupId)?.name ?? null),
    gift: giftId === null ? null : (gifts.rowOf(giftId)?.name ?? null),
  };
}
