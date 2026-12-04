import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  MAX_SAVED_FILTERS_PER_OWNER,
  MAX_SHARED_SAVED_FILTERS,
  SAVED_FILTER_LIST_KEYS,
  SAVED_FILTER_NAME_MAX,
  SAVED_FILTER_VISIBILITIES,
  SORT_IDS,
} from '../domain/saved-view';

// The requests and answers of the saved filters and the column choice of the order lists.

export { SAVED_FILTER_LIST_KEYS };

export class OrderFilterConditionsDto {
  @ApiPropertyOptional({ enum: ['none', 'authorised', 'captured', 'voided'] })
  paymentState?: string;

  @ApiPropertyOptional({ enum: ['to-ship', 'shipped', 'delivered'] })
  fulfilment?: string;

  @ApiPropertyOptional({ description: 'A calendar day (yyyy-mm-dd, UTC): placed or paid from it.' })
  from?: string;

  @ApiPropertyOptional({ description: 'A calendar day (yyyy-mm-dd, UTC), included.' })
  to?: string;

  @ApiPropertyOptional({ enum: ['pickup', 'instant', 'same_day', 'scheduled'] })
  deliveryMethod?: string;

  @ApiPropertyOptional({
    enum: [
      'no-carrier',
      'carrier-unknown',
      'cancel-unknown',
      'carrier-exception',
      'carrier-cancelled',
    ],
  })
  attention?: string;

  @ApiPropertyOptional({
    enum: ['admin', 'seller-rejected', 'customer', 'expired', 'not-ready', 'uncollected'],
  })
  cancelKind?: string;

  @ApiPropertyOptional({ description: 'A relative day preset: a part paid in it.' })
  paid?: string;

  @ApiPropertyOptional({ description: 'A relative day preset: a part shipped in it.' })
  shipped?: string;
}

/**
 * The payload shown is the Orders document. The admin Sales lists (admin.ordering.shipments,
 * admin.ordering.pickups, admin.ordering.refunds, admin.ordering.documents) keep another closed document through the
 * generic lists routes: { v: 1, tab, filters?: { <field>: <word> }, sort?, direction?: asc | desc }.
 */
const PAYLOAD_NOTE =
  'The closed document of the list. Orders: as shown. The Sales lists (admin.ordering.shipments, ' +
  'admin.ordering.pickups, admin.ordering.refunds, admin.ordering.documents) use { v: 1, tab, filters?: { field: word }, ' +
  'sort?, direction?: asc | desc } with the vocabulary of that list; see the lists saved-filter routes.';

export class OrderFilterPayloadDto {
  @ApiProperty({ enum: [1] })
  v!: 1;

  @ApiProperty({
    description:
      'The tab: all, one status or, for the admin list, one stage chip (awaiting-acceptance, pickup-waiting, courier-problems, cost-over-cap, awaiting-payment, to-prepare, ready, shipped, delivered, cancelled, refunded); seller: to-ship, shipped, delivered.',
  })
  tab!: string;

  @ApiPropertyOptional({ type: OrderFilterConditionsDto })
  filters?: OrderFilterConditionsDto;

  @ApiPropertyOptional({ enum: SORT_IDS, description: 'Left out for newest first.' })
  sort?: string;
}

export class SavedFilterDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: SAVED_FILTER_LIST_KEYS }) listKey!: string;
  @ApiProperty({ maxLength: SAVED_FILTER_NAME_MAX }) name!: string;
  @ApiProperty({ enum: SAVED_FILTER_VISIBILITIES }) visibility!: string;
  @ApiProperty({ type: OrderFilterPayloadDto, description: PAYLOAD_NOTE })
  payload!: OrderFilterPayloadDto;
  @ApiProperty() ownedByMe!: boolean;
  @ApiProperty() canManage!: boolean;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

export class SavedFilterLimitsDto {
  @ApiProperty({ example: MAX_SAVED_FILTERS_PER_OWNER }) perOwner!: number;
  @ApiProperty({ example: MAX_SHARED_SAVED_FILTERS }) shared!: number;
}

export class SavedFilterListDto {
  @ApiProperty({ type: [SavedFilterDto] }) items!: SavedFilterDto[];
  @ApiProperty({ description: 'Whether the caller may save a filter for everyone.' })
  canShare!: boolean;
  @ApiProperty({ type: SavedFilterLimitsDto }) limits!: SavedFilterLimitsDto;
}

export class SavedFilterCreateRequest {
  @ApiProperty({ enum: SAVED_FILTER_LIST_KEYS }) listKey!: string;
  @ApiProperty({ maxLength: SAVED_FILTER_NAME_MAX }) name!: string;
  @ApiPropertyOptional({
    enum: SAVED_FILTER_VISIBILITIES,
    description: 'Required on the admin list; the seller list is always me.',
  })
  visibility?: string;
  @ApiProperty({ type: OrderFilterPayloadDto, description: PAYLOAD_NOTE })
  payload!: OrderFilterPayloadDto;
}

export class SavedFilterUpdateRequest {
  @ApiProperty({ maxLength: SAVED_FILTER_NAME_MAX }) name!: string;
  @ApiPropertyOptional({
    enum: SAVED_FILTER_VISIBILITIES,
    description:
      'Required on the admin list (name and visibility are both given); left out on the seller list, which is always me.',
  })
  visibility?: string;
}

export class SavedFilterDeletedDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
}
