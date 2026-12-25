import type { Money } from '@mondapac/shared-kernel';
import type { BestsellerItem } from '../application/use-cases/list-bestsellers.use-case';
import type { CardSaleBody } from './search.dto';

const money = (value: Money) => ({ amount: value.amount.toString(), currency: value.currency });

/** The sale of a card as the site reads it, field by field: a price and an end, never an offer id. */
export const cardSaleBody = (sale: BestsellerItem['sale']): CardSaleBody | null =>
  sale === null
    ? null
    : {
        from: money(sale.from),
        varies: sale.varies,
        was: sale.was === null ? null : money(sale.was),
        endsAt: sale.endsAt?.toString() ?? null,
        packDate: sale.packDate,
      };
