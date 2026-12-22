import type { Money } from '@mondapac/shared-kernel';
import type {
  AlternativeStore,
  BasketBudget,
  LineEconomy,
  BasketLine,
  BasketOption,
  BasketProposal,
  BasketStore,
  NotFoundLine,
  UncertainLine,
} from '../domain/plan-basket';
import type { BasketDietSummary } from '../domain/diet-constraint';

// The wire shape of the `basket-proposal` card, written out field by field: a domain field never
// reaches the API by accident, and a rename in the domain is a compile error here (stage 1, F1
// builds against this).

const money = (value: Money) => ({ amount: value.amount.toString(), currency: value.currency });

const optionBody = (option: BasketOption) => ({
  offerId: option.offerId,
  productId: option.productId,
  sellerId: option.sellerId,
  sellerName: option.sellerName,
  name: option.name,
  price: money(option.price),
  priceFrom: option.priceFrom,
  taxInclusive: option.taxInclusive,
  quantity: option.quantity,
  sizeNote: option.sizeNote,
  variantId: option.variantId,
  maxQuantity: option.maxQuantity,
});

const economyBody = (economy: LineEconomy) => ({
  reasons: [...economy.reasons],
  unitPrice:
    economy.unitPrice === null
      ? null
      : { price: money(economy.unitPrice.price), per: economy.unitPrice.per },
  usual: economy.usual === null ? null : optionBody(economy.usual),
});

const budgetBody = (budget: BasketBudget) => ({
  limit: money(budget.limit),
  within: budget.within,
  left: budget.left.map((line) => ({
    itemIndex: line.itemIndex,
    text: line.text,
    lineTotal: money(line.lineTotal),
  })),
});

const lineBody = (line: BasketLine) => ({
  itemIndex: line.itemIndex,
  text: line.text,
  offerId: line.offerId,
  productId: line.productId,
  sellerId: line.sellerId,
  name: line.name,
  quantity: line.quantity,
  price: money(line.price),
  lineTotal: money(line.lineTotal),
  priceFrom: line.priceFrom,
  taxInclusive: line.taxInclusive,
  sizeNote: line.sizeNote,
  variantId: line.variantId,
  maxQuantity: line.maxQuantity,
  alternatives: line.alternatives.map(optionBody),
  economy: line.economy === null ? null : economyBody(line.economy),
});

const storeBody = (store: BasketStore) => ({
  sellerId: store.sellerId,
  sellerName: store.sellerName,
  lines: store.lines.map(lineBody),
  subtotal: money(store.subtotal),
  subtotalIsFrom: store.subtotalIsFrom,
});

const uncertainBody = (line: UncertainLine) => ({
  itemIndex: line.itemIndex,
  text: line.text,
  options: line.options.map(optionBody),
});

const notFoundBody = (line: NotFoundLine) => ({
  itemIndex: line.itemIndex,
  text: line.text,
  reason: line.reason,
});

const alternativeStoreBody = (store: AlternativeStore) => ({
  sellerId: store.sellerId,
  sellerName: store.sellerName,
  covered: store.covered,
  total: money(store.total),
});

/** The diet filter of the card (stage 5): codes and counts only, the labels are the storefront's. */
const dietBody = (diet: BasketDietSummary) => ({
  allergens: diet.allergens.map(({ code, level, source }) => ({ code, level, source })),
  diets: diet.diets.map(({ code, source }) => ({ code, source })),
  relaxed: [...diet.relaxed],
  excludedNotRecorded: diet.excludedNotRecorded,
  excludedNotMatching: diet.excludedNotMatching,
  filteredLines: [...diet.filteredLines],
  profile: diet.profile,
  checkLabel: diet.checkLabel,
});

/**
 * The `basket-proposal` card as JSON (money as `{ amount: "<minor units>", currency }`); `diet` only
 * when a diet filter applied.
 */
export const basketCardBody = (proposal: BasketProposal, diet?: BasketDietSummary) => ({
  kind: 'basket-proposal' as const,
  ...(diet === undefined ? {} : { diet: dietBody(diet) }),
  proposal: {
    mode: proposal.mode,
    goal: proposal.goal,
    itemCount: proposal.itemCount,
    stores: proposal.stores.map(storeBody),
    uncertain: proposal.uncertain.map(uncertainBody),
    notFound: proposal.notFound.map(notFoundBody),
    alternativeStores: proposal.alternativeStores.map(alternativeStoreBody),
    total: proposal.total === null ? null : money(proposal.total),
    totalIsFrom: proposal.totalIsFrom,
    usualTotal: proposal.usualTotal === null ? null : money(proposal.usualTotal),
    savings: proposal.savings === null ? null : money(proposal.savings),
    budget: proposal.budget === null ? null : budgetBody(proposal.budget),
    deliveryShownAtCheckout: proposal.deliveryShownAtCheckout,
  },
});
