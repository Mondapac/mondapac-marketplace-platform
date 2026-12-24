import type { BuyerDirectory } from '../application/ports/member-directory';

/** Answers `unavailable` until `MembershipsOrderEventsModule` binds identity at start. */
export class LateBoundBuyerDirectory implements BuyerDirectory {
  #bound: BuyerDirectory | null = null;

  bind(directory: BuyerDirectory): void {
    this.#bound = directory;
  }

  names: BuyerDirectory['names'] = async (context, ids) =>
    this.#bound === null ? 'unavailable' : this.#bound.names(context, ids);

  search: BuyerDirectory['search'] = async (context, term) =>
    this.#bound === null ? 'unavailable' : this.#bound.search(context, term);
}
