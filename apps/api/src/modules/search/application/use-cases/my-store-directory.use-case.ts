import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { DirectoryPage } from '../../domain/store-directory';
import type { FollowedStores } from '../ports/followed-stores';
import type {
  StoreDirectoryFailure,
  StoreDirectoryReader,
  StoreDirectoryRequest,
} from '../store-directory-reader';

export interface MyStoreDirectoryRequest extends StoreDirectoryRequest {
  /** `1`: only the stores the customer follows. */
  readonly following?: string | undefined;
}

/**
 * `search.my-store-directory` (storefront sellers page filters, phase 4): the public store
 * directory for a signed-in customer, with how many of the stores they follow and the "Stores I
 * follow" filter. Rule `own-resources`: the account is the session's, never the request's. The
 * follows come from engagement on every request and are never cached or logged; the stores
 * themselves are the same public ones. When the follows cannot be read the list still answers
 * without the count, unless it was asked to show only them (`search.unavailable`).
 */
export class ListMyStoreDirectory extends UseCase<
  MyStoreDirectoryRequest,
  DirectoryPage,
  StoreDirectoryFailure | AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.my-store-directory',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly directory: StoreDirectoryReader,
    private readonly follows: FollowedStores,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MyStoreDirectoryRequest,
  ): Promise<Result<DirectoryPage, StoreDirectoryFailure | AccessDenied>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    const { following, ...query } = input;
    return this.directory.page(context, query, {
      following,
      followed: (sellerIds) => this.follows.followedAmong(context, actor.accountId, sellerIds),
    });
  }
}
