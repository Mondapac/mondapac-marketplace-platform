import { ApiProperty } from '@nestjs/swagger';
import type { CouponListCounts } from '../application/use-cases/count-admin-coupons.use-case';
import {
  COUPON_KINDS,
  COUPON_LIST_STATUSES,
  COUPON_LIST_VIEWS,
  type CouponListPage,
  type CouponListRow,
} from '../application/use-cases/list-admin-coupons.use-case';
import { APOLOGY_REASONS } from '../domain/apology';
import { COUPON_SOURCES, COUPON_STATES } from '../domain/coupon';
import { rewardBody } from './coupons.dto';
import { RewardBody } from './promotions.dto';

// Bodies of the admin Coupons super list. Amounts are digit strings of minor units (ADR-0007).

export class CouponListCodesBody {
  @ApiProperty() codes!: number;
  @ApiProperty({ description: 'The least one of the codes may be used.' }) minUsesPerCode!: number;
  @ApiProperty({ description: 'The most one of the codes may be used.' }) maxUsesPerCode!: number;
}

export class CouponListPersonalBody {
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'Null for a caller without customers.customers.view.',
  })
  customerAccountId!: string | null;
  @ApiProperty({ enum: COUPON_SOURCES }) source!: string;
  @ApiProperty({ enum: COUPON_STATES }) state!: string;
  @ApiProperty({ nullable: true, enum: APOLOGY_REASONS }) apologyReason!: string | null;
}

export class CouponListRowBody {
  @ApiProperty({ format: 'uuid', description: "The promotion's, or the coupon's when personal." })
  id!: string;
  @ApiProperty({
    enum: COUPON_KINDS,
    description:
      'CODE: a public code. CODES: generated codes. GROUP: for one customer group. PERSONAL: one ' +
      "customer's coupon.",
  })
  kind!: string;
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) code!: string | null;
  @ApiProperty({
    enum: COUPON_LIST_STATUSES,
    description: "An open personal coupon has its promotion's status.",
  })
  status!: string;
  @ApiProperty({ description: 'Test orders only.' }) testMode!: boolean;
  @ApiProperty({ type: RewardBody }) reward!: RewardBody;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'The uses that hold now.' }) uses!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Null: no limit.' })
  maxUses!: number | null;
  @ApiProperty({ nullable: true, type: CouponListCodesBody, description: 'Generated codes only.' })
  codes!: CouponListCodesBody | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) groupId!: string | null;
  @ApiProperty({ nullable: true, type: CouponListPersonalBody })
  personal!: CouponListPersonalBody | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) endsAt!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'What the platform paid for the uses that hold, minor units; of generated codes the whole ' +
      "promotion's, its personal coupons included. Null without promotions.promotion.manage.",
  })
  costMinor!: string | null;
}

export class CouponListPageBody {
  @ApiProperty({ enum: COUPON_LIST_VIEWS }) view!: string;
  @ApiProperty({ type: [CouponListRowBody] }) items!: CouponListRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with paging=prev-next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class CouponListCountsBody {
  @ApiProperty({ type: Object, description: 'The count of each tab.' })
  counts!: Readonly<Record<string, number>>;
  @ApiProperty({
    description: "The Market's tax ruling is open: a coupon can only be given for test orders.",
  })
  testModeOnly!: boolean;
}

const rowBody = (row: CouponListRow): CouponListRowBody => ({
  id: row.id,
  kind: row.kind,
  promotionId: row.promotionId,
  name: row.name,
  code: row.code,
  status: row.status,
  testMode: row.testMode,
  reward: rewardBody(row.reward),
  currency: row.currency,
  uses: row.uses,
  maxUses: row.maxUses,
  codes:
    row.codes === null
      ? null
      : {
          codes: row.codes.codes,
          minUsesPerCode: row.codes.minUsesPerCode,
          maxUsesPerCode: row.codes.maxUsesPerCode,
        },
  groupId: row.groupId,
  personal: row.personal,
  endsAt: row.endsAt?.toString() ?? null,
  createdAt: row.createdAt.toString(),
  costMinor: row.costMinor === null ? null : String(row.costMinor),
});

export const couponListPageBody = (page: CouponListPage): CouponListPageBody => ({
  view: page.view,
  items: page.items.map(rowBody),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

export const couponListCountsBody = (view: CouponListCounts): CouponListCountsBody => ({
  counts: view.counts,
  testModeOnly: view.testModeOnly,
});
