import { OBSERVED_REGISTER_OUTCOMES } from '../domain/review-check';
import { ApiProperty } from '@nestjs/swagger';
import { REVISION_STATUSES, type RevisionStatus } from '../domain/business-file-revision';
import { REGISTER_MISMATCHES } from '../domain/register-check';
import { ChangesRequestedBody } from './changes-requested.dto';
import { REVISION_KINDS } from '../domain/revision-kinds';

const REGISTER_STATES = ['not-performed', 'active', 'negative', 'unavailable', 'stale'] as const;
const SNAPSHOT_OUTCOMES = [
  'not-performed',
  'active',
  'not-found',
  'cancelled',
  'unavailable',
] as const;

/** What a submission recorded of the register (never a register value). */
export class ReviewRegisterAtSubmissionBody {
  @ApiProperty({ enum: SNAPSHOT_OUTCOMES })
  outcome!: (typeof SNAPSHOT_OUTCOMES)[number];

  @ApiProperty({ type: [String], enum: REGISTER_MISMATCHES })
  mismatches!: readonly string[];

  @ApiProperty({ type: String, nullable: true })
  checkedAt!: string | null;
}

export class ReviewIdentifierBody {
  @ApiProperty({ description: "The scheme code of the Market's business number." })
  scheme!: string;

  @ApiProperty({ description: 'The normalised number.' })
  value!: string;

  @ApiProperty({ description: 'The number formatted for display.' })
  display!: string;
}

/** The business details of one revision, in clear. Personal data: the answer is no-store. */
export class ReviewContentBody {
  @ApiProperty() storeName!: string;
  @ApiProperty({
    description: 'Empty when the register withdrew the name and an admin deleted it.',
  })
  businessName!: string;
  @ApiProperty() phone!: string;
  @ApiProperty({ type: String, nullable: true }) contactEmail!: string | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: "The operating address, with the fields of the Market's address format.",
  })
  address!: Readonly<Record<string, string>>;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
    description: 'The registered address when it differs from the operating address.',
  })
  registeredAddress!: Readonly<Record<string, string>> | null;

  @ApiProperty({ type: ReviewIdentifierBody, nullable: true })
  identifier!: ReviewIdentifierBody | null;

  @ApiProperty({ type: Boolean, nullable: true })
  registeredForIndirectTax!: boolean | null;
}

/** The seller's answer to the indirect-tax question at submission. */
export class ReviewTaxRegistrationBody {
  @ApiProperty() registered!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'YYYY-MM-DD, the local date the registration started; null for a no.',
  })
  effectiveFrom!: string | null;
  @ApiProperty({ description: 'IANA zone the date is read in.' }) zone!: string;
}

export class ReviewRevisionBody {
  @ApiProperty({ description: 'The revision id (UUID).' }) id!: string;
  @ApiProperty({ enum: REVISION_KINDS }) kind!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ enum: REVISION_STATUSES }) status!: RevisionStatus;
  @ApiProperty({ description: 'ISO instant of the submission.' }) createdAt!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'ISO instant by which the seller was promised an answer; null when none was promised, or the ' +
      'revision is not pending. The seller was told the day in operatingTimezone.',
  })
  reviewDueAt!: string | null;
  @ApiProperty({
    description: 'Whether the promised day is over in operatingTimezone, on the server clock.',
  })
  answerLate!: boolean;
  @ApiProperty() serviceAreaCode!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'English display name of the area; null when the code names no area.',
  })
  serviceAreaName!: string | null;
  @ApiProperty({
    description:
      'True when the postcode now falls in no area (ADR-0060 decision 7): approve answers ' +
      'address.outside-service-area. serviceAreaCode is the area the postcode falls in now.',
  })
  serviceAreaOutside!: boolean;
  @ApiProperty({
    description:
      'True when the area takes no new sellers now. A warning only: approve does not refuse it. ' +
      'False when the areas cannot be read.',
  })
  serviceAreaClosed!: boolean;
  @ApiProperty({ description: 'IANA zone the seller chose.' }) operatingTimezone!: string;
  @ApiProperty({
    type: ReviewTaxRegistrationBody,
    nullable: true,
    description: 'Null for a submission older than the question.',
  })
  taxRegistration!: ReviewTaxRegistrationBody | null;
  @ApiProperty({ type: ReviewRegisterAtSubmissionBody })
  registerAtSubmission!: ReviewRegisterAtSubmissionBody;
  @ApiProperty({
    type: [String],
    description:
      "The Market's claim words found in the store name (a reviewer hint, never a refusal).",
  })
  storeNameClaimWords!: readonly string[];
  @ApiProperty({
    description:
      'The business name was filled in from the register and confirmed by the Seller Owner. No proof ' +
      'that they control the business.',
  })
  businessNameFromRegister!: boolean;
  @ApiProperty({ type: ReviewContentBody }) content!: ReviewContentBody;
}

export class ReviewManualCheckBody {
  @ApiProperty({ enum: OBSERVED_REGISTER_OUTCOMES }) observedOutcome!: string;
  @ApiProperty({ description: 'ISO instant.' }) recordedAt!: string;
}

