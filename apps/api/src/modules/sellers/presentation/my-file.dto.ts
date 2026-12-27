import { REGISTER_NAME_RESULTS } from '../application/use-cases/my-file-confirm-register-name.use-case';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { REVISION_AUTHOR_KINDS, WITHDRAW_CAUSES } from '../domain/revision-kinds';
import { DRAFT_PARTS } from '../domain/seller-file';
import { OwnChangesRequestedBody } from './changes-requested.dto';
import { SELLER_STATUSES } from '../domain/seller-status';

// The OpenAPI shapes of the seller's draft routes (sellers design 6.2). Requests never carry a
// seller id, a Market, a state or an admin setting (AC 16): the seller is the session's, the
// Market is the request's. Bodies are closed: an unknown field is `validation.failed`.

export class SaveGeneralRequest {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 512,
    description:
      'The store name (the domain bound is 100 characters). Absent, null or blank: not entered.',
  })
  storeName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 512,
    description: 'The legal or business name (personal data).',
  })
  businessName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 512,
    description: 'The phone number. A first save without one is refused (phone.required).',
  })
  phone?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 512,
    description: 'An optional contact email, distinct from the sign-in email.',
  })
  contactEmail?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description:
      'The version of the file the page shows; another one answers conflict.stale. Absent: not ' +
      'checked (older pages and scripts).',
  })
  expectedVersion?: number;
}

export class SaveAddressRequest {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string', maxLength: 256 },
    description:
      "The operating address: the fields of the Market's address format (see form descriptors), " +
      'each a string. At most 20 fields.',
  })
  address!: Record<string, string>;

  @ApiPropertyOptional({
    type: 'object',
    nullable: true,
    additionalProperties: { type: 'string', maxLength: 256 },
    description: 'The registered address, only when it differs from the operating address.',
  })
  registeredAddress?: Record<string, string> | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 64,
    description:
      "The seller's choice of IANA zone, from the region's list (timezone.not-selectable otherwise).",
  })
  timezone?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 64,
    description:
      "The browser's own IANA zone: an untrusted hint, applied only where no one set a zone.",
  })
  browserTimezone?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description:
      'The version of the file the page shows; another one answers conflict.stale. Absent: not ' +
      'checked (older pages and scripts).',
  })
  expectedVersion?: number;
}

export class CheckSlugRequest {
  @ApiProperty({
    maxLength: 100,
    description: 'The shop slug to check. Sent in the body, never in a URL.',
  })
  slug!: string;
}

export class SaveSlugRequest {
  @ApiProperty({
    maxLength: 100,
    description: 'The shop slug to save in the draft. Sent in the body, never in a URL.',
  })
  slug!: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description:
      'The version of the file the page shows; another one answers conflict.stale. Absent: not ' +
      'checked (older pages and scripts).',
  })
  expectedVersion?: number;
}

export class SaveIdentifierRequest {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 128,
    description:
      "The business number in the Market's scheme, as typed (spaces and hyphens allowed). Absent, " +
      'null or blank clears the saved one. Sent in the body, never in a URL (personal data).',
  })
  identifier?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description:
      'The version of the file the page shows; another one answers conflict.stale. Absent: not ' +
      'checked (older pages and scripts).',
  })
  expectedVersion?: number;
}

export class SaveTaxRegistrationRequest {
  @ApiProperty({ description: "Whether the business is registered for the Market's indirect tax." })
  registered!: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'YYYY-MM-DD, the day the registration started: required for a yes and not in the future; ' +
      'null or absent for a no.',
  })
  effectiveFrom?: string | null;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'The version of the file the page shows; another one answers conflict.stale.',
  })
  expectedVersion!: number;
}

export class CheckIdentifierRequest {
  @ApiProperty({
    maxLength: 128,
    description: 'The business number to check. Sent in the body, never in a URL.',
  })
  identifier!: string;
}

export class IdentifierCheckBody {
  @ApiProperty({ description: "How people write the number in the Market's scheme." })
  display!: string;
}

export class DraftSavedBody {
  @ApiProperty({ description: "The file's version after the save." })
  version!: number;

  @ApiProperty()
  draftComplete!: boolean;

  @ApiProperty({
    type: [String],
    enum: DRAFT_PARTS,
    description: 'The mandatory parts still missing, in the order of the form.',
  })
  missing!: readonly string[];

  @ApiProperty({
    description:
      'True when this save withdrew the pending submission (an edit of a submitted file does): ' +
      'the seller must submit again.',
  })
  submissionWithdrawn!: boolean;
}

/** What the register said, as the seller may see it (brief s5): never a register value. */
const REGISTER_RESULTS = ['matched', 'not-matched', 'could-not-be-checked'] as const;

/** What the Seller Owner sees of the register: personal data, never cached. */
export class RegisterNameBody {
  @ApiProperty({ description: 'The registered name.' })
  name!: string;

