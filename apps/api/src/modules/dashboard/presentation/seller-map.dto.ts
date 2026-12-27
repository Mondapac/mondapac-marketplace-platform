import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from '@nestjs/swagger';
import { MAP_STATUSES } from '../../sellers';
import type { StreetMap } from '../application/use-cases/view-street-map.use-case';
import type { MapFilterOptions } from '../application/use-cases/view-map-filters.use-case';
import type { OpenedMapPostcode } from '../application/use-cases/open-seller-map-postcode.use-case';
import type {
  MapFigures,
  SellerMapTotals,
} from '../application/use-cases/view-seller-map-totals.use-case';
import type { MoneyFigure } from '../domain/seller-map-money';
import { MAP_SELECTIONS } from '../domain/seller-map-places';
import { NOT_SELLING_REASONS } from '../domain/seller-map-reasons';
import type { SellerCounts } from '../domain/seller-map-totals';
import { KpiPeriodBody } from './dashboard.dto';
import { money, MoneyBody } from './kpi-values.dto';

class SellerMapRequest {
  @ApiPropertyOptional({
    enum: ['today', '7d', '30d', 'month', 'custom'],
    description: 'Market days; `30d` when absent. `custom` needs `from` and `to`.',
  })
  period?: string;
  @ApiPropertyOptional({ example: '2026-12-01' }) from?: string;
  @ApiPropertyOptional({ example: '2026-12-24' }) to?: string;
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Counts only sellers that carry this business activity. Money never follows it.',
  })
  activityId?: string | null;
}

export class SellerMapTotalsRequest extends SellerMapRequest {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'QLD',
    description: 'The region to open; absent: the country.',
  })
  region?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'greater-brisbane',
    description: 'The service area to open, with its region where the Market has regions.',
  })
  area?: string | null;
}

export class SellerMapPostcodeRequest extends SellerMapRequest {
  @ApiPropertyOptional({ example: '4113', description: 'This or `sellerId`, never both.' })
  postcode?: string;
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The postcode of this seller. `not-on-map` when it has none on the map.',
  })
  sellerId?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 1000, description: '1 when absent.' }) page?: number;
}

export class MapSellersFilterBody {
  @ApiPropertyOptional({
    enum: MAP_STATUSES,
    description:
      'Absent: every seller on the map. `approved` holds the selling and the not selling ones. ' +
      '`selling` and `not-selling` need `ordering.order.view`.',
  })
  status?: string;
  @ApiPropertyOptional({
    enum: NOT_SELLING_REASONS,
    description:
      'Only with the status `not-selling`: one row of `whyNotSelling`. `no-product` and `no-order` ' +
      'also need `catalog.product.view`.',
  })
  reason?: string;
  @ApiPropertyOptional({ example: 'QLD', description: 'The region of the seller\u2019s postcode.' })
  region?: string;
  @ApiPropertyOptional({
    enum: MAP_SELECTIONS,
    description:
      '`outside-areas`: a circle outside every service area; `not-on-map`: no postcode, or one ' +
      'without a shape (the figure `withoutCircle` of the totals).',
  })
  selection?: string;
  @ApiPropertyOptional({
    example: '4113',
    description: 'Needs `sellers.business-details.view` and writes one audit row per answer.',
  })
  postcode?: string;
  @ApiPropertyOptional({
    enum: ['today', '7d', '30d', 'month', 'custom'],
    description: 'The days Selling and Not selling look at; `30d` when absent.',
  })
  period?: string;
  @ApiPropertyOptional({ example: '2026-12-01' }) from?: string;
  @ApiPropertyOptional({ example: '2026-12-24' }) to?: string;
}

/** The body of `sellers/admin/sellers/list` (or `/export`) for the view `all`, with `map` beside it. */
export class MapSellersRequest {
  @ApiProperty({ type: MapSellersFilterBody }) map!: MapSellersFilterBody;
  @ApiPropertyOptional({
    example: 'greater-brisbane',
    description:
      'The service area of the seller\u2019s postcode. Every other field is the list\u2019s own.',
  })
  areaCode?: string;
}

