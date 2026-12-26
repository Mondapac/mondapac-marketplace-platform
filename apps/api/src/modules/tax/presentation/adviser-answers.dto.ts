import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  AdviserAnswersView,
  AnswerStep,
  AnswerView,
} from '../application/use-cases/list-adviser-answers.use-case';
import { ADVISER_TOPICS } from '../contracts/adviser-topics.contract';
import {
  ADVISER_VERDICTS,
  MAX_ADVISER_NAME_LENGTH,
  MAX_ADVISER_NUMBER_LENGTH,
  MAX_ANSWER_LENGTH,
  TOPIC_STATES,
} from '../domain/adviser-answer';
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from '../domain/rate-version';

// Bodies of the routes of the tax adviser's answers. Instants are UTC, days are ISO dates.

export class AdviserAnswerStepBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The name of the admin.' })
  by!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
}

export class AdviserAnswerBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'The version of the row; send it back with every change.' })
  version!: number;
  @ApiProperty({ enum: ['draft', 'recorded', 'replaced', 'withdrawn'] }) status!: string;
  @ApiProperty({ enum: ADVISER_VERDICTS }) verdict!: string;
  @ApiProperty() answer!: string;
  @ApiProperty() adviserName!: string;
  @ApiProperty() adviserNumber!: string;
  @ApiProperty({ format: 'date', description: 'The day the adviser answered.' })
  answeredOn!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) letterId!: string | null;
  @ApiProperty({ description: 'False without a letter, and once it is past its retention period.' })
  letterStored!: boolean;
  @ApiProperty({ description: 'What the two-step code of a change to this answer is for.' })
  subject!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Of a prepared answer: what stops this admin from recording it (tax.second-admin-required, ' +
      'tax.second-admin-waiting), or null.',
  })
  blockedBy!: string | null;
  @ApiProperty({ type: AdviserAnswerStepBody }) prepared!: AdviserAnswerStepBody;
  @ApiProperty({ type: AdviserAnswerStepBody, nullable: true })
  recorded!: AdviserAnswerStepBody | null;
  @ApiProperty({ type: AdviserAnswerStepBody, nullable: true })
  ended!: AdviserAnswerStepBody | null;
}

export class AdviserTopicBody {
  @ApiProperty({ enum: ADVISER_TOPICS }) topic!: string;
  @ApiProperty({
    enum: TOPIC_STATES,
    description:
      'Open for `answered` and `in-use` only; `on-hold`: confirmed, but closed until the software ' +
      "follows the answer; `in-use`: the feature's own setting is on as well.",
  })
  state!: string;
  @ApiProperty({ type: AdviserAnswerBody, nullable: true, description: 'Prepared, not recorded.' })
  draft!: AdviserAnswerBody | null;
  @ApiProperty({ type: AdviserAnswerBody, nullable: true }) recorded!: AdviserAnswerBody | null;
  @ApiProperty({ type: [AdviserAnswerBody], description: 'Ended answers, newest first.' })
  history!: AdviserAnswerBody[];
}

export class AdviserAnswersBody {
  @ApiProperty({ format: 'date', description: "Today in the Market's time zone." }) today!: string;
  @ApiProperty({ example: 'Australia/Brisbane' }) timeZone!: string;
  @ApiProperty({ type: [AdviserTopicBody] }) topics!: AdviserTopicBody[];
}

export class AdviserAnswerChangedBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() version!: number;
}

export class AdviserLetterBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['application/pdf', 'image/jpeg'] }) mediaType!: string;
  @ApiProperty() byteSize!: number;
}

export class AdviserLetterRequest {
  @ApiProperty({ format: 'byte', description: 'A PDF or a picture, at most 5 MiB, in base64.' })
  file!: string;
}

export class AdviserAnswerDraftRequest {
  @ApiProperty({ enum: ADVISER_TOPICS }) topic!: string;
  @ApiProperty({ enum: ADVISER_VERDICTS, description: 'Only `confirmed` opens the topic.' })
  verdict!: string;
  @ApiProperty({ maxLength: MAX_ANSWER_LENGTH }) answer!: string;
  @ApiProperty({ maxLength: MAX_ADVISER_NAME_LENGTH }) adviserName!: string;
  @ApiProperty({ maxLength: MAX_ADVISER_NUMBER_LENGTH }) adviserNumber!: string;
  @ApiProperty({ format: 'date', example: '2027-01-15' }) answeredOn!: string;
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "This admin's upload, or an answer's letter; null or left out: no letter.",
  })
  letterId?: string | null;
}

export class AdviserAnswerDiscardRequest {
  @ApiProperty({ minimum: 1 }) version!: number;
}

export class AdviserAnswerWithdrawRequest extends AdviserAnswerDiscardRequest {
  @ApiProperty({ minLength: MIN_REASON_LENGTH, maxLength: MAX_REASON_LENGTH }) reason!: string;
}

export class AdviserAnswerRecordRequest extends AdviserAnswerWithdrawRequest {
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'The recorded answer of the topic it replaces, as the admin saw it; null: none.',
  })
  replacesId!: string | null;
}

const stepBody = (step: AnswerStep): AdviserAnswerStepBody => ({ ...step, at: step.at.toString() });

const answerBody = (view: AnswerView): AdviserAnswerBody => ({
  ...view,
  answeredOn: view.answeredOn.toString(),
  prepared: stepBody(view.prepared),
  recorded: view.recorded === null ? null : stepBody(view.recorded),
  ended: view.ended === null ? null : stepBody(view.ended),
});

export const adviserAnswersBody = (view: AdviserAnswersView): AdviserAnswersBody => ({
  today: view.today.toString(),
  timeZone: view.timeZone,
  topics: view.topics.map(({ topic, state, draft, recorded, history }) => ({
    topic,
    state,
    draft: draft === null ? null : answerBody(draft),
    recorded: recorded === null ? null : answerBody(recorded),
    history: history.map(answerBody),
  })),
});