  @ApiProperty({
    type: String,
    enum: ['individual', 'organisation'],
    nullable: true,
    description: 'A person who trades as themselves, or anything else; null when it did not say.',
  })
  entityKind!: 'individual' | 'organisation' | null;
}

/** The answer of `PUT my-file/identifier`: a draft save and the register result of the number. */
export class IdentifierSavedBody extends DraftSavedBody {
  @ApiProperty({
    type: String,
    enum: REGISTER_RESULTS,
    nullable: true,
    description:
      'What the official register said about the saved number: matched, not-matched (one ' +
      'message for not found and cancelled) or could-not-be-checked (a reviewer will check). ' +
      'Null when the Market has no register lookup, the number was cleared or no current result ' +
      'exists. Never "verified".',
  })
  registerResult!: (typeof REGISTER_RESULTS)[number] | null;

  @ApiProperty({
    type: RegisterNameBody,
    nullable: true,
    description:
      'The registered business of the number, for the question "Is this your business?". Only in a ' +
      'Market that shows it, when this save asked the register and the number is active. Not stored ' +
      'until it is confirmed.',
  })
  registerName!: RegisterNameBody | null;
}

/** The body of `POST my-file/register-name/confirm`. It never holds a name. */
export class ConfirmRegisterNameRequest {
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'The version of the file the page shows; another one answers conflict.stale.',
  })
  expectedVersion!: number;
}

/** The answer of `POST my-file/register-name/confirm`: the draft and what came of it. */
export class RegisterNameConfirmedBody extends DraftSavedBody {
  @ApiProperty({
    enum: REGISTER_NAME_RESULTS,
    description:
      'confirmed (the name of the register was written), shown (it is not the name that was shown: ' +
      'ask again with registerName), no-name, not-matched or could-not-be-checked (the seller types ' +
      'the name).',
  })
  result!: (typeof REGISTER_NAME_RESULTS)[number];

  @ApiProperty({ type: RegisterNameBody, nullable: true })
  registerName!: RegisterNameBody | null;
}

class ServiceAreaBody {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  sellerOnboardingEnabled!: boolean;
}

class ZoneStateBody {
  @ApiProperty({ description: 'IANA id.' })
  operatingTimezone!: string;

  @ApiProperty()
  timezoneSource!: string;

  @ApiProperty({ description: "The zone the address's region defaults to." })
  addressTimezone!: string;
}

export class AddressSavedBody extends DraftSavedBody {
  @ApiProperty({ type: ServiceAreaBody, nullable: true })
  serviceArea!: ServiceAreaBody | null;

  @ApiProperty({
    description: 'True unless the area takes new sellers; the address is kept (AC 6).',
  })
  outsideServiceArea!: boolean;

  @ApiProperty({ type: ZoneStateBody, nullable: true })
  timezone!: ZoneStateBody | null;

  @ApiProperty({
    type: [String],
    description: 'The zones the seller may choose from, the default first.',
  })
  zoneOptions!: readonly string[];
}

class IdentifierView {
  @ApiProperty({ description: 'The normalised value.' })
  value!: string;

  @ApiProperty({ description: 'How people write it in the scheme.' })
  display!: string;
}

class GeneralView {
  @ApiProperty({ type: String, nullable: true })
  storeName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  businessName!: string | null;

  @ApiProperty({
    description:
      'The business name was filled in from the official register after the Owner confirmed it. False ' +
      'again once the name or the number is changed.',
  })
  businessNameFromRegister!: boolean;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  contactEmail!: string | null;
}

class TaxRegistrationView {
  @ApiProperty()
  registered!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD; null for a no.' })
  effectiveFrom!: string | null;
}

export class OnboardingStepBody {
  @ApiProperty({ enum: ['sellers'] })
  owningModule!: string;

  @ApiProperty({ description: 'Translation key, e.g. sellers.steps.business.' })
  titleKey!: string;

  @ApiProperty({ enum: ['done', 'to-do', 'waiting', 'needs-attention'] })
  state!: string;

  @ApiProperty({ type: Number, nullable: true })
  fieldsLeft!: number | null;
}

class SubmissionBody {
  @ApiProperty()
  revisionNo!: number;

  @ApiProperty({ description: 'ISO 8601 instant (UTC).' })
  submittedAt!: string;
}

class WaitingSubmissionBody extends SubmissionBody {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'ISO 8601 instant (UTC) by which the application is answered: the end of the last business ' +
      'day, set at submission. Null when no time was promised.',
  })
  reviewDueAt!: string | null;

  @ApiProperty({ description: 'That time has passed and the application still waits.' })
  reviewLate!: boolean;
}

class WithdrawalBody {
  @ApiProperty({ enum: WITHDRAW_CAUSES })
  cause!: string;

