import { ApiProperty } from '@nestjs/swagger';
import { lastChangedBody } from '../../../platform/audit/change-trail';
import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import type { AutomaticMailsView } from '../application/use-cases/view-automatic-mails.use-case';
import { AUTOMATIC_MAILS, type AutomaticMail } from '../domain/automatic-mail';

// Bodies of the automatic email routes (marketing plan PR 5.4). Numbers only: no route says who
// was sent an email.

export class AutomaticMailCountsBody {
  @ApiProperty({ description: 'The mail provider took them.' })
  sent!: number;
  @ApiProperty({ description: 'Customers kept without the email, to compare with.' })
  heldOut!: number;
  @ApiProperty({
    description: 'Customers who already had the most marketing messages the rule in force allows.',
  })
  weeklyLimit!: number;
  @ApiProperty({ description: 'The consent was withdrawn just before the send.' })
  noConsent!: number;
  @ApiProperty()
  noAddress!: number;
  @ApiProperty({ description: 'Refused by the mail provider.' })
  failed!: number;
  @ApiProperty({ description: 'The provider gave no answer: these may or may not have left.' })
  uncertain!: number;
}

export class AutomaticMailBody {
  @ApiProperty({ enum: AUTOMATIC_MAILS })
  message!: AutomaticMail;
  @ApiProperty()
  isOn!: boolean;
  @ApiProperty({ description: '0 until it is switched for the first time, then 1, 2, ...' })
  version!: number;
  @ApiProperty({ type: LastChangedDto, nullable: true })
  lastChanged!: LastChangedDto | null;
  @ApiProperty({ type: AutomaticMailCountsBody })
  counts!: AutomaticMailCountsBody;
}

export class AutomaticMailsBody {
  @ApiProperty({
    enum: ['off', 'test', 'live'],
    description:
      'The setting of the Market, not of this page. off: nothing is sent. test: to test accounts only.',
  })
  mode!: 'off' | 'test' | 'live';
  @ApiProperty({
    description:
      'False while the business name, number and address or the contact address are missing: all ' +
      'marketing email is held then.',
  })
  senderReady!: boolean;
  @ApiProperty({
    description:
      'The share of customers left out of each email, others for each one, in basis points.',
  })
  holdOutBps!: number;
  @ApiProperty({ description: 'The counts cover this many days, up to now.' })
  days!: number;
  @ApiProperty({ type: [AutomaticMailBody] })
  messages!: AutomaticMailBody[];
}

export class SwitchAutomaticMailRequest {
  @ApiProperty()
  isOn!: boolean;
  @ApiProperty({ description: 'The version the caller last read (0 if it was never switched).' })
  expectedVersion!: number;
}

export class AutomaticMailSwitchBody {
  @ApiProperty()
  isOn!: boolean;
  @ApiProperty()
  version!: number;
}

export const automaticMailsBody = (view: AutomaticMailsView): AutomaticMailsBody => ({
  ...view,
  messages: view.messages.map(({ message, isOn, version, lastChanged, counts }) => ({
    message,
    isOn,
    version,
    lastChanged: lastChangedBody(lastChanged),
    counts: {
      sent: counts.sent ?? 0,
      heldOut: counts['held-out'] ?? 0,
      weeklyLimit: counts['weekly-limit'] ?? 0,
      noConsent: counts['no-consent'] ?? 0,
      noAddress: counts['no-address'] ?? 0,
      failed: counts.failed ?? 0,
      uncertain: counts.taken ?? 0,
    },
  })),
});
