import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// Answers and requests of the type and issuer registry admin routes (certification design 3.5,
// 3.6, 7.1, 7.2, 7.6; slice 12). Instants are ISO 8601 strings in UTC; ids are UUIDs.

const PROPOSAL_STATES = ['pending', 'approved', 'rejected', 'withdrawn', 'superseded'];
const PROPOSAL_SUBJECTS = [
  'type-revision',
  'claim-policy-revision',
  'type-reactivation',
  'issuer-reactivation',
  'type-creation',
];
const TYPE_STATUSES = ['proposed', 'active', 'inactive', 'rejected', 'withdrawn'];
const ISSUER_STATES = ['proposed', 'active', 'closed-to-new', 'derecognised'];
const ISSUER_CONTACT_KINDS = ['email-domain', 'phone', 'web-page'];

export class VersionRequest {
  @ApiProperty({ description: 'The version of the row as it was read.' }) version!: number;
}

export class ReasonedVersionRequest extends VersionRequest {
  @ApiPropertyOptional({
    description: 'Optional change reason, at most 500 characters; stored only encrypted.',
  })
  reason?: string;
}

export class TypeApprovalRequest extends VersionRequest {
  @ApiPropertyOptional({
    description:
      'Required when the proposer approves their own proposal (selfApproval is set on the ' +
      'pending proposal), refused otherwise; at most 500 characters, stored only encrypted.',
  })
  reason?: string;
}

export class TypeApprovalRuleRequest {
  @ApiProperty({ description: 'false lets a proposer approve their own type.' })
  secondAdminRequired!: boolean;
  @ApiProperty({ description: 'The version as it was read; 0 while never changed.' })
  version!: number;
}

// The review parts of the type and claim-policy saves (Admin Inbox › System requests, area
// certification).

export const NOTE_DESCRIPTION =
  "The admin's note for the reviewer, 1 to 500 characters; required while the Market reviews " +
  'area certification in Admin Inbox › System requests (else 400 on note), ignored otherwise.';

const REQUEST_DESCRIPTION =
  'The review this save opened in Admin Inbox › System requests; null when the Market does ' +
  'not review area certification or the revision waits for a second admin.';

/** Whether a published save is reviewed in the Market (the page then asks for a note). */
export class CertificationReviewView {
  @ApiProperty({ description: 'A save is reviewed in this Market: the page asks for a note.' })
  reviewed!: boolean;
  @ApiProperty({ enum: ['low', 'medium', 'high'] }) risk!: string;
}

/** The System requests review a save opened. */
export class CertificationRequestRef {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'Shown as SR-<number>.' }) number!: number;
}

export class ExpertApprovalRequest {
  @ApiProperty({ description: 'Who confirmed the issuer, 1 to 120 characters.' })
  confirmedBy!: string;
  @ApiProperty({ description: 'A document or note reference, 1 to 300 characters.' })
  reference!: string;
}

class AllowedView {
  @ApiProperty() allowed!: boolean;
  @ApiPropertyOptional({ description: 'The denial code when not allowed.' }) code?: string;
}

class ProposalActionsView {
  @ApiProperty({ type: AllowedView }) approve!: AllowedView;
  @ApiProperty({ type: AllowedView }) reject!: AllowedView;
  @ApiProperty({ type: AllowedView }) withdraw!: AllowedView;
}

class AccountRefView {
  @ApiProperty({ format: 'uuid' }) accountId!: string;
}

export class TypeApprovalRuleView {
  @ApiProperty() secondAdminRequired!: boolean;
  @ApiProperty({ description: '0 while the Market has never changed the rule.' }) version!: number;
  @ApiProperty({ nullable: true, type: String }) updatedAt!: string | null;
  @ApiProperty({ type: AccountRefView, nullable: true }) updatedBy!: AccountRefView | null;
}

class SelfApprovalView {
  @ApiProperty({ description: 'The action to ask a two-step code for.' }) actionKey!: string;
  @ApiProperty({ description: 'The subject to give with that code, sent back as it is.' })
  subject!: string;
}

class ChangeReasonView {
  @ApiProperty({ enum: ['given', 'erased'] }) state!: string;
  @ApiPropertyOptional({ description: 'Admin text, shown as plain text.' }) text?: string;
}

