import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  ORDERING_COURIER_INVOICE_FACADE,
  OrderingModule,
  type OrderingCourierInvoiceFacade,
} from '../ordering';
import { INVOICE_ORDER_FACTS } from './application/ports/invoice-order-facts';
import type { LateBoundInvoiceOrderFacts } from './infrastructure/late-bound-invoice-order-facts';
import { OrderingInvoiceOrderFacts } from './infrastructure/ordering-invoice-order-facts';
import { ShippingModule } from './shipping.module';

/**
 * Binds ordering's references and frozen quotes to the check of a courier's invoice. A module of its
 * own because ordering imports shipping: `ShippingModule` provides a reader that refuses until this
 * module binds the real one at start, and this module (which imports both) is registered beside them
 * in `modules/index.ts`, like `SellerHealthModule`. Not exported from the shipping entry point, so no
 * file cycle forms.
 */
@Module({ imports: [ShippingModule, OrderingModule] })
export class CourierInvoiceOrdersModule implements OnModuleInit {
  constructor(
    @Inject(INVOICE_ORDER_FACTS) private readonly facts: LateBoundInvoiceOrderFacts,
    @Inject(ORDERING_COURIER_INVOICE_FACADE)
    private readonly ordering: OrderingCourierInvoiceFacade,
  ) {}

  onModuleInit(): void {
    this.facts.bind(new OrderingInvoiceOrderFacts(this.ordering));
  }
}
