import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { DirectoryPage } from '../../domain/store-directory';
import type {
  StoreDirectoryFailure,
  StoreDirectoryReader,
  StoreDirectoryRequest,
} from '../store-directory-reader';

export type { StoreDirectoryRequest } from '../store-directory-reader';

/**
 * `search.store-directory` (storefront sellers page filters, phases 1 and 3): the buyer site's
 * list of every public store with its business activities, the certification types it holds now, its
 * delivery methods, its free-delivery amount, its public rating and its product count, filtered,
 * counted and ordered.
 * Rule `anonymous`; the Market is the request's. The stores come from sellers' published-store
 * directory (may sell now, public fields only); every other fact is read through its owner's
 * facade and degrades on its own (an empty list or `null`), so only sellers failing fails the read
 * (`search.unavailable`). Ratings are the same public summary the store page shows, only past the
 * Market minimum. Of sales only ordering's coarse popularity tier is read, to order the stores; it is
 * never answered. See {@link StoreDirectoryReader} for the composition and its cache.
 */
export class ListStoreDirectory extends UseCase<
  StoreDirectoryRequest,
  DirectoryPage,
  StoreDirectoryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.store-directory',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly directory: StoreDirectoryReader,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: StoreDirectoryRequest,
  ): Promise<Result<DirectoryPage, StoreDirectoryFailure>> {
    return this.directory.page(context, input);
  }
}
