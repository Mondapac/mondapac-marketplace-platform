import { ApiProperty } from '@nestjs/swagger';
import { CHANGE_NOTE_MAX_LENGTH, CHANGE_PARTS, CHANGE_REASONS } from '../domain/changes-request';
import { OBSERVED_REGISTER_OUTCOMES } from '../domain/review-check';
import { MAX_EXTRA_ACTIVITIES } from '../domain/seller-business-activities';

export class RequestedActivities {
  @ApiProperty({ format: 'uuid' }) mainActivityId!: string;
  @ApiProperty({ type: [String], maxItems: MAX_EXTRA_ACTIVITIES }) extraActivityIds!: string[];
}

export class ApproveRequest {
  @ApiProperty({
    format: 'uuid',
    description: 'Revision N: the pending revision the reviewer read.',
  })
  revisionId!: string;
  @ApiProperty({
    required: false,
    type: [String],
    description:
      "The review checklist items the reviewer ticked: every item of the seller's business " +
      'activities (GET …/review/checklist). Left out is none.',
  })
  checklistItemIds?: string[];
  @ApiProperty({
    required: false,
    type: () => RequestedActivities,
    description:
      'The activities the seller asked for, as the reviewer read them (GET …/review/checklist with ' +
      'source requested). The approval assigns them to a seller that carries none. Refused with ' +
      'review.checklist-changed when the seller asks for another set now or already carries one.',
  })
  requestedActivities?: RequestedActivities;
}

export class RejectRequest {
  @ApiProperty({
    format: 'uuid',
    description: 'Revision N: the pending revision the reviewer read.',
  })
  revisionId!: string;

  @ApiProperty({
    maxLength: 2000,
    description:
      'Shown to the Seller Owner in the result mail. Personal data: stored only encrypted by ' +
      'identity, never logged.',
  })
  reason!: string;
}

export class ReviewDecidedBody {
  @ApiProperty({
    enum: ['approved', 'rejected', 'in-progress'],
    description:
      'in-progress (HTTP 202): the decision was asked of identity but not confirmed in time; it ' +
      'is finished within minutes. Read the review again.',
  })
  decision!: 'approved' | 'rejected' | 'in-progress';

  @ApiProperty({ format: 'uuid' })
  revisionId!: string;
}

export class ChangeRequestItem {
  @ApiProperty({ enum: CHANGE_PARTS, description: 'The part to correct, each named once.' })
  part!: string;

  @ApiProperty({
    enum: CHANGE_REASONS,
    description:
      'Shown to the Seller Owner as prepared words. not-confirmed covers every case in which a ' +
      'value could not be confirmed, and is the only reason for identifier. other needs a note.',
  })
  reason!: string;

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    maxLength: CHANGE_NOTE_MAX_LENGTH,
    description:
      'Plain text for the Seller Owner. Never a register value, and never that another seller holds ' +
      'the business number. Stored only encrypted, never logged, mailed or audited.',
  })
  note?: string | null;
}

export class RequestChangesRequest {
  @ApiProperty({
    format: 'uuid',
    description: 'Revision N: the pending revision the reviewer read.',
  })
  revisionId!: string;

  @ApiProperty({ type: [ChangeRequestItem], minItems: 1, maxItems: CHANGE_PARTS.length })
  changes!: ChangeRequestItem[];
}

export class ChangesRequestedAnswer {
  @ApiProperty({ enum: ['changes-requested'] })
  decision!: 'changes-requested';

  @ApiProperty({ format: 'uuid' })
  revisionId!: string;
}

export class ManualCheckRequest {
  @ApiProperty({ format: 'uuid', description: 'Revision N: the pending revision.' })
  revisionId!: string;

  @ApiProperty({
    enum: OBSERVED_REGISTER_OUTCOMES,
    description: 'What the reviewer read in the official register by hand.',
  })
  observedOutcome!: string;
}

export class ManualCheckRecordedBody {
  @ApiProperty({ format: 'uuid' })
  revisionId!: string;

  @ApiProperty({ enum: OBSERVED_REGISTER_OUTCOMES })
  observedOutcome!: string;
}
