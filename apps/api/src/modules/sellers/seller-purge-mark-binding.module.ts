import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { IdentityModule } from '../identity';
import {
  IDENTITY_SELLER_PURGE_MARK,
  type SellerPurgeMarkBinding,
} from '../identity/contracts/seller-purge-mark.binding';
import { PurgeMarkOfSeller } from './application/use-cases/purge-mark-of-seller.use-case';
import { SellersModule } from './sellers.module';

/**
 * Binds the lasting mark of a purged application to identity, which then gives such a seller no invitation and
 * no further application. A module of its own because sellers imports identity, registered beside the other
 * binding modules in `modules/index.ts`; not exported from the sellers entry point.
 */
@Module({ imports: [IdentityModule, SellersModule] })
export class SellerPurgeMarkBindingModule implements OnModuleInit {
  constructor(
    @Inject(IDENTITY_SELLER_PURGE_MARK) private readonly identity: SellerPurgeMarkBinding,
    private readonly mark: PurgeMarkOfSeller,
  ) {}

  onModuleInit(): void {
    this.identity.bind({
      wasPurged: async (context, sellerId) => {
        const answer = await this.mark.execute(context, { sellerId });
        if (!answer.ok) throw new Error(`sellers.purgeMarkOfSeller refused: ${answer.error.code}`);
        return answer.value;
      },
    });
  }
}
