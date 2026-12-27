import { ApiProperty } from '@nestjs/swagger';
import { MAIL_BLOCK_REASONS, type MailBlockReason } from '../../../platform/mail/mail-blocks';
import type { MailBlockView } from '../application/use-cases/find-mail-block.use-case';
import type { EmailSendingTestOutcome } from '../application/use-cases/test-email-sending.use-case';

const OUTCOMES = [
  'sent',
  'not-set-up',
  'refused',
  'blocked',
  'not-reached',
  'unknown',
] as const satisfies readonly EmailSendingTestOutcome[];

export class EmailSendingTestedBody {
  @ApiProperty({
    enum: OUTCOMES,
    description:
      'sent: Amazon accepted it. not-set-up: the key, the sender domain or the Amazon account does not allow it yet. blocked: your own address bounced before. unknown: Amazon did not answer in time, so it may still arrive.',
  })
  outcome!: EmailSendingTestOutcome;
}

export class MailBlockRequest {
  @ApiProperty({ format: 'email' })
  address!: string;
}

export class MailBlockItemBody {
  @ApiProperty({
    enum: MAIL_BLOCK_REASONS,
    description:
      'bounce: no mail for 180 days after the last bounce, and for 24 hours the codes and links somebody waits for. complaint: no marketing, cart reminders and review requests; other mail still goes.',
  })
  reason!: MailBlockReason;
  @ApiProperty({ format: 'date-time' })
  lastEventAt!: string;
}

export class MailBlockBody {
  @ApiProperty({ type: [MailBlockItemBody], description: 'Empty: nothing stands against it.' })
  blocks!: readonly MailBlockItemBody[];
}

export class MailBlockReleasedBody {
  @ApiProperty()
  released!: boolean;
}

export const mailBlockBody = ({ blocks }: MailBlockView): MailBlockBody => ({
  blocks: blocks.map(({ reason, lastEventAt }) => ({
    reason,
    lastEventAt: lastEventAt.toString(),
  })),
});
