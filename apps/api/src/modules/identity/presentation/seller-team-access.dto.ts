import { ApiProperty } from '@nestjs/swagger';

// Bodies and answers of "Update team access" (seller panel upgrade 0.3; Hassan R15).

export class PendingRoleAccessView {
  @ApiProperty({ format: 'uuid' })
  roleId!: string;

  @ApiProperty({ description: 'The ready-made role, for example store-manager.' })
  seedCode!: string;

  @ApiProperty({ description: 'Active members of your shop who hold the role now.' })
  members!: number;

  @ApiProperty({
    type: [String],
    description: 'Every permission the role would gain in your shop. Never a protected one.',
  })
  addedKeys!: string[];
}

export class PendingTeamAccessView {
  @ApiProperty({ description: 'Send it back to confirm exactly this list.', minimum: 1 })
  revision!: number;

  @ApiProperty({ type: [PendingRoleAccessView] })
  roles!: PendingRoleAccessView[];
}

export class TeamAccessUpdateView {
  @ApiProperty({ type: PendingTeamAccessView, nullable: true })
  pending!: PendingTeamAccessView | null;
}

export class TeamAccessConfirmRequest {
  @ApiProperty({
    description:
      'The `revision` of the list you read (required). If the list grew since, the answer is ' +
      '409 team-access.changed and nothing is written.',
    minimum: 1,
  })
  revision!: number;
}

export class TeamAccessConfirmedView {
  @ApiProperty({ enum: ['team-access.confirmed', 'team-access.already-confirmed'] })
  code!: string;
}
