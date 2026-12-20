import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ServiceAreaStore } from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { addressFromJson } from '../../domain/address';
import type { Sealed } from '../../domain/sealed';
import type { SellerAreaStamps, UnfilledPostcode } from '../ports/seller-area-stamps';
import type { SellerFileCipher } from '../ports/seller-file-cipher';
import type { AddressFormats, ServiceAreas } from '../ports/seller-market-formats';
import type { ServiceAreaSetLock } from '../ports/service-area-set-lock';

export interface FillOperatingPostcodesResult {
  /** Files that got their clear postcode (and the area code computed from it) in this run. */
  readonly filled: number;
  /** Of those, files whose stored area code was different and was corrected. */
  readonly moved: number;
  /** Files whose address could not be read (key destroyed, unreadable content): left as they are. */
  readonly unreadable: number;
}

export type FillOperatingPostcodesFailure = { readonly code: 'access.denied' };

export interface FillOperatingPostcodesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly areaStamps: SellerAreaStamps;
  readonly cipher: SellerFileCipher;
  readonly addressFormats: AddressFormats;
  readonly areas: ServiceAreas;
  readonly serviceAreaLock: ServiceAreaSetLock;
  readonly serviceAreaStore: ServiceAreaStore;
}

/**
 * Files read per page (one read unit, then one write unit under the shared lock). A run walks
 * every page by seller id to the end, with no page cap: files whose address cannot be read stay
 * unfilled, and a cap would let enough of them hide the files after them on every run.
 */
export const FILL_PAGE_SIZE = 100;

/**
 * `sellers.fill-operating-postcodes` (ADR-0060 decision 7, phase 4): stores the clear operating
 * postcode of seller files saved before the column existed, so an area change can move them.
 * Rule `system`, run per hosted Market at worker start and then daily. A page of files with an
 * address and no postcode is read; each address is opened outside any read-write unit (the
 * cipher's rule) inside `sellers`, and only its postcode is kept. Then, in one read-write unit
 * under the Market's shared area-set lock, the area each postcode falls in is read and the
 * postcode and code are written, only where the file still holds the same address and no
 * postcode. Nothing is written while the Market's store has no area (not seeded yet). A file whose address cannot be read keeps no postcode and its code (it is listed when
 * an area change would move it). No address, postcode or seller id is logged: counts only.
 */
export class FillOperatingPostcodes extends UseCase<
  Record<string, never>,
  FillOperatingPostcodesResult,
  FillOperatingPostcodesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.fill-operating-postcodes',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('FillOperatingPostcodes');

  constructor(
    gate: UseCaseGate,
    private readonly deps: FillOperatingPostcodesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<FillOperatingPostcodesResult, FillOperatingPostcodesFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const {
      unitOfWork,
      areaStamps,
      cipher,
      addressFormats,
      areas,
      serviceAreaLock,
      serviceAreaStore,
    } = this.deps;
    const format = addressFormats.formatOf(market);
    const totals = { filled: 0, moved: 0, unreadable: 0 };
    if (format === null) return ok(totals);
    let after: Id<'Seller'> | null = null;
    for (;;) {
      const cursor: Id<'Seller'> | null = after;
      const read: Result<readonly UnfilledPostcode[], never> = await unitOfWork.run<
        readonly UnfilledPostcode[],
        never
      >(market, async () => ok(await areaStamps.unfilled(market, cursor, FILL_PAGE_SIZE)), {
        readOnly: true,
      });
      if (!read.ok) throw new Error('unreachable');
      const files: readonly UnfilledPostcode[] = read.value;
      if (files.length === 0) break;
      after = files[files.length - 1]?.sellerId ?? after;

      const opened: {
        readonly sellerId: Id<'Seller'>;
        readonly address: Sealed<'address'>;
        readonly postcode: string;
      }[] = [];
      for (const file of files) {
        try {
          const json = await cipher.open(market, file.sellerId, 'address', file.address);
          if (!json.ok) {
            totals.unreadable += 1;
            continue;
          }
          const { postcode } = addressFromJson(json.value, format);
          opened.push({ sellerId: file.sellerId, address: file.address, postcode });
        } catch {
          totals.unreadable += 1;
        }
      }
      if (opened.length > 0) {
        const written = await unitOfWork.run(market, async () => {
          await serviceAreaLock.lock(market, 'shared');
          // A Market whose store is not seeded yet has no area at all: computing codes now would
          // clear every seller's code, so the run waits for the seed (the next run fills).
          if ((await serviceAreaStore.countAreas(market)) === 0) return ok(null);
          let filled = 0;
          let moved = 0;
          for (const file of opened) {
            const area = await areas.areaFor(market, file.postcode);
            const code = area?.code ?? null;
            const result = await areaStamps.fill(market, file.sellerId, {
              address: file.address,
              operatingPostcode: file.postcode,
              serviceAreaCode: code,
            });
            if (!result.written) continue;
            filled += 1;
            if (result.codeBefore !== code) moved += 1;
          }
          return ok({ filled, moved });
        });
        if (!written.ok) throw new Error('unreachable');
        if (written.value === null) break;
        totals.filled += written.value.filled;
        totals.moved += written.value.moved;
      }
      if (files.length < FILL_PAGE_SIZE) break;
    }
    if (totals.filled + totals.unreadable > 0) {
      this.#logger.log({
        msg: 'sellers.fill-operating-postcodes',
        ...totals,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok(totals);
  }
}
