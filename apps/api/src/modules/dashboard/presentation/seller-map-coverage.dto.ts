import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LIST_PAGING_MODES } from '../../../platform/list-query';
import {
  MAP_POSTCODE_SORTS,
  MAP_POSTCODE_VIEWS,
  type MapPostcodeListRow,
} from '../domain/map-postcodes';
import type { MapPostcodePage } from '../application/use-cases/list-map-postcodes.use-case';
import type { SellerMapCoverage } from '../application/use-cases/view-seller-map-coverage.use-case';
import { COVERAGE_BANDS } from '../domain/seller-map-coverage';
import { money, MoneyBody } from './kpi-values.dto';
import {
  CENTRE,
  COUNCIL_NAME,
  SellerMapCoverageBody,
  SellerMapMoneyStateBody,
} from './seller-map.dto';

const DISTANCE = {
  type: Number,
  nullable: true,
  description:
    'The straight line between the points of two postcodes, to one decimal, in the Market\u2019s unit; ' +
    '0 for a postcode with such a seller. Null: no such seller anywhere, which counts as `far`.',
} as const;

class AreaRequest {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'QLD',
    description: 'The region of the area, where the Market has regions.',
  })
  region?: string | null;
  @ApiProperty({ example: 'greater-brisbane' }) area!: string;
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Measures to sellers that carry this business activity; absent: to any seller.',
  })
  activityId?: string | null;
}

export class SellerMapCoverageRequest extends AreaRequest {}

export class SellerMapBandsBody {
  @ApiProperty() near!: number;
  @ApiProperty() between!: number;
  @ApiProperty() far!: number;
}

export class SellerMapCoveredPostcodeBody {
  @ApiProperty() postcode!: string;
  @ApiProperty(COUNCIL_NAME) council!: string | null;
  @ApiProperty(DISTANCE) distance!: number | null;
  @ApiProperty({ enum: COVERAGE_BANDS }) band!: string;
}

export class SellerMapCoveringBody {
  @ApiProperty() postcode!: string;
  @ApiProperty(CENTRE) centre!: readonly [number, number];
}

export class SellerMapCoverageAnswerBody {
  @ApiProperty({ type: String, nullable: true }) region!: string | null;
  @ApiProperty() area!: string;
  @ApiProperty({ type: SellerMapCoverageBody }) distances!: SellerMapCoverageBody;
  @ApiProperty({ type: SellerMapBandsBody, description: 'Postcodes of the area by band.' })
  bands!: SellerMapBandsBody;
  @ApiProperty({
    type: [SellerMapCoveredPostcodeBody],
    description: 'Every postcode of the area with a shape.',
  })
  postcodes!: SellerMapCoveredPostcodeBody[];
  @ApiProperty({
    type: [SellerMapCoveringBody],
    description: 'The postcodes with such a seller, in the area or within the far distance of it.',
  })
  from!: SellerMapCoveringBody[];
}

export const sellerMapCoverageBody = (answer: SellerMapCoverage): SellerMapCoverageAnswerBody => ({
  region: answer.scope.region,
  area: answer.scope.area!,
  distances: { ...answer.distances },
  bands: { ...answer.bands },
  postcodes: answer.postcodes.map(({ postcode, council, distance, band }) => ({
    postcode,
    council,
    distance,
    band,
  })),
  from: answer.from.map(({ postcode, centre }) => ({ postcode, centre })),
});

export class MapPostcodeSelectionRequest extends AreaRequest {
  @ApiPropertyOptional({
    enum: ['today', '7d', '30d', 'month', 'custom'],
    description: 'The days of the sales; `30d` when absent. The distance is always as of now.',
  })
  period?: string;
  @ApiPropertyOptional({ example: '2026-12-01' }) from?: string;
  @ApiPropertyOptional({ example: '2026-12-24' }) to?: string;
  @ApiPropertyOptional({
    enum: MAP_POSTCODE_VIEWS,
    description: '`far`: no seller within the far distance; `sales`: something was sold there.',
  })
  view?: string;
  @ApiPropertyOptional({ enum: COVERAGE_BANDS }) band?: string;
  @ApiPropertyOptional({ description: 'The code of a council, one of `councils`.' })
  council?: string;
  @ApiPropertyOptional({ example: '41', description: 'The first characters of the postcode.' })
  q?: string;
  @ApiPropertyOptional({ enum: MAP_POSTCODE_SORTS }) sort?: string;
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) direction?: string;
}

export class MapPostcodeListRequest extends MapPostcodeSelectionRequest {
  @ApiPropertyOptional({ minimum: 1, maximum: 1000 }) page?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) pageSize?: number;
  @ApiPropertyOptional({ enum: LIST_PAGING_MODES }) paging?: string;
}

export class MapPostcodeExportRequest extends MapPostcodeSelectionRequest {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'] }) format?: string;
  @ApiPropertyOptional({
    type: [String],
    maxItems: 200,
    description: 'The postcodes ticked one by one; absent: every one of the filter.',
  })
  ids?: string[];
}

export class MapPostcodeRowBody {
  @ApiProperty() postcode!: string;
  @ApiProperty(COUNCIL_NAME) council!: string | null;
  @ApiProperty(DISTANCE) distance!: number | null;
  @ApiProperty({
    enum: COVERAGE_BANDS,
    nullable: true,
    description: 'Null without `catalog.product.view`.',
  })
  band!: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Sellers with a paid order in the period, of any activity. Null when not known.',
  })
  selling!: number | null;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'Of every seller there, of any activity. Null as `money` says.',
  })
  gmvWithTax!: MoneyBody | null;
}

export class MapPostcodeCouncilBody {
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
}

export class MapPostcodeListBody {
  @ApiProperty({ type: [MapPostcodeRowBody] }) items!: MapPostcodeRowBody[];
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: LIST_PAGING_MODES }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty() areaName!: string;
  @ApiProperty() postcodeLabel!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: councils are not known.' })
  councilLabel!: string | null;
  @ApiProperty({ type: [MapPostcodeCouncilBody] }) councils!: MapPostcodeCouncilBody[];
  @ApiProperty({ type: SellerMapCoverageBody }) distances!: SellerMapCoverageBody;
  @ApiProperty({
    type: SellerMapMoneyStateBody,
    nullable: true,
    description: 'Null without `commission-payouts.settlement.view`.',
  })
  money!: SellerMapMoneyStateBody | null;
}

const rowBody = (
  { postcode, council, distance, selling, gmv }: MapPostcodeListRow,
  currency: string | null,
): MapPostcodeRowBody => ({
  postcode,
  council,
  distance: distance?.nearest ?? null,
  band: distance?.band ?? null,
  selling,
  gmvWithTax: gmv === null || currency === null ? null : money(gmv, currency),
});

export function mapPostcodeListBody(answer: MapPostcodePage): MapPostcodeListBody {
  const { page, settings, money: state } = answer;
  const currency = state?.status === 'ok' ? state.currency : null;
  return {
    ...page,
    items: page.items.map((row) => rowBody(row, currency)),
    areaName: answer.areaName,
    postcodeLabel: settings.postcodeLabel,
    councilLabel: settings.councilLabel,
    councils: answer.councils.map(({ code, name }) => ({ code, name })),
    distances: { ...settings.coverage },
    money: state === null ? null : { status: state.status, currency },
  };
}