class DiffEntryView {
  @ApiProperty({
    description:
      'A setting key, locales/names/descriptions/guides/terms.<locale>, requirements.<key> with ' +
      '.required, .title.<locale>, .help.<locale>, .choices.<choice>.<locale> or .choice-order, ' +
      'requirement-order, eligibleActivities (all or listed), eligibleActivities.<activity id>, ' +
      'maxValidityMonths, minDaysLeft, reminderDays (numbers as text), reviewChecks.<key>, ' +
      'review-check-order, or row:<category id or handling>.',
  })
  path!: string;
  @ApiProperty({ nullable: true, oneOf: [{ type: 'string' }, { type: 'boolean' }] })
  before!: string | boolean | null;
  @ApiProperty({ nullable: true, oneOf: [{ type: 'string' }, { type: 'boolean' }] })
  after!: string | boolean | null;
  @ApiProperty({ description: 'Why a second admin is needed.' }) relaxes!: boolean;
}

export class RelaxationProposalView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: PROPOSAL_SUBJECTS }) subject!: string;
  @ApiProperty({ format: 'uuid' }) subjectId!: string;
  @ApiProperty({ nullable: true, type: String }) basedOnRevisionId!: string | null;
  @ApiProperty({ nullable: true, type: String }) proposedRevisionId!: string | null;
  @ApiProperty({ type: AccountRefView }) proposer!: AccountRefView;
  @ApiProperty() proposedAt!: string;
  @ApiProperty({ type: ChangeReasonView, nullable: true }) reason!: ChangeReasonView | null;
  @ApiProperty({ type: [DiffEntryView] }) diff!: DiffEntryView[];
  @ApiProperty({ enum: PROPOSAL_STATES }) state!: string;
  @ApiProperty({ type: AccountRefView, nullable: true }) decidedBy!: AccountRefView | null;
  @ApiProperty({ nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty() version!: number;
  @ApiProperty({ type: ProposalActionsView }) actions!: ProposalActionsView;
  @ApiProperty({
    type: SelfApprovalView,
    nullable: true,
    description:
      'Set when the reader may approve their own proposal: the approval then needs a reason and ' +
      'a two-step code given for this action and subject.',
  })
  selfApproval!: SelfApprovalView | null;
}

const CONTENT_SCHEMA = {
  type: 'object',
  description:
    'verificationMode (fixed for the type), requiresIssuerRegistry, requiresDocument, ' +
    'requiresExpiry, defaultBasis, autoApproveSelfDeclaration, badgeIconKey, and locales: one ' +
    'entry per supported locale of the Market with name, customerDescription, claimTerms and an ' +
    'optional sellerGuide (may have line breaks). requirements: at most 12, in the order shown, ' +
    'each with key (stable), kind (confirmation, short-text, date, choice, file), required, ' +
    'locales (title and optional help per locale) and, for a choice, choices (key and labels per ' +
    'locale). eligibleActivityIds: the business activities whose sellers can apply, empty for ' +
    'every seller. maxValidityMonths and minDaysLeft: a number, or null for no limit. ' +
    'reminderDays: up to 6, empty for the days of the Market. These three need requiresExpiry. ' +
    'reviewChecks: up to 6 extra checks for the reviewer, each with key (stable) and text. In a ' +
    'save, an omitted sellerGuide, requirements or limit keeps the published one; null or an ' +
    'empty list clears it.',
  additionalProperties: true,
} as const;

class TypeListRowView {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty() code!: string;
  @ApiProperty({ enum: TYPE_STATUSES }) status!: string;
  @ApiProperty() verificationMode!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ format: 'uuid' }) publishedRevisionId!: string;
  @ApiProperty() publishedRevisionNo!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  names!: Record<string, string>;
  @ApiProperty({ enum: PROPOSAL_SUBJECTS, isArray: true }) pending!: string[];
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'How many issuers of the type are active, so a seller may choose one. 0: no certificate of ' +
      'the type can be sent. Null: the type needs no issuer from the registry.',
  })
  activeIssuers!: number | null;
}

export class TypesListView {
  @ApiProperty({ type: [TypeListRowView] }) items!: TypeListRowView[];
}

class PublishedRevisionView {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty(CONTENT_SCHEMA) content!: Record<string, unknown>;
  @ApiProperty({ format: 'uuid' }) authorAccountId!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: ChangeReasonView, nullable: true }) reason!: ChangeReasonView | null;
}

export class TypeView {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty() code!: string;
  @ApiProperty({ enum: TYPE_STATUSES }) status!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: PublishedRevisionView }) published!: PublishedRevisionView;
  @ApiProperty({ type: RelaxationProposalView, nullable: true })
  pendingRevision!: RelaxationProposalView | null;
  @ApiProperty({ type: RelaxationProposalView, nullable: true })
  pendingReactivation!: RelaxationProposalView | null;
  @ApiProperty({
    type: RelaxationProposalView,
    nullable: true,
    description: 'A proposed new type waiting for a second admin (FE-091).',
  })
  pendingCreation!: RelaxationProposalView | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'How many issuers of the type are active, so a seller may choose one. 0: no certificate of ' +
      'the type can be sent. Null: the type needs no issuer from the registry.',
  })
  activeIssuers!: number | null;
  @ApiProperty({ type: CertificationReviewView }) review!: CertificationReviewView;
}