export class SellerMapCoverageBody {
  @ApiProperty({ enum: ['km', 'mi'] }) unit!: string;
  @ApiProperty() near!: number;
  @ApiProperty() far!: number;
}

export class SellerMapFilterRegionBody {
  @ApiProperty({ example: 'QLD' }) code!: string;
  @ApiProperty({ example: 'Queensland' }) name!: string;
}

export class SellerMapFiltersBody {
  @ApiProperty({ type: String, nullable: true, example: 'State' }) regionLabel!: string | null;
  @ApiProperty({ type: [SellerMapFilterRegionBody] }) regions!: SellerMapFilterRegionBody[];
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Postcode',
    description: 'Null without `sellers.business-details.view`: no filter by postcode.',
  })
  postcodeLabel!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null as `postcodeLabel`, and while the councils are not known.',
  })
  councilLabel!: string | null;
  @ApiProperty({ type: SellerMapCoverageBody }) coverage!: SellerMapCoverageBody;
  @ApiProperty({
    enum: MAP_STATUSES,
    isArray: true,
    description: 'The statuses the viewer may ask.',
  })
  statuses!: string[];
  @ApiProperty({
    enum: NOT_SELLING_REASONS,
    isArray: true,
    description: 'The reasons for not selling the viewer may ask.',
  })
  reasons!: string[];
  @ApiProperty({ description: 'False: the panel draws the plain map, and sends no Mapbox token.' })
  mapboxEnabled!: boolean;
}

export const sellerMapFiltersBody = (options: MapFilterOptions): SellerMapFiltersBody => ({
  regionLabel: options.regionLabel,
  regions: options.regions.map(({ code, name }) => ({ code, name })),
  postcodeLabel: options.postcodeLabel,
  councilLabel: options.councilLabel,
  coverage: { ...options.coverage },
  statuses: [...options.statuses],
  reasons: [...options.reasons],
  mapboxEnabled: options.mapboxEnabled,
});

export class SellerMapStreetMapBody {
  @ApiProperty({
    enum: ['panel', 'server', 'off'],
    description:
      '`panel`: use the token and the styles; `server`: nothing was ever saved, use the panel\u2019s own ' +
      'configuration; `off`: draw the plain map, whatever that configuration holds.',
  })
  state!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'A public (pk.) Mapbox token, never a secret one; null unless `panel`.',
  })
  token!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'mapbox://styles/mapbox/light-v11' })
  lightStyle!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'mapbox://styles/mapbox/dark-v11' })
  darkStyle!: string | null;
}

export const sellerMapStreetMapBody = (map: StreetMap): SellerMapStreetMapBody =>
  map.state === 'panel'
    ? {
        state: map.state,
        token: map.token,
        lightStyle: map.lightStyle,
        darkStyle: map.darkStyle,
      }
    : { state: map.state, token: null, lightStyle: null, darkStyle: null };

export class SellerMapCountsBody {
  @ApiProperty() approved!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Null unless `selling` is `known`.' })
  selling!: number | null;
  @ApiProperty({ type: Number, nullable: true }) notSelling!: number | null;
  @ApiProperty() waiting!: number;
  @ApiProperty() suspended!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Paid orders of the selling sellers.' })
  orders!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Selling of approved, basis points; null below 10 approved sellers.',
  })
  sellingRateBp!: number | null;
}

export class SellerMapMoneyBody {
  @ApiProperty({
    enum: ['shown', 'merged', 'withheld'],
    description:
      '`merged`: in the sum `otherAreas`; `withheld`: too few selling sellers, also for `notOnMap` ' +
      'of an area without councils. Neither is zero.',
  })
  status!: string;
  @ApiProperty({ type: MoneyBody, nullable: true, description: 'Only when `shown`.' })
  gmvWithTax!: MoneyBody | null;
}

