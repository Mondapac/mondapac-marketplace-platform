import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import type {
  ClubCondition,
  ClubConditions,
  ClubPlanView,
  ClubView,
  OwnClub,
} from '../application/use-cases/view-own-club.use-case';
import { SOURCE_KINDS } from '../domain/evaluation/decide-membership';
import { PLAN_TONES } from '../domain/version-content';

// The body of `GET memberships/me/club`. Amounts are minor-unit strings of `currency`.

const VERDICTS = ['met', 'not-met', 'unknown'];

class ClubPlanBody {
  @ApiProperty() key!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'By language code.',
  })
  names!: Record<string, string>;
  @ApiProperty({ enum: [...PLAN_TONES] }) tone!: string;
}

class ClubConditionBody {
  @ApiProperty({ enum: ['spend', 'orders', 'other'] }) kind!: string;
  @ApiProperty({ enum: VERDICTS }) verdict!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Minor units for spend, a count for orders; null when not known.',
  })
  have!: string | null;
  @ApiProperty({ type: String, nullable: true }) need!: string | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Counted over so many days.' })
  days!: number | null;
  @ApiProperty({ type: String, nullable: true, description: 'The smallest order that counts.' })
  minOrder!: string | null;
}

@ApiExtraModels(ClubConditionBody)
class ClubConditionsBody {
  @ApiProperty({ enum: ['all', 'any'] }) mode!: string;
  @ApiProperty({ enum: VERDICTS }) verdict!: string;
  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [
        { $ref: getSchemaPath(ClubConditionBody) },
        { $ref: '#/components/schemas/ClubConditionsBody' },
      ],
    },
    description: 'Conditions, or groups of them one level deep.',
  })
  items!: (ClubConditionBody | ClubConditionsBody)[];
}

class ClubNextBody {
  @ApiProperty({ type: ClubPlanBody }) plan!: ClubPlanBody;
  @ApiProperty({ type: ClubConditionsBody }) conditions!: ClubConditionsBody;
}

class ClubBenefitBody {
  @ApiProperty({ description: 'A piece of the plan library.' }) key!: string;
  @ApiProperty({ type: 'object', additionalProperties: true }) value!: Record<string, unknown>;
}

class ClubBody {
  @ApiProperty({ description: 'ISO 4217, the Market currency.' }) currency!: string;
  @ApiProperty({ type: ClubPlanBody }) plan!: ClubPlanBody;
  @ApiProperty({ enum: [...SOURCE_KINDS, 'default'] }) source!: string;
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description: "The last day of the plan, in the program's time zone; null for no end.",
  })
  lastDay!: string | null;
  @ApiProperty({ description: 'The first reminder of the plan is due.' }) endsSoon!: boolean;
  @ApiProperty({
    type: ClubPlanBody,
    nullable: true,
    description: 'The higher plan the buyer was on in the last 30 days.',
  })
  movedDownFrom!: ClubPlanBody | null;
  @ApiProperty({ type: ClubNextBody, nullable: true }) next!: ClubNextBody | null;
  @ApiProperty({
    type: ClubConditionsBody,
    nullable: true,
    description: 'What keeps the plan after lastDay.',
  })
  keep!: ClubConditionsBody | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The spend that reaches the plan the buyer is on.',
  })
  planSpend!: string | null;
  @ApiProperty({
    type: [ClubBenefitBody],
    nullable: true,
    description: 'What the buyer has now; null when it could not be read.',
  })
  benefits!: ClubBenefitBody[] | null;
}

export class OwnClubBody {
  @ApiProperty({ enum: ['known', 'unknown'], description: 'unknown is never a level.' })
  state!: string;
  @ApiProperty({ type: ClubBody, nullable: true, description: 'Null when unknown.' })
  club!: ClubBody | null;
}

const text = (value: bigint | number | null): string | null => value?.toString() ?? null;

const planBody = ({ key, names, tone }: ClubPlanView): ClubPlanBody => ({
  key,
  names: { ...names },
  tone,
});
const conditionBody = (item: ClubCondition): ClubConditionBody => ({
  kind: item.kind,
  verdict: item.verdict,
  have: text(item.have),
  need: text(item.need),
  days: item.days,
  minOrder: text(item.minOrderMinor),
});
const conditionsBody = ({ mode, verdict, items }: ClubConditions): ClubConditionsBody => ({
  mode,
  verdict,
  items: items.map((item) => ('items' in item ? conditionsBody(item) : conditionBody(item))),
});

const clubBody = (club: ClubView): ClubBody => ({
  currency: club.currency,
  plan: planBody(club.plan),
  source: club.source,
  lastDay: club.lastDay?.toString() ?? null,
  endsSoon: club.endsSoon,
  movedDownFrom: club.movedDownFrom === null ? null : planBody(club.movedDownFrom),
  next:
    club.next === null
      ? null
      : { plan: planBody(club.next.plan), conditions: conditionsBody(club.next.conditions) },
  keep: club.keep === null ? null : conditionsBody(club.keep),
  planSpend: text(club.planSpendMinor),
  benefits: club.benefits?.map(({ key, value }) => ({ key, value: { ...value } })) ?? null,
});

export const ownClubBody = (own: OwnClub): OwnClubBody =>
  own.state === 'known'
    ? { state: 'known', club: clubBody(own.club) }
    : { state: 'unknown', club: null };