export class ReviewRegisterBody {
  @ApiProperty({ enum: ['configured', 'none'] }) lookup!: 'configured' | 'none';
  @ApiProperty({ enum: REGISTER_STATES }) state!: (typeof REGISTER_STATES)[number];
  @ApiProperty({ type: [String], enum: REGISTER_MISMATCHES }) mismatches!: readonly string[];
  @ApiProperty({ type: String, enum: ['aged', 'draft-changed'], nullable: true })
  staleReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) checkedAt!: string | null;
  @ApiProperty({
    description:
      'Whether approve would be refused by the register now: a definite negative, or no current ' +
      'active result and no manual check recorded (then record one).',
  })
  blocksApproval!: boolean;

  @ApiProperty({
    description:
      'Whether approve would be refused because the register gives another answer about the tax ' +
      'registration (review.tax-registration-differs): confirm the answer with evidence, or ask ' +
      'the seller for changes.',
  })
  taxHold!: boolean;

  @ApiProperty({
    type: ReviewManualCheckBody,
    nullable: true,
    description: 'The manual register check recorded on the pending revision, or null.',
  })
  manualCheck!: ReviewManualCheckBody | null;
}

export class ReviewAcceptanceBody {
  @ApiProperty({ description: 'The version the seller accepted.' }) versionNo!: number;
  @ApiProperty({ format: 'date-time' }) acceptedAt!: string;
}

/** What the seller agreed to with the submission (VER-11). */
export class ReviewAgreementBody {
  @ApiProperty({
    enum: ['none', 'hidden', 'unavailable', 'missing', 'recorded'],
    description:
      'none: the submission is older than the question. hidden: the caller lacks ' +
      'legal.seller-acceptance.view. unavailable: the record cannot be read now. missing: the ' +
      'submission names a record that does not exist (a fault). The other fields are null unless ' +
      'recorded.',
  })
  state!: 'none' | 'hidden' | 'unavailable' | 'missing' | 'recorded';
  @ApiProperty({ type: ReviewAcceptanceBody, nullable: true })
  sellerTerms!: ReviewAcceptanceBody | null;
  @ApiProperty({ type: ReviewAcceptanceBody, nullable: true })
  licenceStatement!: ReviewAcceptanceBody | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The version of the details statement.',
  })
  detailsStatementVersionNo!: number | null;
}

/** The review page of one seller (sellers design 6.2 `review.read`). */
export class ReviewReadBody {
  @ApiProperty({ description: 'The seller id (UUID).' }) sellerId!: string;

  @ApiProperty({
    enum: ['pending', 'approved', 'rejected', 'suspended'],
    description: 'The access state `identity` holds, read live.',
  })
  access!: string;

  @ApiProperty({
    description:
      'The business details are masked (a few characters of each personal value) because the ' +
      'seller is not pending and no reveal was asked for; no audit row was written. Ask again ' +
      'with reveal=true to read them in clear (audited).',
  })
  masked!: boolean;

  @ApiProperty({
    type: ReviewRevisionBody,
    description: 'The revision under review: the pending one, else the latest.',
  })
  current!: ReviewRevisionBody;

  @ApiProperty({
    type: ReviewRevisionBody,
    nullable: true,
    description: 'The approved revision shown beside a pending identity change; else null.',
  })
  previous!: ReviewRevisionBody | null;

  @ApiProperty({ type: ReviewRegisterBody }) register!: ReviewRegisterBody;

  @ApiProperty({
    type: ReviewAgreementBody,
    description: 'What the seller agreed to with `current`.',
  })
  agreement!: ReviewAgreementBody;

  @ApiProperty({
    description:
      'A decision on the pending revision is in flight: approve, reject and the manual check ' +
      'answer file.decision-in-progress until it settles. Read again shortly.',
  })
  decisionInProgress!: boolean;

  @ApiProperty({
    type: ChangesRequestedBody,
    nullable: true,
    description:
      'What a reviewer asked to change on an earlier submission (or on `current`, until the ' +
      'seller submits again); every note is null in a masked answer. Null when nothing is asked.',
  })
  changesRequested!: ChangesRequestedBody | null;
}

export class ReviewChecklistTickBody {
  @ApiProperty({ format: 'uuid' }) byAccountId!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class ReviewChecklistItemBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() text!: string;
  @ApiProperty({ type: ReviewChecklistTickBody, nullable: true })
  ticked!: ReviewChecklistTickBody | null;
}

export class ReviewChecklistActivityBody {
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty({ type: String, nullable: true }) code!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Null when catalog no longer has it.' })
  name!: string | null;
  @ApiProperty() active!: boolean;
  @ApiProperty({ description: "The seller's main activity." }) main!: boolean;
  @ApiProperty({ type: [ReviewChecklistItemBody] }) items!: ReviewChecklistItemBody[];
}

export class ReviewChecklistBody {
  @ApiProperty({
    enum: ['assigned', 'requested', 'none'],
    description:
      'assigned: the activities the seller carries. requested: it carries none, these are the ones ' +
      'it asked for; name them in requestedActivities to assign them with the approval. none: set ' +
      'the activities before approving.',
  })
  source!: 'assigned' | 'requested' | 'none';
  @ApiProperty({
    description:
      'True when source is assigned and the seller asked for another set: an approval keeps the ' +
      'assigned one.',
  })
  requestDiffers!: boolean;
  @ApiProperty({ type: [ReviewChecklistActivityBody], description: 'Main activity first.' })
  activities!: ReviewChecklistActivityBody[];
  @ApiProperty({ description: 'How many items an approval must name.' }) required!: number;
}
