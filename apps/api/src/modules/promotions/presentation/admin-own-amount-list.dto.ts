import { ApiProperty } from '@nestjs/swagger';
import {
  OWN_AMOUNT_VIEWS,
  type OwnAmountPage,
  type OwnAmountRow,
} from '../application/use-cases/list-own-amounts.use-case';
import type { OwnAmountCounts } from '../application/use-cases/count-own-amounts.use-case';
import {
  MAX_BULK_AMOUNTS,
  OWN_AMOUNT_ACTIONS,
} from '../application/use-cases/change-own-amounts.use-case';

// Bodies of "Free delivery by area" and "Free delivery by seller". Amounts are digit strings of
// minor units (ADR-0007).

export class OwnAmountRowBody {
  @ApiProperty({ description: "The area's code or the seller's id." }) id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Null: a code that is no service area, or a seller whose name cannot be told.',
  })
  name!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'The state of an area.' })
  region!: string | null;
  @ApiProperty({
    nullable: true,
    type: Boolean,
    description: 'Mondapac delivers there; null for a seller or an unknown area.',
  })
  delivers!: boolean | null;
  @ApiProperty({ description: 'False: an amount whose code is no service area (any more).' })
  known!: boolean;
  @ApiProperty({ nullable: true, type: String, description: 'Its own amount; null: the default.' })
  ownMinor!: string | null;
  @ApiProperty({ description: 'The amount that applies, minor units.' }) amountMinor!: string;
}

export class OwnAmountSettingsBody {
  @ApiProperty() enabled!: boolean;
  @ApiProperty({ enum: ['WHOLE_CART', 'PER_SELLER'] }) mode!: string;
  @ApiProperty({ enum: ['tax-ruling'], nullable: true }) waitingFor!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'What a row without its own amount uses, minor units.' })
  defaultMinor!: string;
  @ApiProperty({ description: 'Sent back as expectedVersion, and the subject of a code.' })
  version!: number;
}

export class OwnAmountPageBody {
  @ApiProperty({ type: [OwnAmountRowBody] }) items!: OwnAmountRowBody[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty({ nullable: true, type: Number }) total!: number | null;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ enum: OWN_AMOUNT_VIEWS.areas }) view!: string;
  @ApiProperty({ type: OwnAmountSettingsBody }) settings!: OwnAmountSettingsBody;
  @ApiProperty({ type: [String], description: 'The states of the areas, for the filter.' })
  regions!: string[];
}

export class OwnAmountCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() own!: number;
  @ApiProperty() default!: number;
  @ApiProperty({ required: false, description: 'Areas only.' }) unknown?: number;
}

export class ChangeOwnAmountsRequest {
  @ApiProperty({
    enum: OWN_AMOUNT_ACTIONS,
    description:
      'set: `thresholdMinor` as the own amount. default: no own amount. remove: the amounts of ' +
      'unknown areas.',
  })
  action!: string;
  @ApiProperty({ required: false, description: 'For set: minor units, digits only, at least 1.' })
  thresholdMinor?: string;
  @ApiProperty({ description: 'The version of the settings the list was read at.' })
  expectedVersion!: number;
  @ApiProperty({ required: false, type: [String], maxItems: MAX_BULK_AMOUNTS })
  ids?: string[];
  @ApiProperty({
    required: false,
    type: Object,
    description: 'Instead of ids: view, q and the filters, as the list takes them.',
  })
  matching?: object;
  @ApiProperty({
    required: false,
    description: 'Required with matching, but for a dry run: the rowsKey its dry run answered.',
  })
  expectedRows?: string;
  @ApiProperty({ required: false, description: 'Only counts the rows; changes nothing.' })
  dryRun?: boolean;
}

export class OwnAmountsChangedBody {
  @ApiProperty() matched!: number;
  @ApiProperty({ description: 'The rows that got another amount than they had.' })
  changed!: number;
  @ApiProperty() version!: number;
  @ApiProperty({
    required: false,
    description: 'Of a dry run with matching: stands for exactly the rows it holds.',
  })
  rowsKey?: string;
}

const rowBody = (row: OwnAmountRow): OwnAmountRowBody => ({
  id: row.id,
  name: row.name,
  region: row.region,
  delivers: row.delivers,
  known: row.known,
  ownMinor: row.ownMinor?.toString() ?? null,
  amountMinor: row.amountMinor.toString(),
});

export const ownAmountPageBody = (page: OwnAmountPage): OwnAmountPageBody => ({
  items: page.items.map(rowBody),
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  total: page.total,
  hasNext: page.hasNext,
  view: page.view,
  settings: {
    enabled: page.settings.enabled,
    mode: page.settings.mode,
    waitingFor: page.settings.waitingFor,
    currency: page.settings.currency,
    defaultMinor: page.settings.defaultMinor.toString(),
    version: page.settings.version,
  },
  regions: [...page.regions],
});

export const ownAmountCountsBody = (counts: OwnAmountCounts): OwnAmountCountsBody => ({
  all: counts.all ?? 0,
  own: counts.own ?? 0,
  default: counts.default ?? 0,
  ...(counts.unknown === undefined ? {} : { unknown: counts.unknown }),
});
