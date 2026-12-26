import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { CatalogFacade } from '../../catalog';
import type { SellerSignUpJourneysFacade, SellerSignUpPageStart } from '../../identity';
import type { SellerSetupProgressReader } from '../../sellers';
import type {
  SellerSignUpSources,
  SellerSignUpsUnavailable,
  StartedSellerSignUp,
} from '../application/ports/seller-sign-up-sources';
import type { SellerProgressTimes } from '../domain/seller-sign-ups';

/** {@link SellerSignUpSources} on the public system reads of identity, sellers and catalog. */
export class FacadeSellerSignUpSources implements SellerSignUpSources {
  constructor(
    private readonly identity: SellerSignUpJourneysFacade,
    private readonly sellers: SellerSetupProgressReader,
    private readonly catalog: Pick<CatalogFacade, 'sellersFirstOnSale'>,
  ) {}

  async startedSince(
    context: CallContext,
    since: Temporal.Instant,
    keep: (page: readonly StartedSellerSignUp[]) => Promise<void>,
  ): Promise<Result<void, SellerSignUpsUnavailable>> {
    let after: SellerSignUpPageStart | null = null;
    do {
      const page: Awaited<ReturnType<SellerSignUpJourneysFacade['signUpsStartedSince']>> =
        await this.identity.signUpsStartedSince(context, { since, after });
      if (!page.ok) return err({ code: `identity:${page.error.code}` });
      await keep(page.value.items);
      after = page.value.next;
    } while (after !== null);
    return ok(undefined);
  }

  async progressOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'Seller'>, Partial<SellerProgressTimes>>, SellerSignUpsUnavailable>
  > {
    const setup = await this.sellers.setupProgressOf(context, sellerIds);
    if (!setup.ok) return err({ code: `sellers:${setup.error.code}` });
    const onSale = await this.catalog.sellersFirstOnSale(context, sellerIds);
    if (!onSale.ok) return err({ code: `catalog:${onSale.error.code}` });
    return ok(
      new Map(
        sellerIds.map((sellerId): [Id<'Seller'>, Partial<SellerProgressTimes>] => {
          const file = setup.value.get(sellerId);
          return [
            sellerId,
            {
              ...(file === undefined
                ? {}
                : {
                    business: file.businessAt,
                    store: file.storeAt,
                    address: file.addressAt,
                    submitted: file.submittedAt,
                    approved: file.approvedAt,
                  }),
              firstProduct: onSale.value.get(sellerId) ?? null,
            },
          ];
        }),
      ),
    );
  }
}