export class TypeRevisionRequest extends ReasonedVersionRequest {
  @ApiProperty(CONTENT_SCHEMA) content!: Record<string, unknown>;
  @ApiPropertyOptional({ description: NOTE_DESCRIPTION }) note?: string;
}

export class TypeRevisionSavedView {
  @ApiProperty({ enum: ['published', 'pending-second-admin', 'proposal-revised'] })
  outcome!: string;
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ description: 'The type version; unchanged while pending.' }) version!: number;
  @ApiPropertyOptional({ description: 'Published only.' }) claimTermsChanged?: boolean;
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Pending, or the new proposal of a revised proposed type.',
  })
  proposalId?: string;
  @ApiPropertyOptional({ description: 'Proposal-revised only: the new proposal version.' })
  proposalVersion?: number;
  @ApiPropertyOptional({ type: [String], description: 'Pending only: what relaxes.' })
  relaxations?: string[];
  @ApiProperty({ type: CertificationRequestRef, nullable: true, description: REQUEST_DESCRIPTION })
  request!: CertificationRequestRef | null;
}

export class TypeStatusView {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty({ enum: TYPE_STATUSES }) status!: string;
  @ApiPropertyOptional() version?: number;
  @ApiPropertyOptional({ format: 'uuid' }) proposalId?: string;
  @ApiPropertyOptional() typeVersion?: number;
}

export class TypeCreateRequest {
  @ApiProperty({
    description:
      'Lowercase letters, digits and hyphens, 2 to 32 characters, starting with a letter. Never ' +
      'a seed code of the Market and never reused, whatever the status of the type that has it.',
  })
  code!: string;
  @ApiProperty(CONTENT_SCHEMA) content!: Record<string, unknown>;
  @ApiPropertyOptional({
    description: 'Optional reason for the approving admin, at most 500 characters; encrypted.',
  })
  reason?: string;
}

export class TypeCreatedView {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty({ format: 'uuid' }) proposalId!: string;
  @ApiProperty({ enum: ['proposed'] }) status!: string;
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty({ description: 'The version the approving admin sends.' }) proposalVersion!: number;
}

class TypeLimitsView {
  @ApiProperty() codeMinLength!: number;
  @ApiProperty() codeMaxLength!: number;
  @ApiProperty() nameMaxLength!: number;
  @ApiProperty() descriptionMaxLength!: number;
  @ApiProperty() claimTermsPerLocale!: number;
  @ApiProperty() claimTermMaxLength!: number;
  @ApiProperty() reasonMaxLength!: number;
  @ApiProperty() sellerGuideMaxLength!: number;
  @ApiProperty({ description: 'Requirements of one type.' }) requirements!: number;
  @ApiProperty() requirementTitleMaxLength!: number;
  @ApiProperty() requirementHelpMaxLength!: number;
  @ApiProperty() requirementChoicesMin!: number;
  @ApiProperty() requirementChoicesMax!: number;
  @ApiProperty() requirementChoiceLabelMaxLength!: number;
  @ApiProperty({ description: 'Business activities a type can list.' })
  eligibleActivities!: number;
  @ApiProperty() validityMonthsMax!: number;
  @ApiProperty() minDaysLeftMax!: number;
  @ApiProperty({ description: 'Reminder days a type can list.' }) reminderDays!: number;
  @ApiProperty({ description: 'The largest reminder day.' }) reminderDaysMax!: number;
  @ApiProperty({ description: 'Extra review checks of one type.' }) reviewChecks!: number;
  @ApiProperty() reviewCheckMaxLength!: number;
}

export class TypeNewOptionsView {
  @ApiProperty({ type: [String], description: 'One wording section per locale.' })
  locales!: string[];
  @ApiProperty({ type: [String] }) verificationModes!: string[];
  @ApiProperty({ type: [String] }) defaultBases!: string[];
  @ApiProperty({ type: [String], description: '`text` shows the type name as the badge.' })
  badgeArtworkKeys!: string[];
  @ApiProperty({ type: [String], description: 'The kinds of answer a requirement asks for.' })
  requirementKinds!: string[];
  @ApiProperty({ type: TypeLimitsView }) limits!: TypeLimitsView;
}

