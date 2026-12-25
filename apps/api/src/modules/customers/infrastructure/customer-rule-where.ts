import type { Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import { parseGroupRule, type CustomerGroupRule } from '../domain/customer-group-rule';

type Where = Prisma.CustomersCustomerDirectoryWhereInput;

const daysBefore = (now: Temporal.Instant, days: number): Date =>
  new Date(now.epochMilliseconds - days * 24 * 3_600_000);

/**
 * The rule of a stored group. Null for a manual group, and for a document this version cannot read
 * (written by a newer one): such a group matches nobody rather than everybody.
 */
export function storedRule(row: {
  readonly kind: string;
  readonly rule: Prisma.JsonValue;
}): CustomerGroupRule | null {
  if (row.kind !== 'rule') return null;
  const parsed = parseGroupRule(row.rule);
  return parsed.ok ? parsed.value : null;
}

/**
 * The directory rows that meet every condition of a rule at `now`, active customers only. Each
 * condition reads one read model table by its index; a fact that is not known does not match.
 */
export function ruleWhere(rule: CustomerGroupRule, now: Temporal.Instant): Where[] {
  const and: Where[] = [{ status: 'active' }];
  const { orders, recentOrders, lastOrder, areas, categories } = rule;
  if (orders !== null || lastOrder !== null) {
    // Every synced customer has a stats row (all zero before the first order). One without it is
    // not known yet, so it does not count as "never ordered".
    and.push({
      stats: {
        is: {
          orderCount: {
            ...(orders?.min == null ? {} : { gte: orders.min }),
            ...(orders?.max == null ? {} : { lte: orders.max }),
          },
          ...(lastOrder === null
            ? {}
            : {
                lastOrderAt: {
                  ...(lastOrder.olderThanDays === null
                    ? {}
                    : { lt: daysBefore(now, lastOrder.olderThanDays) }),
                  ...(lastOrder.withinDays === null
                    ? {}
                    : { gte: daysBefore(now, lastOrder.withinDays) }),
                },
              }),
        },
      },
    });
  }
  if (recentOrders !== null) {
    // At least N orders in D days: the N-th newest order is inside the window.
    and.push({
      recentOrders: {
        some: { rank: recentOrders.min, orderedAt: { gte: daysBefore(now, recentOrders.days) } },
      },
    });
  }
  if (areas !== null) and.push(mark('area', areas.codes, daysBefore(now, areas.days)));
  if (categories !== null) {
    and.push(mark('category', categories.ids, daysBefore(now, categories.days)));
  }
  return and;
}

const mark = (kind: 'area' | 'category', keys: readonly string[], since: Date): Where => ({
  orderMarks: { some: { kind, key: { in: [...keys] }, lastOrderedAt: { gte: since } } },
});
