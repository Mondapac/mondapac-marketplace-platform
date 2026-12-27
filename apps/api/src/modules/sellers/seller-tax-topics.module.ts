import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { TaxModule } from '../tax';
import {
  ADVISER_TOPICS_FACADE,
  topicsAreOpen,
  type AdviserTopicsFacade,
} from '../tax/contracts/adviser-topics.contract';
import { UNREGISTERED_SELLERS_TOPIC } from './application/ports/buying-gate';
import type { LateBoundUnregisteredSellersTopic } from './infrastructure/late-bound-unregistered-sellers-topic';
import { SellersModule } from './sellers.module';

/**
 * Binds the adviser topic `unregistered-sellers` of the buying gate to tax (ADR-0073 decision 3.5). A
 * module of its own because tax imports sellers, registered beside them in `modules/index.ts` like
 * `SellerTaxRegistrationModule`. Not exported from the sellers entry point.
 */
@Module({ imports: [SellersModule, TaxModule] })
export class SellerTaxTopicsModule implements OnModuleInit {
  constructor(
    @Inject(UNREGISTERED_SELLERS_TOPIC) private readonly topic: LateBoundUnregisteredSellersTopic,
    @Inject(ADVISER_TOPICS_FACADE) private readonly tax: AdviserTopicsFacade,
  ) {}

  onModuleInit(): void {
    const { tax } = this;
    this.topic.bind({
      isOpen: (context) => topicsAreOpen(tax, context, ['unregistered-sellers']),
    });
  }
}
