import { ApiProperty } from '@nestjs/swagger';
import {
  REGISTER_CHECKERS,
  REGISTER_MISMATCHES,
  REGISTER_OUTCOMES,
  REGISTER_STATES,
  type RegisterOutcome,
  type RegisterState,
} from '../domain/register-check';

/** The register state of a file's current number, for a reviewer (sellers design 3.4, ux 3.2a). */
export class ReviewRegisterCheckBody {
  @ApiProperty({
    enum: ['configured', 'none'],
    description: '"none": the Market has no register lookup; the reviewer records a manual check.',
  })
  lookup!: 'configured' | 'none';

  @ApiProperty({ description: "Whether the file holds a business number of the Market's scheme." })
  identifierSaved!: boolean;

  @ApiProperty({
    description:
      'Whether the file or a submission holds a business name that came from the register; it can ' +
      'then be deleted on the notice of the register.',
  })
  registerNameStored!: boolean;

  @ApiProperty({
    enum: REGISTER_STATES,
    description:
      'not-performed (also: no number, or no register in the Market), active, negative (not ' +
      'found or cancelled, sticky), unavailable, stale (an active result older than the maximum age).',
  })
  state!: RegisterState;

  @ApiProperty({
    type: [String],
    enum: REGISTER_MISMATCHES,
    description: 'Values that differed from the draft; only on an active result. Flags only.',
  })
  mismatches!: readonly string[];

  @ApiProperty({ type: String, nullable: true, description: 'ISO instant of the latest answer.' })
  checkedAt!: string | null;

  @ApiProperty({ type: String, enum: REGISTER_CHECKERS, nullable: true })
  checkedBy!: string | null;

  @ApiProperty({ description: 'A definite negative closes the submission.' })
  blocksSubmit!: boolean;

  @ApiProperty({
    description:
      'Approval is blocked on this state until a successful lookup or a recorded manual check.',
  })
  blocksApproval!: boolean;
}

/** The registered name was deleted. */
export class RegisterNameRemovedBody {
  @ApiProperty({ description: 'The waiting application held the name and was withdrawn.' })
  submissionWithdrawn!: boolean;
}

/** What the register answered to a reviewer who asked again, and where the number stands now. */
export class RegisterRelookupBody {
  @ApiProperty({
    enum: REGISTER_OUTCOMES,
    description:
      'The answer of this lookup. "unavailable": the register could not be reached, and an ' +
      'earlier answer stays as it was.',
  })
  answer!: RegisterOutcome;

  @ApiProperty({ enum: REGISTER_STATES, description: 'The register state of the number now.' })
  state!: RegisterState;
}
