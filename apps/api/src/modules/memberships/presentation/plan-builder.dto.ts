import { pickText } from '@mondapac/shared-kernel';
import { ApiProperty } from '@nestjs/swagger';
import type { PlanLibraryView } from '../application/use-cases/view-plan-library.use-case';
import type { PlanDetail, ProgramView } from '../application/use-cases/view-program.use-case';
import { PROGRAM_AUDIENCES, PROGRAM_STATUSES } from '../domain/programs';
import {
  MAX_BENEFITS,
  MAX_CONDITIONS,
  MAX_LANGUAGES,
  MAX_OFFERS,
  DESCRIPTION_MAX,
  NAME_MAX,
} from '../domain/draft-content';
import {
  OFFER_KINDS,
  PLAN_TONES,
  PLAN_VISIBILITIES,
  type DraftContent,
  type PlanOffer,
  type VersionContent,
} from '../domain/version-content';

// The HTTP shapes of the plan builder (ADR-0063). The content of a version is one object, sent and
// answered whole; its parts are described here and checked in domain/draft-content.ts.

const CONTENT = {
  type: 'object',
  additionalProperties: true,
  description:
    'presentation {names, descriptions, tone, visibility}; audience, entryConditions and ' +
    'stayConditions {mode: all or any, items: conditions {key, value} or one level of groups}; ' +
    'benefits [{key, value}]; lifeCycle {lengthDays, graceDays, reminderDays}; offers [{kind, ' +
    'price {amountMinor, currency} or null, months, trialDays, capacity}]. Keys and the shape of ' +
    'each value: GET memberships/admin/library.',
} as const;

export class PlanVersionBody {
  @ApiProperty() number!: number;
  @ApiProperty({ format: 'date-time' }) publishedAt!: string;
  @ApiProperty(CONTENT) content!: DraftContent;
}

export class PlanDraftBody {
  @ApiProperty({ description: 'Sent back as `version` with the next save' }) version!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The live number when the draft was made; lower than live.number: the draft is old',
  })
  basedOnNumber!: number | null;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ type: String, nullable: true }) updatedByAccountId!: string | null;
  @ApiProperty(CONTENT) content!: DraftContent;
}

export class BuilderPlanBody {
  @ApiProperty() id!: string;
  @ApiProperty() programId!: string;
  @ApiProperty() key!: string;
  @ApiProperty({ description: 'The name in the live version, else in the draft, else the key' })
  name!: string;
  @ApiProperty({ description: 'Higher wins when a member has several ways in' }) rank!: number;
  @ApiProperty() isDefault!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) retiredAt!: string | null;
  @ApiProperty({ type: PlanVersionBody, nullable: true }) live!: PlanVersionBody | null;
  @ApiProperty({ type: PlanDraftBody, nullable: true }) draft!: PlanDraftBody | null;
}

class ProgramFields {
  @ApiProperty() id!: string;
  @ApiProperty() key!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: PROGRAM_AUDIENCES }) audience!: string;
  @ApiProperty({ example: 'Australia/Brisbane' }) timeZone!: string;
  @ApiProperty({ enum: PROGRAM_STATUSES }) status!: string;
  @ApiProperty({ description: 'Sent back when the program is turned on or off' }) version!: number;
}

export class ProgramBody extends ProgramFields {
  @ApiProperty({ type: [BuilderPlanBody] }) plans!: BuilderPlanBody[];
}

/** A plan in the list of programs: no content. */
export class ProgramPlanSummaryBody {
  @ApiProperty() id!: string;
  @ApiProperty() key!: string;
  @ApiProperty() name!: string;
  @ApiProperty() rank!: number;
  @ApiProperty() isDefault!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) retiredAt!: string | null;
  @ApiProperty({ type: Number, nullable: true }) liveNumber!: number | null;
  @ApiProperty() hasDraft!: boolean;
}

export class ProgramSummaryBody extends ProgramFields {
  @ApiProperty({ type: [ProgramPlanSummaryBody] }) plans!: ProgramPlanSummaryBody[];
}

export class ProgramsBody {
  @ApiProperty({ type: [ProgramSummaryBody] }) programs!: ProgramSummaryBody[];
}

export class CreateProgramRequest {
  @ApiProperty({ example: 'buyer-club', description: 'Lower case, digits and hyphens; 2 to 32' })
  key!: string;
  @ApiProperty({ example: 'Buyer club', maxLength: 80 }) name!: string;
  @ApiProperty({ enum: PROGRAM_AUDIENCES }) audience!: string;
}

