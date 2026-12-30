import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { CatalogModule } from '../catalog';
import { InventoryModule } from '../inventory';
import { PricingModule } from '../pricing';
import { PromotionsModule } from '../promotions';
import { SellersModule } from '../sellers';
import { TaxModule } from '../tax';
import { CART_POLICY } from './application/ports/cart-policy';
import { CART_REPOSITORY } from './application/ports/cart.repository';
import { CART_DISCOUNT_SOURCE } from './application/ports/cart-discount';
import { CART_TAX_SOURCE } from './application/ports/cart-tax';
import { GUEST_TOKENS } from './application/ports/guest-tokens';
import { RATE_COUNTER_KEYS } from './application/ports/rate-counter-keys';
import { RATE_COUNTER_REPOSITORY } from './application/ports/rate-counter.repository';
import { LINE_FACTS_SOURCE } from './application/ports/line-facts';
import { SAVED_ITEM_REPOSITORY } from './application/ports/saved-item.repository';
import type { SavedDependencies } from './application/saved-operations';
import { MoveSavedToCart } from './application/use-cases/move-saved-to-cart.use-case';
import { RemoveSaved } from './application/use-cases/remove-saved.use-case';
import { SaveForLater } from './application/use-cases/save-for-later.use-case';
import { ViewSaved } from './application/use-cases/view-saved.use-case';
import { AddGuestItem } from './application/use-cases/add-guest-item.use-case';
import { AddItem } from './application/use-cases/add-item.use-case';
import { MergeGuestCart } from './application/use-cases/merge-guest-cart.use-case';
import { RemoveGuestItem } from './application/use-cases/remove-guest-item.use-case';
import { RemoveItem } from './application/use-cases/remove-item.use-case';
import { SetGuestLineQuantity } from './application/use-cases/set-guest-line-quantity.use-case';
import { SetLineQuantity } from './application/use-cases/set-line-quantity.use-case';
import { ViewCart } from './application/use-cases/view-cart.use-case';
import { ViewGuestCart } from './application/use-cases/view-guest-cart.use-case';
import { ClearOrderedLines } from './application/use-cases/clear-ordered-lines.use-case';
import { PurgeInactiveCarts } from './application/use-cases/purge-inactive-carts.use-case';
import { ForgetBuyerCart } from './application/use-cases/forget-buyer-cart.use-case';
import { CART_PRIVACY_FACADE, type CartPrivacyFacade } from './contracts/cart-privacy.facade';
import { ReadCheckoutLines } from './application/use-cases/read-checkout-lines.use-case';
import { ListIdleAccountCarts } from './application/use-cases/list-idle-account-carts.use-case';
import { CountAbandonedCarts } from './application/use-cases/count-abandoned-carts.use-case';
import {
  ABANDONED_CART_TOTALS,
  type AbandonedCartTotalsReader,
} from './application/ports/abandoned-cart-totals';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import {
  CART_ADMIN_FACADE,
  CART_ASSISTANT_FACADE,
  CART_CHECKOUT_FACADE,
  CART_PERMISSIONS,
  CART_REMINDER_FACADE,
  CART_REPORTING_FACADE,
} from './contracts';
import { AdminCustomerCartRead } from './application/use-cases/admin-customer-cart.use-case';
import { AdminCustomerSavedItems } from './application/use-cases/admin-customer-saved-items.use-case';
import { CartAdminFacadeImplementation } from './presentation/cart-admin.facade';
import { ReadAssistantOfferUnits } from './application/use-cases/read-assistant-offer-units.use-case';
import { ViewAssistantCart } from './application/use-cases/view-assistant-cart.use-case';
import { cartProviders } from './infrastructure/cart-providers';
import { CartAssistantFacadeImplementation } from './presentation/cart-assistant.facade';
import { CartCheckoutFacadeImplementation } from './presentation/cart-checkout.facade';
import { CartReminderFacadeImplementation } from './presentation/cart-reminder.facade';
import { CartReportingFacadeImplementation } from './presentation/cart-reporting.facade';
import { CartController } from './presentation/cart.controller';
import { purgeInactiveCartsJob } from './presentation/jobs/purge-inactive-carts.job';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: SavedDependencies) => U;

const PORTS: readonly [keyof SavedDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['carts', CART_REPOSITORY],
  ['tokens', GUEST_TOKENS],
  ['policy', CART_POLICY],
  ['facts', LINE_FACTS_SOURCE],
  ['tax', CART_TAX_SOURCE],
  ['discount', CART_DISCOUNT_SOURCE],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
  ['counters', RATE_COUNTER_REPOSITORY],
  ['counterKeys', RATE_COUNTER_KEYS],
  ['saved', SAVED_ITEM_REPOSITORY],
];

