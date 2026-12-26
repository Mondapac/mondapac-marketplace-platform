import { ApiProperty } from '@nestjs/swagger';
import type {
  PriceNow,
  ShopPointsPriceView,
} from '../application/use-cases/view-shop-points-price.use-case';
import type { OwnShopPoints } from '../application/use-cases/view-own-shop-points.use-case';
import { MAX_SHOP_PRODUCTS, type ShopPointsTerms } from '../domain/shop-points';

// The extra points shops give and pay for (marketing PR 6.8). Amounts are digit strings of minor units
// (ADR-0007).

const PRICE = 'What a shop pays for 100 points, in minor units without tax. Digits only.';
const VERSION = 'What `expectedVersion` of the next change has to be.';

export class ShopPointsPriceBody {
  @ApiProperty({ description: VERSION }) version!: number;
  @ApiProperty({ description: PRICE }) pricePer100Minor!: string;
  @ApiProperty() currency!: string;
}

export class ShopPointsPriceViewBody extends ShopPointsPriceBody {
  @ApiProperty({ description: 'Whether shops can give extra points now.' }) open!: boolean;
  @ApiProperty({ description: 'The highest `pricePer100Minor` an admin can set. Digits only.' })
  maxPricePer100Minor!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'What 100 points give a buyer at most, by the best money reward that is on. Null: no reward ' +
      'gives money. Digits only.',
  })
  worthPer100Minor!: string | null;
}

export class SetShopPointsPriceRequest {
  @ApiProperty({ minimum: 1, description: 'At most `maxPricePer100Minor`.' })
  pricePer100Minor!: number;
  @ApiProperty() expectedVersion!: number;
}

export class ShopTermsBody {
  @ApiProperty({ description: VERSION }) version!: number;
  @ApiProperty({ description: 'Extra points for each major unit of the currency; 0: none.' })
  perMajor!: number;
  @ApiProperty({
    type: [String],
    format: 'uuid',
    nullable: true,
    description: 'On these products only; null: on everything the shop sells.',
  })
  productIds!: string[] | null;
  @ApiProperty({ description: `${PRICE} Agreed to when it was saved.` }) pricePer100Minor!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ format: 'date-time' }) setAt!: string;
}

export class OwnShopPointsBody {
  @ApiProperty({ description: 'Whether the shop can give extra points now.' }) open!: boolean;
  @ApiProperty() maxPerMajor!: number;
  @ApiProperty({ type: ShopPointsPriceBody, description: 'The price for what is saved now.' })
  price!: ShopPointsPriceBody;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The tax on top of the price, in hundredths of a percent. Null while closed.',
  })
  taxRateBps!: number | null;
  @ApiProperty({ type: ShopTermsBody, nullable: true }) terms!: ShopTermsBody | null;
}

export class SetOwnShopPointsRequest {
  @ApiProperty({ minimum: 0 }) perMajor!: number;
  @ApiProperty({
    type: [String],
    format: 'uuid',
    nullable: true,
    maxItems: MAX_SHOP_PRODUCTS,
  })
  productIds!: string[] | null;
  @ApiProperty({ description: 'The price as it was read: what the shop agrees to.' })
  pricePer100Minor!: number;
  @ApiProperty({ description: '`terms.version` as it was read; 0 without terms.' })
  expectedVersion!: number;
}

export const shopPointsPriceBody = (price: PriceNow): ShopPointsPriceBody => ({
  version: price.version,
  pricePer100Minor: String(price.pricePer100),
  currency: price.currency,
});

export const shopPointsPriceViewBody = (view: ShopPointsPriceView): ShopPointsPriceViewBody => ({
  ...shopPointsPriceBody(view),
  open: view.open,
  maxPricePer100Minor: String(view.maxPricePer100),
  worthPer100Minor: view.worthPer100 === null ? null : String(view.worthPer100),
});

export const shopTermsBody = (terms: ShopPointsTerms): ShopTermsBody => ({
  version: terms.version,
  perMajor: terms.perMajor,
  productIds: terms.productIds && [...terms.productIds],
  pricePer100Minor: String(terms.pricePer100),
  currency: terms.currency,
  setAt: terms.setAt.toString(),
});

export const ownShopPointsBody = (own: OwnShopPoints): OwnShopPointsBody => ({
  open: own.open,
  maxPerMajor: own.maxPerMajor,
  price: shopPointsPriceBody(own.price),
  taxRateBps: own.taxRateBps,
  terms: own.terms && shopTermsBody(own.terms),
});
