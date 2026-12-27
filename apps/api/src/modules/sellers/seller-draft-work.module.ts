import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  CATALOG_SELLER_DRAFTS_FACADE,
  CatalogModule,
  type CatalogSellerDraftsFacade,
} from '../catalog';
import {
  CERTIFICATION_SELLER_DRAFTS_FACADE,
  CertificationModule,
  type CertificationSellerDraftsFacade,
} from '../certification';
import {
  PRICING_SELLER_DRAFTS_FACADE,
  PricingModule,
  type PricingSellerDraftsFacade,
} from '../pricing';
import { SELLER_DRAFT_WORK } from './application/ports/abandoned-applications';
import { FacadeSellerDraftWork } from './infrastructure/facade-seller-draft-work';
import type { LateBoundSellerDraftWork } from './infrastructure/late-bound-seller-draft-work';
import { SellersModule } from './sellers.module';

/**
 * Binds the work on product drafts, prices and certificates to the purge of abandoned applications (seller sign-up
 * PR 0.6b). A module of its own because catalog, pricing and certification import sellers, registered beside them in
 * `modules/index.ts` like `SellerHealthModule`. Not exported from the sellers entry point.
 */
@Module({ imports: [SellersModule, CatalogModule, PricingModule, CertificationModule] })
export class SellerDraftWorkModule implements OnModuleInit {
  constructor(
    @Inject(SELLER_DRAFT_WORK) private readonly work: LateBoundSellerDraftWork,
    @Inject(CATALOG_SELLER_DRAFTS_FACADE) private readonly catalog: CatalogSellerDraftsFacade,
    @Inject(PRICING_SELLER_DRAFTS_FACADE) private readonly pricing: PricingSellerDraftsFacade,
    @Inject(CERTIFICATION_SELLER_DRAFTS_FACADE)
    private readonly certification: CertificationSellerDraftsFacade,
  ) {}

  onModuleInit(): void {
    this.work.bind(
      new FacadeSellerDraftWork('catalog', this.catalog),
      new FacadeSellerDraftWork('pricing', this.pricing),
      new FacadeSellerDraftWork('certification', this.certification),
    );
  }
}
