import { ApiProperty } from '@nestjs/swagger';
import type {
  RateVersionListView,
  RateVersionView,
} from '../application/use-cases/list-rate-versions.use-case';
import type { TriedAmount, TryAmountAnswer } from '../application/use-cases/try-amount.use-case';
import { MAX_NAME_LENGTH, MAX_REASON_LENGTH, MIN_REASON_LENGTH } from '../domain/rate-version';

// Bodies of the rate version routes. Rates are whole basis points (1000 = 10 %), amounts are digit
// strings in minor units, instants are UTC.

const CATEGORY_RATES = {
  type: Object,
  additionalProperties: { type: 'number' },
  example: { taxable: 1000, gst_free: 0 },
  description: 'The rate of every tax category of the Market, in basis points.',
} as const;

export class RateTableBody {
  @ApiProperty(CATEGORY_RATES) categoryRatesBps!: Record<string, number>;
  @ApiProperty({ description: 'A delivery Mondapac books.' }) deliveryRateBps!: number;
  @ApiProperty({
    description: "Mondapac's commission. Kept with the version; no invoice uses it yet.",
  })
  commissionRateBps!: number;
  @ApiProperty({ description: 'A line in no tax category.' }) defaultRateBps!: number;
}

export class RateVersionDecisionBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The name of the admin.' })
  by!: string | null;
  @ApiProperty() reason!: string;
}

export class RateVersionFollowsBody {
  @ApiProperty({ format: 'uuid', type: String, nullable: true, description: 'Null: built-in.' })
  versionId!: string | null;
}

export class RateVersionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'The version of the row; send it back with every change.' })
  version!: number;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['draft', 'scheduled', 'in-force', 'ended', 'cancelled', 'retired'] })
  state!: string;
  @ApiProperty({ format: 'date-time', type: String, nullable: true })
  startsAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2027-07-01',
    description: "The day of the start in the Market's time zone.",
  })
  startsOn!: string | null;
  @ApiProperty({ description: 'It starts, or started, when it was scheduled.' })
  startsNow!: boolean;
  @ApiProperty({ description: 'Made before versions had a start.' }) takenOver!: boolean;
  @ApiProperty({ type: RateTableBody, nullable: true }) rates!: RateTableBody | null;
  @ApiProperty({
    type: RateVersionFollowsBody,
    nullable: true,
    description: 'The version in force up to its start; null for one that never starts.',
  })
  follows!: RateVersionFollowsBody | null;
  @ApiProperty({ description: 'What the two-step code of a change to this version is for.' })
  subject!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ type: String, nullable: true }) updatedBy!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Of a draft: what stops this admin from scheduling it (tax.second-admin-required, ' +
      'tax.second-admin-waiting), or null.',
  })
  blockedBy!: string | null;
  @ApiProperty({ type: RateVersionDecisionBody, nullable: true })
  scheduled!: RateVersionDecisionBody | null;
  @ApiProperty({ type: RateVersionDecisionBody, nullable: true })
  cancelled!: RateVersionDecisionBody | null;
}

export class RateCategoryBody {
  @ApiProperty({ example: 'gst_free' }) code!: string;
  @ApiProperty({ example: 'catalog.tax.gst-free' }) labelKey!: string;
}

export class RateVersionListBody {
  @ApiProperty({ format: 'date-time' }) now!: string;
  @ApiProperty({ example: 'Australia/Brisbane' }) timeZone!: string;
  @ApiProperty({ description: 'ISO 4217 code of the Market.' }) currency!: string;
  @ApiProperty() pricesIncludeTax!: boolean;
  @ApiProperty({ type: Number, nullable: true, description: "The Market's usual commission." })
  usualCommissionBps!: number | null;
  @ApiProperty({ type: [RateCategoryBody] }) categories!: RateCategoryBody[];
  @ApiProperty({ type: RateTableBody, description: 'In force until the first version starts.' })
  builtIn!: RateTableBody;
  @ApiProperty({ format: 'uuid', type: String, nullable: true, description: 'Null: built-in.' })
  inForceId!: string | null;
  @ApiProperty({ type: [RateVersionBody], description: 'Newest first, at most 200.' })
  versions!: RateVersionBody[];
}