export class TypeRelaxationApprovedView {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty({ format: 'uuid' }) proposalId!: string;
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty({ enum: ['approved'] }) state!: string;
  @ApiProperty() typeVersion!: number;
}

export class ProposalClosedView {
  @ApiProperty({ format: 'uuid' }) proposalId!: string;
  @ApiProperty({ enum: ['rejected', 'withdrawn'] }) state!: string;
  @ApiProperty() version!: number;
}

export class IssuerSummaryView {
  @ApiProperty({ format: 'uuid' }) issuerId!: string;
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty() typeCode!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ nullable: true, type: String }) accreditationNumber!: string | null;
  @ApiProperty({ enum: ISSUER_STATES }) state!: string;
  @ApiProperty() version!: number;
  @ApiProperty() stateChangedAt!: string;
}

export class IssuersListView {
  @ApiProperty({ type: [IssuerSummaryView] }) items!: IssuerSummaryView[];
  @ApiProperty({ nullable: true, type: String }) nextAfterId!: string | null;
}

class IssuerContactView {
  @ApiProperty({ format: 'uuid' }) contactId!: string;
  @ApiProperty({ enum: ISSUER_CONTACT_KINDS }) kind!: string;
  @ApiProperty() value!: string;
  @ApiProperty() addedAt!: string;
}

export class IssuerView extends IssuerSummaryView {
  @ApiProperty({ enum: ['admin', 'seed'] }) stateChangedByKind!: string;
  @ApiProperty({ nullable: true, type: String }) stateChangedByAccountId!: string | null;
  @ApiProperty() expertReferenceRecorded!: boolean;
  @ApiProperty({ description: 'Approved certificates naming this issuer now.' })
  affectedCertificates!: number;
  @ApiProperty({ type: [IssuerContactView], description: 'The registered contacts in use.' })
  contacts!: IssuerContactView[];
  @ApiProperty({ type: RelaxationProposalView, nullable: true })
  pendingReactivation!: RelaxationProposalView | null;
  @ApiProperty() createdAt!: string;
}

class ExpertApprovalView {
  @ApiProperty() confirmedBy!: string;
  @ApiProperty() reference!: string;
}

class PendingExpertApprovalView {
  @ApiProperty({ format: 'uuid' }) proposalId!: string;
  @ApiProperty({ type: ExpertApprovalView }) expertApproval!: ExpertApprovalView;
}

export class IssuerExpertReferenceView {
  @ApiProperty({ format: 'uuid' }) issuerId!: string;
  @ApiProperty({ type: ExpertApprovalView, nullable: true }) current!: ExpertApprovalView | null;
  @ApiProperty({ type: PendingExpertApprovalView, nullable: true })
  pendingReactivation!: PendingExpertApprovalView | null;
}

export class IssuerCreateRequest {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty({ description: 'The public name (it appears on the badge), 1 to 200 characters.' })
  displayName!: string;
  @ApiPropertyOptional({
    description: 'The official accreditation number, if any, at most 64 characters.',
  })
  accreditationNumber?: string;
}

export class IssuerActivateRequest extends VersionRequest {
  @ApiProperty({ type: ExpertApprovalRequest }) expertApproval!: ExpertApprovalRequest;
}

export class IssuerReactivationRequest extends ReasonedVersionRequest {
  @ApiProperty({ type: ExpertApprovalRequest, description: 'A reference other than the current.' })
  expertApproval!: ExpertApprovalRequest;
}

export class IssuerDerecogniseRequest extends VersionRequest {
  @ApiProperty({ description: 'The affected certificate count the form showed, confirmed.' })
  affectedCertificates!: number;
}

export class IssuerContactRequest extends VersionRequest {
  @ApiProperty({ enum: ISSUER_CONTACT_KINDS }) kind!: string;
  @ApiProperty({
    description:
      'An email domain (not an address, not a shared mail service), a phone number, or an https ' +
      'page. Stored normalised, at most 255 characters.',
  })
  value!: string;
}

export class IssuerContactChangedView {
  @ApiProperty({ format: 'uuid' }) issuerId!: string;
  @ApiProperty({ format: 'uuid' }) contactId!: string;
  @ApiProperty({ description: 'The new version of the issuer.' }) version!: number;
}

export class IssuerStateView {
  @ApiProperty({ format: 'uuid' }) issuerId!: string;
  @ApiProperty({ enum: ISSUER_STATES }) state!: string;
  @ApiPropertyOptional() version?: number;
  @ApiPropertyOptional({ format: 'uuid' }) typeId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) proposalId?: string;
  @ApiPropertyOptional() issuerVersion?: number;
  @ApiPropertyOptional() affectedCertificates?: number;
}

