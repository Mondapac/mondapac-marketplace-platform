import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SellersFacade } from '../../sellers';
import type { PickupAddresses } from '../application/ports/pickup-addresses';

/**
 * {@link PickupAddresses} through sellers' `buyerPickupAddress` (audited per read), with the
 * buyer's context unchanged. The Market's seller `address.format` orders the lines: its locality,
 * region and postcode share the last one. Any refusal or fault is null (sellers logs its code);
 * nothing of the address is logged here.
 */
export class FacadePickupAddresses implements PickupAddresses {
  constructor(
    private readonly sellers: Pick<SellersFacade, 'buyerPickupAddress'>,
    private readonly markets: Pick<MarketRegistry, 'get'>,
  ) {}

  async linesOf(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: Id<'SellerOrder'> },
  ): Promise<readonly string[] | null> {
    const format = this.markets.get(context.market.marketId).sellers?.address;
    if (format === undefined) return null;
    try {
      const read = await this.sellers.buyerPickupAddress(context, request);
      if (!read.ok) return null;
      const address = read.value.operatingAddress;
      const area = new Set([format.localityField, format.regionField, format.postcodeField]);
      const street: string[] = [];
      const last: string[] = [];
      for (const { key } of format.fields) {
        const value = Object.hasOwn(address, key) ? (address[key] ?? '').trim() : '';
        if (value !== '') (area.has(key) ? last : street).push(value);
      }
      // Without a street line there is nowhere to go to: not an address.
      if (street.length === 0) return null;
      return last.length === 0 ? street : [...street, last.join(' ')];
    } catch {
      return null;
    }
  }
}