  @ApiProperty({ enum: REVISION_AUTHOR_KINDS })
  byKind!: string;

  @ApiProperty({ description: 'ISO 8601 instant (UTC).' })
  at!: string;
}

export class SubmittedBody extends SubmissionBody {
  @ApiProperty({ description: "The file's version after the submission." })
  version!: number;

  @ApiProperty({ description: 'The file had an earlier revision: another try, not a first one.' })
  resubmission!: boolean;
}

export class SubmitRequest {
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'The version of the Seller terms the seller was shown and ticked.',
  })
  sellerTerms!: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'The version of the licence statement ticked.',
  })
  licenceStatement!: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'The version of the statement that the details are true, ticked.',
  })
  detailsStatement!: number;
}

class CurrentTermsView {
  @ApiProperty({ type: 'integer', minimum: 1 })
  versionNo!: number;

  @ApiProperty({ format: 'date-time' })
  publishedAt!: string;
}

class CurrentStatementView {
  @ApiProperty({ type: 'integer', minimum: 1 })
  versionNo!: number;

  @ApiProperty()
  text!: string;
}

export class MyFileDocumentsBody {
  @ApiProperty({
    type: CurrentTermsView,
    description: 'The published Seller terms; the text is GET storefront/pages/seller-terms.',
  })
  sellerTerms!: CurrentTermsView;

  @ApiProperty({ type: CurrentStatementView })
  licenceStatement!: CurrentStatementView;

  @ApiProperty({ type: CurrentStatementView })
  detailsStatement!: CurrentStatementView;
}

export class WithdrawnBody {
  @ApiProperty({ description: "The file's version after the withdrawal." })
  version!: number;
}

export class MyFileBody {
  @ApiProperty()
  version!: number;

  @ApiProperty()
  draftComplete!: boolean;

  @ApiProperty({
    type: [String],
    enum: DRAFT_PARTS,
  })
  missing!: readonly string[];

  @ApiProperty({ type: GeneralView })
  general!: GeneralView;

  @ApiProperty({
    type: TaxRegistrationView,
    nullable: true,
    description: 'The answer to the indirect-tax question; null while it is not answered.',
  })
  taxRegistration!: TaxRegistrationView | null;

  @ApiProperty({
    type: 'object',
    nullable: true,
    additionalProperties: { type: 'string' },
    description: "The operating address, in the Market format's field order.",
  })
  address!: Record<string, string> | null;

  @ApiProperty({ type: 'object', nullable: true, additionalProperties: { type: 'string' } })
  registeredAddress!: Record<string, string> | null;

  @ApiProperty({ type: ServiceAreaBody, nullable: true })
  serviceArea!: ServiceAreaBody | null;

  @ApiProperty({ type: Boolean, nullable: true })
  outsideServiceArea!: boolean | null;

  @ApiProperty({ type: ZoneStateBody, nullable: true })
  timezone!: ZoneStateBody | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The shop slug chosen in the draft (clear, not public while a draft).',
  })
  slug!: string | null;

  @ApiProperty({
    type: () => IdentifierView,
    nullable: true,
    description:
      "The saved business number of the Market's scheme (personal data), or null. A number of " +
      'a scheme the Market no longer uses is not shown and does not count.',
  })
  identifier!: IdentifierView | null;

  @ApiProperty({
    type: String,
    enum: REGISTER_RESULTS,
    nullable: true,
    description:
      'What the official register said about the saved number: matched, not-matched or ' +
      'could-not-be-checked; null when the Market has no register lookup, no number is saved ' +
      'or no current result exists. Never a register value.',
  })
  registerResult!: (typeof REGISTER_RESULTS)[number] | null;

  @ApiProperty({ type: [String] })
  zoneOptions!: readonly string[];

  @ApiProperty({
    type: String,
    enum: SELLER_STATUSES,
    description:
      'The one status of the file (design 3.3). Every rejected seller reads not-approved; ' +
      'mayApplyAgain says whether it may submit again. A pending seller whose reviewer asked for ' +
      'changes reads changes-needed.',
  })
  status!: string;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'Whether a rejected seller may apply again; null for any other seller.',
  })
  mayApplyAgain!: boolean | null;

  @ApiProperty({
    type: () => OwnChangesRequestedBody,
    nullable: true,
    description:
      'What the reviewer asked to change; null while a submission waits and once a later one was ' +
      'decided.',
  })
  changesRequested!: OwnChangesRequestedBody | null;

  @ApiProperty({
    type: () => [OnboardingStepBody],
    description: 'The steps card of the home page, in order; the client maps titleKey to its page.',
  })
  onboardingSteps!: readonly OnboardingStepBody[];

  @ApiProperty({ type: () => WaitingSubmissionBody, nullable: true })
  submission!: WaitingSubmissionBody | null;

  @ApiProperty({
    type: () => WithdrawalBody,
    nullable: true,
    description: 'The latest revision when it ended withdrawn: why, by whom and when.',
  })
  latestWithdrawal!: WithdrawalBody | null;
}