export class SellerMapFiguresBody {
  @ApiProperty({ type: SellerMapCountsBody }) counts!: SellerMapCountsBody;
  @ApiProperty({
    type: SellerMapMoneyBody,
    nullable: true,
    description:
      'Goods sold with tax, before refunds, of every seller whatever the filter. Null without the ' +
      'money key, or when the sales could not be read (`money.status`).',
  })
  money!: SellerMapMoneyBody | null;
}

export const CENTRE: ApiPropertyOptions = {
  type: [Number],
  nullable: true,
  description: '[longitude, latitude] of the place, never of a shop.',
};

export class SellerMapRowBody extends SellerMapFiguresBody {
  @ApiProperty({ enum: ['region', 'area', 'council', 'outside'] }) kind!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null for `outside`.' })
  code!: string | null;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty(CENTRE) centre!: readonly [number, number] | null;
}

export const COUNCIL_NAME: ApiPropertyOptions = {
  type: String,
  nullable: true,
  description: 'The name of its council; null while the Market\u2019s councils are not known.',
};

export class SellerMapPostcodeRowBody extends SellerMapFiguresBody {
  @ApiProperty() postcode!: string;
  @ApiProperty(COUNCIL_NAME) council!: string | null;
  @ApiProperty(CENTRE) centre!: readonly [number, number] | null;
}

export class SellerMapSettingsBody {
  @ApiProperty() countryName!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: the Market has no regions.' })
  regionLabel!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Null: no council table.' })
  councilLabel!: string | null;
  @ApiProperty() postcodeLabel!: string;
  @ApiProperty({ type: SellerMapCoverageBody }) coverage!: SellerMapCoverageBody;
  @ApiProperty({ description: 'False: the panel draws the plain map.' }) mapboxEnabled!: boolean;
}

export class SellerMapScopeBody {
  @ApiProperty({ enum: ['country', 'region', 'area'] }) level!: string;
  @ApiProperty({ type: String, nullable: true }) region!: string | null;
  @ApiProperty({ type: String, nullable: true }) area!: string | null;
  @ApiProperty() name!: string;
  @ApiProperty({
    type: [Number],
    nullable: true,
    description: '[west, south, east, north] around the points of its postcodes: the first view.',
  })
  box!: readonly [number, number, number, number] | null;
}

export class SellerMapMoneyStateBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) currency!: string | null;
}

const SELLING = {
  enum: ['known', 'before-first-order', 'error', 'hidden'],
  description:
    'Whether Selling and Not selling can be told apart: `before-first-order` until the Market has ' +
    'had a paid order, `error` when the orders could not be read, `hidden` without ' +
    '`ordering.order.view`. Unless `known`, show "Approved".',
} as const;

const MONEY_STATE = {
  type: SellerMapMoneyStateBody,
  nullable: true,
  description: 'Null without `commission-payouts.settlement.view`.',
} as const;

export class SellerMapReasonsBody {
  @ApiProperty({
    enum: ['ok', 'error'],
    description:
      '`error`: the products or the store breaks could not be read. No reason is guessed.',
  })
  status!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'No product on sale. Null without `catalog.product.view`, or on `error`.',
  })
  noProduct!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'On sale and without an order in the period. Null as `noProduct`.',
  })
  noOrder!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Paused or closed for days, now.' })
  paused!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Approved under 14 days ago.' })
  recent!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'The reason cannot be said.' })
  unknown!: number | null;
}

