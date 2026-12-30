import { ApiProperty } from '@nestjs/swagger';
import { DRAFT_PARTS, SELLER_FILE_ORIGINS } from '../domain/seller-file';
import { SELLER_STATUSES } from '../domain/seller-status';
import { OnboardingStepBody } from './my-file.dto';

class DraftProgressOwnerBody {
  @ApiProperty({ type: String, nullable: true }) displayName!: string | null;
  @ApiProperty({ description: 'The sign-in address masked (s***@g***.com), never in clear.' })
  email!: string;
}

/** How often the seller of an unfinished application was reminded by email. */
export class ApplicationRemindersBody {
  @ApiProperty({ description: 'How many went out, 1 to 3, by hand or by themselves.' })
  sentCount!: number;
  @ApiProperty({ description: 'ISO instant.' }) lastSentAt!: string;
  @ApiProperty({ description: 'The seller asked for no more.' }) stopped!: boolean;
}

/** The answer of `POST sellers/admin/{sellerId}/reminder`. */
export class ApplicationReminderSentBody {
  @ApiProperty({ description: 'How many went out for this application now, 1 to 3.' })
  sentCount!: number;
  @ApiProperty({ description: 'ISO instant.' }) lastSentAt!: string;
}

/** Where a seller with no submission stands (admin seller page). No business detail in clear. */
export class DraftProgressBody {
  @ApiProperty({ description: 'The seller id (UUID).' }) sellerId!: string;
  @ApiProperty({ enum: SELLER_STATUSES }) status!: string;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'Whether a rejected seller may apply again; null for any other seller.',
  })
  mayApplyAgain!: boolean | null;
  @ApiProperty({ type: String, nullable: true }) storeName!: string | null;
  @ApiProperty({ type: String, nullable: true }) slug!: string | null;
  @ApiProperty({ enum: SELLER_FILE_ORIGINS }) origin!: string;

  @ApiProperty({
    type: DraftProgressOwnerBody,
    nullable: true,
    description: 'The Seller Owner; null while an owner invitation is not accepted yet.',
  })
  owner!: DraftProgressOwnerBody | null;

  @ApiProperty({ type: String, nullable: true }) serviceAreaCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) serviceAreaName!: string | null;
  @ApiProperty({ type: Boolean, nullable: true }) outsideServiceArea!: boolean | null;
  @ApiProperty({ type: String, nullable: true, description: 'IANA zone.' })
  timezone!: string | null;

  @ApiProperty({ type: [String], enum: DRAFT_PARTS, description: 'Missing parts, form order.' })
  missing!: readonly string[];

  @ApiProperty({ type: () => [OnboardingStepBody] })
  steps!: readonly OnboardingStepBody[];

  @ApiProperty({ description: 'A submission is waiting: read the review page instead.' })
  submitted!: boolean;

  @ApiProperty({
    type: ApplicationRemindersBody,
    nullable: true,
    description: 'The reminders of the unfinished application; null while none went out.',
  })
  reminders!: ApplicationRemindersBody | null;

  @ApiProperty({ description: 'ISO instant.' }) createdAt!: string;
  @ApiProperty({ description: 'ISO instant.' }) lastChangedAt!: string;
}
