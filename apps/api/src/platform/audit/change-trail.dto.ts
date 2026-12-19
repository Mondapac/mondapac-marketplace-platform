import { ApiProperty } from '@nestjs/swagger';
import type { ChangeByKind } from './change-trail';

// Swagger bodies of "last changed" and the history of a settings page (see change-trail.ts).

export class LastChangedDto {
  @ApiProperty({ example: '2026-10-30T09:15:00.000Z', description: 'When the page last changed.' })
  at!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The display name of who changed it (never an email or an id); null for a system change, ' +
      'for Mondapac staff seen by a seller, and for someone who can no longer be named.',
  })
  byDisplayName!: string | null;
  @ApiProperty({
    enum: ['member', 'platform', 'system'],
    description:
      'member: a person of your own side (an admin for an admin, your team for a seller). ' +
      'platform: Mondapac staff, seen by a seller. system: a job or the platform.',
  })
  byKind!: ChangeByKind;
}

export class FieldChangeDto {
  @ApiProperty({ description: 'The field name, e.g. audiencePercent.' })
  field!: string;
  @ApiProperty({
    nullable: true,
    oneOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
      {
        type: 'array',
        items: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
      },
    ],
    description: 'The value before the change; null when it was empty.',
  })
  before!: unknown;
  @ApiProperty({
    nullable: true,
    oneOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
      {
        type: 'array',
        items: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
      },
    ],
    description: 'The value after the change; null when it is empty.',
  })
  after!: unknown;
}

export class ChangeHistoryItemDto extends LastChangedDto {
  @ApiProperty({ description: 'The id of the change; also the cursor of the next page.' })
  id!: string;
  @ApiProperty({
    type: [String],
    description: 'Names of the fields that changed. Empty when the change does not say.',
  })
  fields!: string[];
  @ApiProperty({
    required: false,
    type: [FieldChangeDto],
    description:
      'On pages that show values: the before and after of the fields that may be shown (codes, ' +
      'numbers, switches, short texts). A field of `fields` missing here is shown by name only.',
  })
  changes?: FieldChangeDto[];
  @ApiProperty({
    required: false,
    description: 'The settings version the change made, on pages whose versions can be restored.',
  })
  version?: number;
}

export class ChangeHistoryDto {
  @ApiProperty({ type: [ChangeHistoryItemDto], description: 'Newest first.' })
  items!: ChangeHistoryItemDto[];
  @ApiProperty({ nullable: true, type: String, description: 'The `after` of the next page.' })
  next!: string | null;
}