export class SellerMapTotalsBody {
  @ApiProperty({ type: SellerMapSettingsBody }) settings!: SellerMapSettingsBody;
  @ApiProperty({ type: KpiPeriodBody }) period!: KpiPeriodBody;
  @ApiProperty({ type: SellerMapScopeBody }) scope!: SellerMapScopeBody;
  @ApiProperty(SELLING) selling!: string;
  @ApiProperty(MONEY_STATE) money!: SellerMapMoneyStateBody | null;
  @ApiProperty({ type: SellerMapFiguresBody }) total!: SellerMapFiguresBody;
  @ApiProperty({
    enum: ['region', 'area', 'council'],
    nullable: true,
    description: 'What the rows are; null: an area while no council is known, with no rows.',
  })
  rowKind!: string | null;
  @ApiProperty({
    type: [SellerMapRowBody],
    description: 'With `notOnMap` they add up to `total` (when `rowKind` is not null).',
  })
  rows!: SellerMapRowBody[];
  @ApiProperty({
    type: SellerMapFiguresBody,
    description:
      'Sellers of this level that no row holds: no postcode, one without a shape, or for the country ' +
      'one in no region. Those in no region may have a circle, so this is not `withoutCircle`.',
  })
  notOnMap!: SellerMapFiguresBody;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'The money of the `merged` groups together; null when none is merged.',
  })
  otherAreas!: MoneyBody | null;
  @ApiProperty({
    description: 'Sellers here without a circle, whichever row counts them. Not a term of the sum.',
  })
  withoutCircle!: number;
  @ApiProperty() postcodesWithSeller!: number;
  @ApiProperty({ description: 'Postcodes with a shape in this level.' }) postcodesInScope!: number;
  @ApiProperty({
    type: [SellerMapPostcodeRowBody],
    nullable: true,
    description:
      'Of an area every postcode with a seller; above it only those outside every service area. ' +
      'Null without `sellers.business-details.view`.',
  })
  postcodes!: SellerMapPostcodeRowBody[] | null;
  @ApiProperty({
    type: [String],
    nullable: true,
    description:
      'Every postcode with a shape of the service area, with or without a seller. Null above an area ' +
      'and without `sellers.business-details.view`.',
  })
  areaPostcodes!: string[] | null;
  @ApiProperty({
    type: SellerMapReasonsBody,
    nullable: true,
    description:
      'Why the `notSelling` of `total` are not selling, each seller once: no product, then paused, ' +
      'then recent, then no order. Null unless `selling` is `known`.',
  })
  whyNotSelling!: SellerMapReasonsBody | null;
}

export class SellerMapPlaceBody {
  @ApiProperty() code!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
}

export class SellerMapSellerBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: String, nullable: true }) storeName!: string | null;
  @ApiProperty({ enum: MAP_STATUSES }) status!: string;
  @ApiProperty({
    description: 'Waiting: since the submission. Else since the latest change of access.',
  })
  since!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) mainActivityId!: string | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Paid orders in the period.' })
  orders!: number | null;
  @ApiProperty({
    enum: NOT_SELLING_REASONS,
    nullable: true,
    description: 'Why a `not-selling` seller is not selling; null for others or when not known.',
  })
  reason!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'With `paused`: when the break ends.' })
  pausedUntil!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The zone of the store, for the date.',
  })
  pausedZone!: string | null;
}

export class SellerMapPostcodeBody {
  @ApiProperty() postcode!: string;
  @ApiProperty({ type: KpiPeriodBody }) period!: KpiPeriodBody;
  @ApiProperty({ description: 'False: a PO box, or no such postcode.' }) hasShape!: boolean;
  @ApiProperty(CENTRE) centre!: readonly [number, number] | null;
  @ApiProperty({ type: SellerMapPlaceBody, nullable: true }) region!: SellerMapPlaceBody | null;
  @ApiProperty({ type: SellerMapPlaceBody, nullable: true }) area!: SellerMapPlaceBody | null;
  @ApiProperty({ type: SellerMapPlaceBody, nullable: true }) council!: SellerMapPlaceBody | null;
  @ApiProperty(SELLING) selling!: string;
  @ApiProperty(MONEY_STATE) money!: SellerMapMoneyStateBody | null;
  @ApiProperty({ type: SellerMapFiguresBody }) total!: SellerMapFiguresBody;
  @ApiProperty({ type: [SellerMapSellerBody] }) sellers!: SellerMapSellerBody[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ description: 'False: the reasons of this page could not be read.' })
  reasonsRead!: boolean;
  @ApiProperty({ description: 'Of all pages.' }) sellerCount!: number;
}

