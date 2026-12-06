import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  FIXED_LIST_COVERAGE,
  type FixedListCoverageRegistry,
  type FixedListCoverageSource,
} from '../../platform/languages/fixed-list-coverage';
import {
  BUYER_LANGUAGE_COUNT,
  type BuyerLanguageCountRegistry,
  type BuyerLanguageCountSource,
} from '../../platform/languages/buyer-language-count';
import { CATALOG_FIXED_LISTS, CatalogModule } from '../catalog';
import { CERTIFICATION_FIXED_LISTS, CertificationModule } from '../certification';
import { IDENTITY_CUSTOMER_LANGUAGE_COUNT, IdentityModule } from '../identity';

/**
 * Binds the owners of fixed lists (catalog: categories, attributes, values, tags; certification:
 * certificate types) to the languages publish gate, and identity's count of buyers who keep a
 * language to the Turn off impact line (language module build phase 10). A module of
 * its own because catalog reaches modules that import languages: `LanguagesModule` provides a
 * registry that fails closed (the fixed-lists check is not done) until this module binds the
 * sources at start. Registered beside the other binding modules in `modules/index.ts`; not
 * exported from the languages entry point.
 */
@Module({ imports: [CatalogModule, CertificationModule, IdentityModule] })
export class LanguagesGateBindingModule implements OnModuleInit {
  constructor(
    @Inject(FIXED_LIST_COVERAGE) private readonly registry: FixedListCoverageRegistry,
    @Inject(CATALOG_FIXED_LISTS) private readonly catalog: FixedListCoverageSource,
    @Inject(CERTIFICATION_FIXED_LISTS) private readonly certification: FixedListCoverageSource,
    @Inject(BUYER_LANGUAGE_COUNT) private readonly buyerCounts: BuyerLanguageCountRegistry,
    @Inject(IDENTITY_CUSTOMER_LANGUAGE_COUNT) private readonly identity: BuyerLanguageCountSource,
  ) {}

  onModuleInit(): void {
    this.registry.bind(this.catalog);
    this.registry.bind(this.certification);
    this.buyerCounts.bind(this.identity);
  }
}
