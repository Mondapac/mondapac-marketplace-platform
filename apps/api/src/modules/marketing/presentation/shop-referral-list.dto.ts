import { ApiProperty } from '@nestjs/swagger';
import type { ReferralTermsCost } from '../application/use-cases/preview-referral-terms.use-case';
import type { ShopReferralCounts } from '../application/use-cases/count-shop-referrals.use-case';
import {
  SHOP_REFERRAL_VIEWS,
  type ShopReferralPage,
  type ShopReferralRow,
} from '../application/use-cases/list-shop-referrals.use-case';
import {
  SHOP_REFERRAL_COST_FINDINGS,
  SHOP_REFERRAL_COST_LEFT_OUT,
  SHOP_REFERRAL_COST_PARTS,
} from '../domain/referral-cost';
import { SellerReferralBody, sellerReferralBody } from './seller-referral.dto';

// Bodies of the admin's list of shop referrals and of the cost check (marketing plan PR 3.7).

export class ShopReferralRowBody extends SellerReferralBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The store name of the new shop; null when it is not known now.',
  })
  shopName!: string | null;
  @ApiProperty({ nullable: true, type: String }) referringShopName!: string | null;
}
export class ShopReferralPageBody {
  @ApiProperty({ enum: [...SHOP_REFERRAL_VIEWS] }) view!: string;
  @ApiProperty({ type: [ShopReferralRowBody] }) items!: ShopReferralRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with paging=prev-next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ description: 'More than 200 shops have this name: ask for a longer one.' })
  searchCapped!: boolean;
}
export class ShopReferralCountsBody {
  @ApiProperty({ type: Object, description: 'The count of each tab.' })
  counts!: ShopReferralCounts['counts'];
  @ApiProperty() searchCapped!: boolean;
}

export class ShopReferralCostLineBody {
  @ApiProperty({ enum: [...SHOP_REFERRAL_COST_PARTS] }) part!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null: no limit.' })
  mostMinor!: string | null;
}
export class ShopReferralCostBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: [ShopReferralCostLineBody], description: 'The parts that cost something.' })
  lines!: ShopReferralCostLineBody[];
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The most one referral can cost; null when a part has no limit.',
  })
  totalMinor!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "What the goal's sales leave: the normal commission less card fees, as if every sale were " +
      'taxed (tax-free goods leave more). Can be below zero; null ' +
      'when the Market does not say what an order leaves.',
  })
  leftMinor!: string | null;
  @ApiProperty({ enum: [...SHOP_REFERRAL_COST_FINDINGS], isArray: true })
  findings!: readonly string[];
  @ApiProperty({
    enum: [...SHOP_REFERRAL_COST_LEFT_OUT],
    isArray: true,
    description: 'What `leftMinor` does not count; the page must say so.',
  })
  leftOut!: readonly string[];
}

const rowBody = (row: ShopReferralRow): ShopReferralRowBody => ({
  ...sellerReferralBody(row),
  shopName: row.shopName,
  referringShopName: row.referringShopName,
});
export const shopReferralPageBody = (page: ShopReferralPage): ShopReferralPageBody => ({
  view: page.view,
  items: page.items.map(rowBody),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
  searchCapped: page.searchCapped,
});
export const shopReferralCostBody = (cost: ReferralTermsCost): ShopReferralCostBody => ({
  currency: cost.currency,
  lines: cost.lines.map(({ part, mostMinor }) => ({
    part,
    mostMinor: mostMinor?.toString() ?? null,
  })),
  totalMinor: cost.totalMinor?.toString() ?? null,
  leftMinor: cost.leftMinor?.toString() ?? null,
  findings: cost.findings,
  leftOut: SHOP_REFERRAL_COST_LEFT_OUT,
});