function moneyBody(figure: MoneyFigure | null, currency: string | null): SellerMapMoneyBody | null {
  if (figure === null || currency === null) return null;
  return {
    status: figure.status,
    gmvWithTax: figure.status === 'shown' ? money(figure.amount, currency) : null,
  };
}

const countsBody = (counts: SellerCounts): SellerMapCountsBody => ({ ...counts });

const figuresBody = (figures: MapFigures, currency: string | null): SellerMapFiguresBody => ({
  counts: countsBody(figures.counts),
  money: moneyBody(figures.money, currency),
});

const currencyOf = (state: SellerMapTotals['money']): string | null =>
  state?.status === 'ok' ? state.currency : null;

const moneyStateBody = (state: SellerMapTotals['money']): SellerMapMoneyStateBody | null =>
  state === null ? null : { status: state.status, currency: currencyOf(state) };

const periodBody = ({ id, current, previous }: SellerMapTotals['period']): KpiPeriodBody => ({
  id,
  current: { from: current.from, to: current.to },
  previous: { from: previous.from, to: previous.to },
});

function reasonsBody(part: SellerMapTotals['whyNotSelling']): SellerMapReasonsBody | null {
  if (part === null) return null;
  if (part.status === 'ok') return { status: 'ok', ...part.value };
  return {
    status: 'error',
    noProduct: null,
    noOrder: null,
    paused: null,
    recent: null,
    unknown: null,
  };
}

export function sellerMapTotalsBody(totals: SellerMapTotals): SellerMapTotalsBody {
  const { settings, scope } = totals;
  const currency = currencyOf(totals.money);
  return {
    settings: {
      countryName: settings.countryName,
      regionLabel: settings.regionLabel,
      councilLabel: settings.councilLabel,
      postcodeLabel: settings.postcodeLabel,
      coverage: { ...settings.coverage },
      mapboxEnabled: settings.mapboxEnabled,
    },
    period: periodBody(totals.period),
    scope: { level: totals.level, ...scope, name: totals.scopeName, box: totals.box },
    selling: totals.selling,
    money: moneyStateBody(totals.money),
    total: figuresBody(totals.total, currency),
    rowKind: totals.rowKind,
    rows: totals.rows.map(({ kind, code, name, centre, ...figures }) => ({
      kind,
      code,
      name,
      centre,
      ...figuresBody(figures, currency),
    })),
    notOnMap: figuresBody(totals.notOnMap, currency),
    otherAreas:
      totals.otherAreas === null || currency === null ? null : money(totals.otherAreas, currency),
    withoutCircle: totals.withoutCircle,
    postcodesWithSeller: totals.postcodesWithSeller,
    postcodesInScope: totals.postcodesInScope,
    postcodes:
      totals.postcodes?.map(({ postcode, council, centre, ...figures }) => ({
        postcode,
        council,
        centre,
        ...figuresBody(figures, currency),
      })) ?? null,
    areaPostcodes: totals.areaPostcodes === null ? null : [...totals.areaPostcodes],
    whyNotSelling: reasonsBody(totals.whyNotSelling),
  };
}

export function sellerMapPostcodeBody(opened: OpenedMapPostcode): SellerMapPostcodeBody {
  return {
    postcode: opened.postcode,
    period: periodBody(opened.period),
    hasShape: opened.hasShape,
    centre: opened.centre,
    region: opened.region,
    area: opened.area,
    council: opened.council,
    selling: opened.selling,
    money: moneyStateBody(opened.money),
    total: figuresBody(opened.total, currencyOf(opened.money)),
    sellers: opened.sellers.map(({ why, since, ...seller }) => ({
      ...seller,
      since: since.toString(),
      reason: why?.reason ?? null,
      pausedUntil: why?.pausedUntil?.toString() ?? null,
      pausedZone: why?.pausedZone ?? null,
    })),
    reasonsRead: opened.reasonsRead,
    page: opened.page,
    pageSize: opened.pageSize,
    sellerCount: opened.sellerCount,
  };
}
