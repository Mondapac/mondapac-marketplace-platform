import { ApiProperty } from '@nestjs/swagger';
import type {
  ChangesRequestedView,
  OwnChangesRequestedView,
} from '../application/use-cases/my-file-read.use-case';
import { CHANGE_PARTS, CHANGE_REASONS } from '../domain/changes-request';

export class RequestedChangeBody {
  @ApiProperty({ enum: CHANGE_PARTS }) part!: string;
  @ApiProperty({ enum: CHANGE_REASONS }) reason!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The reviewer's text, plain text. Personal data: shown, never logged.",
  })
  note!: string | null;
}

/** What a reviewer asked the seller to change (ADR-0071 decision 1). */
export class ChangesRequestedBody {
  @ApiProperty({ description: 'ISO instant.' }) requestedAt!: string;
  @ApiProperty({ type: [RequestedChangeBody], description: 'In the order of the form.' })
  changes!: RequestedChangeBody[];
}

export const changesRequestedBody = (
  view: ChangesRequestedView | null,
): ChangesRequestedBody | null =>
  view === null
    ? null
    : {
        requestedAt: view.requestedAt.toString(),
        changes: view.changes.map((change) => ({ ...change })),
      };

export class OwnRequestedChangeBody extends RequestedChangeBody {
  @ApiProperty({
    required: false,
    description:
      'Whether the draft has another value for the part than the submission had. It does not say ' +
      'that the new value is right. Left out when the submission cannot be read.',
  })
  changed?: boolean;
}

/** The request as its own seller reads it. */
export class OwnChangesRequestedBody {
  @ApiProperty({ description: 'ISO instant.' }) requestedAt!: string;
  @ApiProperty({ type: [OwnRequestedChangeBody], description: 'In the order of the form.' })
  changes!: OwnRequestedChangeBody[];
}

export const ownChangesRequestedBody = (
  view: OwnChangesRequestedView | null,
): OwnChangesRequestedBody | null =>
  view === null
    ? null
    : {
        requestedAt: view.requestedAt.toString(),
        changes: view.changes.map((change) => ({ ...change })),
      };