export class SlugCheckBody {
  @ApiProperty({ enum: ['slug.available', 'slug.taken', 'slug.reserved', 'slug.format'] })
  code!: string;

  @ApiPropertyOptional({ description: 'The normalised slug, for slug.available only.' })
  slug?: string;
}

class AddressFieldDescriptor {
  @ApiProperty()
  key!: string;

  @ApiProperty()
  labelKey!: string;

  @ApiProperty()
  required!: boolean;

  @ApiProperty()
  maxLength!: number;
}

class AddressDescriptor {
  @ApiProperty({ type: [AddressFieldDescriptor] })
  fields!: readonly AddressFieldDescriptor[];

  @ApiProperty()
  postcodeField!: string;

  @ApiProperty({ type: String, nullable: true })
  regionField!: string | null;

  @ApiProperty({
    description: 'The anchored, bounded postcode pattern; the server checks it again.',
  })
  postcodePattern!: string;

  @ApiProperty({ type: [String] })
  regions!: readonly string[];
}

class PhoneDescriptor {
  @ApiProperty()
  maxLength!: number;
}

class IdentifierDescriptor {
  @ApiProperty({ description: "The scheme code of the Market's configuration." })
  scheme!: string;

  @ApiProperty({ description: 'Translation key of the field label.' })
  labelKey!: string;

  @ApiProperty({ description: 'Whether a complete draft needs the number in this Market.' })
  required!: boolean;

  @ApiProperty({ description: 'The most a person may type; the server checks the scheme.' })
  maxLength!: number;

  @ApiProperty({
    description:
      'Whether the Market shows the registered name of the number, to be confirmed by the Owner.',
  })
  showsRegisteredName!: boolean;
}

export class FormDescriptorsBody {
  @ApiProperty({ type: AddressDescriptor })
  address!: AddressDescriptor;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
    description: 'Per region of the address format: its zones, the default first.',
  })
  timezones!: Record<string, readonly string[]>;

  @ApiProperty({ type: PhoneDescriptor })
  phone!: PhoneDescriptor;

  @ApiProperty({ type: IdentifierDescriptor })
  identifier!: IdentifierDescriptor;

  @ApiProperty({
    type: [String],
    description:
      "The Market's claim words, lower-case: for a hint on the store name and a suggested shop " +
      'address without them. The server decides (slug.reserved).',
  })
  claimWords!: readonly string[];
}

/** The error body of identity design 5.2: a code, never message text or a value. */
export class SellersErrorBody {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty({ description: 'A stable code, e.g. validation.failed, file.not-found.' })
  code!: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'Closed per code: validation.failed has fields (paths and codes, never values); ' +
      'request.throttled and lookup.limit have retryAfterSeconds.',
  })
  details?: Record<string, unknown>;
}

export class SaveActivitiesRequest {
  @ApiProperty({
    format: 'uuid',
    description: "The one main business activity. Active in the seller's Market.",
  })
  mainActivityId!: string;

  @ApiProperty({
    type: [String],
    maxItems: 9,
    description: 'Up to nine more activities: distinct, active, and not the main one.',
  })
  extraActivityIds!: string[];

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description:
      'The version of the file the page shows; another one answers conflict.stale. Absent: not ' +
      'checked (older pages and scripts).',
  })
  expectedVersion?: number;
}

export class ActivitiesSavedBody {
  @ApiProperty({ format: 'uuid' })
  mainActivityId!: string;

  @ApiProperty({ type: [String] })
  extraActivityIds!: string[];

  @ApiProperty({ description: 'False when the seller had already asked for exactly this set.' })
  changed!: boolean;

  @ApiProperty({
    description: "The file's version after the save; only the first choice raises it.",
  })
  version!: number;
}

export class RequestedActivitiesBody {
  @ApiProperty({ format: 'uuid' })
  mainActivityId!: string;

  @ApiProperty({ type: [String] })
  extraActivityIds!: string[];

  @ApiProperty({ description: 'An instant in UTC (ISO 8601).' })
  requestedAt!: string;
}

export class AssignedActivitiesBody {
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  mainActivityId!: string | null;

  @ApiProperty({ type: [String] })
  extraActivityIds!: string[];
}

export class MyActivitiesBody {
  @ApiProperty({
    type: RequestedActivitiesBody,
    nullable: true,
    description: 'What the seller asked for; null until the first save.',
  })
  requested!: RequestedActivitiesBody | null;

  @ApiProperty({
    type: AssignedActivitiesBody,
    description: 'What an admin assigned after the review; null main until then.',
  })
  assigned!: AssignedActivitiesBody;
}