export class CreatePlanRequest {
  @ApiProperty({ example: 'silver', description: 'Lower case, digits and hyphens; 2 to 32' })
  key!: string;
  @ApiProperty({ example: 'Silver', maxLength: NAME_MAX }) name!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'A plan of the same program to copy: its live version, else its draft',
  })
  copyOf?: string | null;
}

export class SavePlanDraftRequest {
  @ApiProperty({ description: 'draft.version the admin saw; 0 when the plan has no draft' })
  version!: number;
  @ApiProperty(CONTENT) content!: DraftContent;
}

const PIECES = { type: 'array', items: { type: 'object', additionalProperties: true } } as const;

export class PlanLibraryLimitsBody {
  @ApiProperty() conditions!: number;
  @ApiProperty() benefits!: number;
  @ApiProperty() offers!: number;
  @ApiProperty() languages!: number;
  @ApiProperty() nameLength!: number;
  @ApiProperty() descriptionLength!: number;
}

export class PlanLibraryBody {
  @ApiProperty({
    ...PIECES,
    description:
      'Each: key, label, audiences, ownerModule, state (available or planned) and fields (name, ' +
      'label, type, bounds, options, optional), from which the form is drawn',
  })
  conditions!: PlanLibraryView['conditions'];
  @ApiProperty({
    ...PIECES,
    description: 'As the conditions, with payer (platform, seller or none)',
  })
  benefits!: PlanLibraryView['benefits'];
  @ApiProperty({ enum: PLAN_TONES, isArray: true }) tones!: readonly string[];
  @ApiProperty({ enum: PLAN_VISIBILITIES, isArray: true }) visibilities!: readonly string[];
  @ApiProperty({ enum: OFFER_KINDS, isArray: true }) offerKinds!: readonly string[];
  @ApiProperty({ type: PlanLibraryLimitsBody }) limits!: PlanLibraryLimitsBody;
  @ApiProperty({ description: 'ISO 4217, of the Market' }) currency!: string;
  @ApiProperty({ example: 'en' }) defaultLocale!: string;
}

const contentBody = (content: VersionContent, offers: readonly PlanOffer[]): DraftContent => ({
  ...content,
  offers,
});

function planName(plan: PlanDetail): string {
  const names = (plan.live ?? plan.draft)?.content.presentation?.names;
  return pickText(names, 'en', 'en') ?? Object.values(names ?? {})[0] ?? plan.key;
}

export function builderPlanBody(plan: PlanDetail): BuilderPlanBody {
  return {
    id: plan.id,
    programId: plan.programId,
    key: plan.key,
    name: planName(plan),
    rank: plan.rank,
    isDefault: plan.isDefault,
    retiredAt: plan.retiredAt?.toString() ?? null,
    live:
      plan.live === null
        ? null
        : {
            number: plan.live.number,
            publishedAt: plan.live.publishedAt.toString(),
            content: contentBody(plan.live.content, plan.live.offers),
          },
    draft:
      plan.draft === null
        ? null
        : {
            version: plan.draft.revision,
            basedOnNumber: plan.draft.basedOnNumber,
            updatedAt: plan.draft.updatedAt.toString(),
            updatedByAccountId: plan.draft.updatedBy,
            content: contentBody(plan.draft.content, plan.draft.offers),
          },
  };
}

const programFields = ({ program }: ProgramView): ProgramFields => ({
  id: program.id,
  key: program.key,
  name: program.name,
  audience: program.audience,
  timeZone: program.timeZone,
  status: program.status,
  version: program.version,
});

export const programBody = (view: ProgramView): ProgramBody => ({
  ...programFields(view),
  plans: view.plans.map(builderPlanBody),
});

export const programSummaryBody = (view: ProgramView): ProgramSummaryBody => ({
  ...programFields(view),
  plans: view.plans.map((plan) => ({
    id: plan.id,
    key: plan.key,
    name: planName(plan),
    rank: plan.rank,
    isDefault: plan.isDefault,
    retiredAt: plan.retiredAt?.toString() ?? null,
    liveNumber: plan.live?.number ?? null,
    hasDraft: plan.draft !== null,
  })),
});

export const planLibraryBody = (view: PlanLibraryView): PlanLibraryBody => ({
  ...view,
  tones: PLAN_TONES,
  visibilities: PLAN_VISIBILITIES,
  offerKinds: OFFER_KINDS,
  limits: {
    conditions: MAX_CONDITIONS,
    benefits: MAX_BENEFITS,
    offers: MAX_OFFERS,
    languages: MAX_LANGUAGES,
    nameLength: NAME_MAX,
    descriptionLength: DESCRIPTION_MAX,
  },
});