/** Every cart use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SavedDependencies,
      ),
  };
}

/**
 * The cart (docs/design/domain/cart.md, simplified for speed mode): a customer's or a guest's
 * lines of sell units, checked against catalog, sellers, pricing and inventory on every read and
 * every add, and a signed-in customer's saved-for-later list. The cart reserves no stock and fixes no price; the hold and the price lock arrive
 * with checkout.
 */
@Module({
  imports: [
    CatalogModule,
    SellersModule,
    PricingModule,
    InventoryModule,
    TaxModule,
    PromotionsModule,
  ],
  controllers: [CartController],
  providers: [
    ...cartProviders,
    ...[
      ViewCart,
      AddItem,
      SetLineQuantity,
      RemoveItem,
      MergeGuestCart,
      ViewGuestCart,
      ReadCheckoutLines,
      ClearOrderedLines,
      AddGuestItem,
      SetGuestLineQuantity,
      RemoveGuestItem,
      ViewSaved,
      SaveForLater,
      MoveSavedToCart,
      RemoveSaved,
      ListIdleAccountCarts,
      // Customers management phase 2b: the admin's reads of one customer's cart.
      AdminCustomerCartRead,
      AdminCustomerSavedItems,
      ViewAssistantCart,
      ReadAssistantOfferUnits,
      // Account erasure: the cart and the saved items go with the account.
      ForgetBuyerCart,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    registerPermissions('cart', CART_PERMISSIONS),
    {
      provide: PurgeInactiveCarts,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        CART_REPOSITORY,
        RATE_COUNTER_REPOSITORY,
        SAVED_ITEM_REPOSITORY,
        CART_POLICY,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: SavedDependencies['unitOfWork'],
        carts: SavedDependencies['carts'],
        counters: SavedDependencies['counters'],
        saved: SavedDependencies['saved'],
        policy: SavedDependencies['policy'],
        clock: SavedDependencies['clock'],
      ) => new PurgeInactiveCarts(gate, { unitOfWork, carts, counters, saved, policy, clock }),
    },
    registerJobsFrom('cart', [PurgeInactiveCarts], (purge: PurgeInactiveCarts) => [
      purgeInactiveCartsJob(purge),
    ]),
    {
      provide: CART_CHECKOUT_FACADE,
      inject: [ReadCheckoutLines, ClearOrderedLines],
      useFactory: (read: ReadCheckoutLines, clear: ClearOrderedLines) =>
        new CartCheckoutFacadeImplementation(read, clear),
    },
    {
      provide: CART_PRIVACY_FACADE,
      inject: [ForgetBuyerCart],
      useFactory: (forget: ForgetBuyerCart): CartPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
    {
      provide: CART_REMINDER_FACADE,
      inject: [ListIdleAccountCarts],
      useFactory: (list: ListIdleAccountCarts) => new CartReminderFacadeImplementation(list),
    },
    // Dashboards v2, phase 2: reporting's nightly abandoned-cart snapshot (counts only).
    {
      provide: CountAbandonedCarts,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ABANDONED_CART_TOTALS],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, totals: AbandonedCartTotalsReader) =>
        new CountAbandonedCarts(gate, { unitOfWork, totals }),
    },
    {
      provide: CART_REPORTING_FACADE,
      inject: [CountAbandonedCarts],
      useFactory: (count: CountAbandonedCarts) => new CartReportingFacadeImplementation(count),
    },
    {
      provide: CART_ADMIN_FACADE,
      inject: [AdminCustomerCartRead, AdminCustomerSavedItems],
      useFactory: (cart: AdminCustomerCartRead, saved: AdminCustomerSavedItems) =>
        new CartAdminFacadeImplementation(cart, saved),
    },
    {
      provide: CART_ASSISTANT_FACADE,
      inject: [ViewAssistantCart, ReadAssistantOfferUnits],
      useFactory: (view: ViewAssistantCart, units: ReadAssistantOfferUnits) =>
        new CartAssistantFacadeImplementation(view, units),
    },
  ],
  exports: [
    CART_PRIVACY_FACADE,
    CART_CHECKOUT_FACADE,
    CART_REMINDER_FACADE,
    CART_ADMIN_FACADE,
    CART_ASSISTANT_FACADE,
    CART_REPORTING_FACADE,
  ],
})
export class CartModule {}