export class RateVersionChangedBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() version!: number;
}

export class RateVersionDraftRequest {
  @ApiProperty({ maxLength: MAX_NAME_LENGTH }) name!: string;
  @ApiProperty(CATEGORY_RATES) categoryRatesBps!: Record<string, number>;
  @ApiProperty({ minimum: 0, maximum: 5000 }) deliveryRateBps!: number;
  @ApiProperty({ minimum: 0, maximum: 5000 }) commissionRateBps!: number;
  @ApiProperty({ minimum: 0, maximum: 5000 }) defaultRateBps!: number;
  @ApiProperty({
    required: false,
    example: '2027-07-01',
    description: "Starts at midnight of this day in the Market's time zone. Not with startsNow.",
  })
  startsOn?: string;
  @ApiProperty({ required: false, description: 'True: starts as soon as it is scheduled.' })
  startsNow?: boolean;
}

export class RateVersionUpdateRequest extends RateVersionDraftRequest {
  @ApiProperty({ minimum: 1 }) version!: number;
}

export class RateVersionDiscardRequest {
  @ApiProperty({ minimum: 1 }) version!: number;
}

export class RateVersionCancelRequest extends RateVersionDiscardRequest {
  @ApiProperty({ minLength: MIN_REASON_LENGTH, maxLength: MAX_REASON_LENGTH }) reason!: string;
}

export class RateVersionScheduleRequest extends RateVersionCancelRequest {
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'The version it was compared with (`follows.versionId`); null: built-in.',
  })
  followsId!: string | null;
}

export class TryAmountRequest {
  @ApiProperty({ example: '1100' }) amountMinor!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: in no tax category.' })
  categoryCode!: string | null;
  @ApiProperty({ type: Boolean, nullable: true, description: 'Null: not known, taxed as if so.' })
  sellerRegistered!: boolean | null;
  @ApiProperty({ minimum: 0, maximum: 5000 }) commissionRateBps!: number;
  @ApiProperty({ format: 'uuid', type: String, nullable: true }) versionId!: string | null;
}

export class TriedAmountBody {
  @ApiProperty({ format: 'uuid', type: String, nullable: true, description: 'Null: built-in.' })
  versionId!: string | null;
  @ApiProperty() rateBps!: number;
  @ApiProperty({ example: '100' }) taxMinor!: string;
  @ApiProperty({ example: '1000' }) netMinor!: string;
  @ApiProperty({ example: '1100' }) grossMinor!: string;
  @ApiProperty({ example: '150' }) commissionMinor!: string;
}

export class TryAmountBody {
  @ApiProperty({ type: TriedAmountBody }) current!: TriedAmountBody;
  @ApiProperty({ type: TriedAmountBody, nullable: true }) chosen!: TriedAmountBody | null;
}

const decisionBody = (decision: RateVersionView['scheduled']): RateVersionDecisionBody | null =>
  decision === null ? null : { ...decision, at: decision.at.toString() };

const versionBody = (view: RateVersionView, timeZone: string): RateVersionBody => ({
  ...view,
  startsAt: view.startsAt?.toString() ?? null,
  startsOn: view.startsAt?.toZonedDateTimeISO(timeZone).toPlainDate().toString() ?? null,
  createdAt: view.createdAt.toString(),
  updatedAt: view.updatedAt.toString(),
  scheduled: decisionBody(view.scheduled),
  cancelled: decisionBody(view.cancelled),
});

export const rateVersionListBody = (view: RateVersionListView): RateVersionListBody => ({
  ...view,
  now: view.now.toString(),
  categories: view.categories.map((category) => ({ ...category })),
  versions: view.versions.map((version) => versionBody(version, view.timeZone)),
});

const triedBody = (tried: TriedAmount): TriedAmountBody => ({
  versionId: tried.versionId,
  rateBps: tried.rateBps,
  taxMinor: tried.tax.toString(),
  netMinor: tried.net.toString(),
  grossMinor: tried.gross.toString(),
  commissionMinor: tried.commission.toString(),
});

export const tryAmountBody = ({ current, chosen }: TryAmountAnswer): TryAmountBody => ({
  current: triedBody(current),
  chosen: chosen === null ? null : triedBody(chosen),
});