// The claim basis policy admin routes (certification design 3.7, 7.6; slice 13).

const BASES = ['SELLER_REQUIRED', 'SELLER_OR_MANUFACTURER', 'NOT_APPLICABLE'];
const HANDLINGS = ['SEALED_ORIGINAL', 'REPACKED', 'PREPARED', 'FRESH'];

export class PolicyRowRequest {
  @ApiProperty({ enum: ['platform-category', 'handling'] }) selector!: string;
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'For a platform-category row: an active platform category of the Market.',
  })
  categoryId?: string;
  @ApiPropertyOptional({ enum: HANDLINGS, description: 'For a handling row.' }) handling?: string;
  @ApiProperty({
    enum: BASES,
    description: 'SELLER_OR_MANUFACTURER only on a platform-category row.',
  })
  basis!: string;
}

export class ClaimPolicyRevisionRequest extends ReasonedVersionRequest {
  @ApiProperty({
    type: [PolicyRowRequest],
    description: 'The whole row set of the new revision; at most one row per selector.',
  })
  rows!: PolicyRowRequest[];
  @ApiPropertyOptional({ description: NOTE_DESCRIPTION }) note?: string;
}

class PublishedPolicyRevisionView {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ type: [PolicyRowRequest] }) rows!: PolicyRowRequest[];
  @ApiProperty({ format: 'uuid' }) authorAccountId!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: ChangeReasonView, nullable: true }) reason!: ChangeReasonView | null;
}

class PendingPolicyRevisionView {
  @ApiProperty({ type: RelaxationProposalView }) proposal!: RelaxationProposalView;
  @ApiProperty({ type: [PolicyRowRequest] }) rows!: PolicyRowRequest[];
}

class PolicyHistoryEntryView {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ format: 'uuid' }) authorAccountId!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty() reasonGiven!: boolean;
  @ApiProperty() published!: boolean;
}

export class ClaimPolicyView {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty() typeCode!: string;
  @ApiProperty({
    enum: ['SELLER_REQUIRED', 'NOT_APPLICABLE'],
    description: 'What a query gets when no published row matches.',
  })
  defaultBasis!: string;
  @ApiProperty({ nullable: true, type: String }) policyId!: string | null;
  @ApiProperty({ description: 'Send it back with a save; 0 before the first save.' })
  version!: number;
  @ApiProperty({ type: PublishedPolicyRevisionView, nullable: true })
  published!: PublishedPolicyRevisionView | null;
  @ApiProperty({ type: PendingPolicyRevisionView, nullable: true })
  pendingRevision!: PendingPolicyRevisionView | null;
  @ApiProperty({ type: [PolicyHistoryEntryView], description: 'Newest first, at most 50.' })
  history!: PolicyHistoryEntryView[];
  @ApiProperty({ type: CertificationReviewView }) review!: CertificationReviewView;
}

class PolicyRowChangeView {
  @ApiProperty({ description: 'row:<category id or handling>' }) path!: string;
  @ApiProperty({ enum: BASES, nullable: true, type: String }) before!: string | null;
  @ApiProperty({ enum: BASES, nullable: true, type: String }) after!: string | null;
  @ApiProperty({ description: 'Why a second admin is needed.' }) relaxes!: boolean;
}

export class ClaimPolicyRevisionSavedView {
  @ApiProperty({ enum: ['published', 'pending-second-admin', 'proposal-revised'] })
  outcome!: string;
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty({ format: 'uuid' }) policyId!: string;
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ description: 'The policy version; unchanged while pending.' }) version!: number;
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Pending, or the new proposal of a revised proposed type.',
  })
  proposalId?: string;
  @ApiPropertyOptional({ description: 'Proposal-revised only: the new proposal version.' })
  proposalVersion?: number;
  @ApiProperty({ type: [PolicyRowChangeView] }) changes!: PolicyRowChangeView[];
  @ApiProperty({ type: CertificationRequestRef, nullable: true, description: REQUEST_DESCRIPTION })
  request!: CertificationRequestRef | null;
}

export class ClaimPolicyRelaxationApprovedView {
  @ApiProperty({ format: 'uuid' }) typeId!: string;
  @ApiProperty({ format: 'uuid' }) policyId!: string;
  @ApiProperty({ format: 'uuid' }) proposalId!: string;
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty({ enum: ['approved'] }) state!: string;
  @ApiProperty() policyVersion!: number;
}
