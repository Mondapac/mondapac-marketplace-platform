import { ApiProperty } from '@nestjs/swagger';
import type { AnswerStep } from '../application/use-cases/list-adviser-answers.use-case';
import type {
  OwnRegistrationsView,
  OwnRegistrationView,
} from '../application/use-cases/list-own-registrations.use-case';
import { OWN_REGISTRATION_STATUSES } from '../domain/own-registration';
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from '../domain/rate-version';

// Bodies of the routes of Mondapac's own registration. Instants are UTC, days are ISO dates.

export class OwnRegistrationStepBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The name of the admin.' })
  by!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
}

export class OwnRegistrationBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'The version of the row; send it back with every change.' })
  version!: number;
  @ApiProperty({ enum: OWN_REGISTRATION_STATUSES }) status!: string;
  @ApiProperty() registered!: boolean;
  @ApiProperty({ format: 'date', description: "The first day, in the Market's time zone." })
  startsOn!: string;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The recorded period it corrects; null: a new one.',
  })
  replacesId!: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The paid orders that recording the prepared period, or withdrawing the last recorded one, ' +
      'touches: counted now. Null for every other period, and when they could not be counted.',
  })
  ordersAffected!: number | null;
  @ApiProperty({ description: 'What the two-step code of a change to this period is for.' })
  subject!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'What stops this admin from recording a prepared period, or from withdrawing a recorded one ' +
      '(tax.second-admin-required, tax.second-admin-waiting, tax.second-admin-no-step), or null.',
  })
  blockedBy!: string | null;
  @ApiProperty({ type: OwnRegistrationStepBody }) prepared!: OwnRegistrationStepBody;
  @ApiProperty({ type: OwnRegistrationStepBody, nullable: true })
  recorded!: OwnRegistrationStepBody | null;
  @ApiProperty({ type: OwnRegistrationStepBody, nullable: true })
  ended!: OwnRegistrationStepBody | null;
}

export class OwnRegistrationsBody {
  @ApiProperty({ format: 'date', description: "Today in the Market's time zone." }) today!: string;
  @ApiProperty({ example: 'Australia/Brisbane' }) timeZone!: string;
  @ApiProperty({
    enum: ['unknown', 'registered', 'not-registered'],
    description: 'The status now; `unknown` without a recorded period, never "not registered".',
  })
  status!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) inForceId!: string | null;
  @ApiProperty({
    type: OwnRegistrationBody,
    nullable: true,
    description: 'Prepared, not recorded.',
  })
  draft!: OwnRegistrationBody | null;
  @ApiProperty({ type: [OwnRegistrationBody], description: 'Recorded, the latest start first.' })
  periods!: OwnRegistrationBody[];
  @ApiProperty({ type: [OwnRegistrationBody], description: 'Ended, newest first.' })
  history!: OwnRegistrationBody[];
}

export class OwnRegistrationChangedBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() version!: number;
}

export class OwnRegistrationDraftRequest {
  @ApiProperty() registered!: boolean;
  @ApiProperty({
    format: 'date',
    example: '2027-01-15',
    description: 'The first day; in the past, or at most a year ahead.',
  })
  startsOn!: string;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The recorded period to correct; null: a new period after the last one.',
  })
  replacesId!: string | null;
}

export class OwnRegistrationDiscardRequest {
  @ApiProperty({ minimum: 1 }) version!: number;
}

export class OwnRegistrationDecisionRequest extends OwnRegistrationDiscardRequest {
  @ApiProperty({ minLength: MIN_REASON_LENGTH, maxLength: MAX_REASON_LENGTH }) reason!: string;
}

const stepBody = (step: AnswerStep): OwnRegistrationStepBody => ({
  ...step,
  at: step.at.toString(),
});

const periodBody = (view: OwnRegistrationView): OwnRegistrationBody => ({
  ...view,
  startsOn: view.startsOn.toString(),
  prepared: stepBody(view.prepared),
  recorded: view.recorded === null ? null : stepBody(view.recorded),
  ended: view.ended === null ? null : stepBody(view.ended),
});

export const ownRegistrationsBody = (view: OwnRegistrationsView): OwnRegistrationsBody => ({
  today: view.today.toString(),
  timeZone: view.timeZone,
  status: view.status,
  inForceId: view.inForceId,
  draft: view.draft === null ? null : periodBody(view.draft),
  periods: view.periods.map(periodBody),
  history: view.history.map(periodBody),
});
