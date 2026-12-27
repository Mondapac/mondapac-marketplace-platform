import { ApiProperty } from '@nestjs/swagger';
import { lastChangedBody } from '../../../platform/audit/change-trail';
import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import { CHANGE_REASON_MAX, CHANGE_REASON_MIN } from '../../../platform/text/change-reason';
import type {
  AutomaticMailsView,
  AutomaticMailTimesView,
} from '../application/use-cases/view-automatic-mails.use-case';
import {
  AUTOMATIC_MAIL_BOUNDS,
  AUTOMATIC_MAILS,
  type AutomaticMail,
} from '../domain/automatic-mail';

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

const START =
  'In hours. welcome: after the customer agreed to marketing email. win-back: after the last paid ' +
  'order. coupon-ending: before the coupon ends.';
const STOP =
  'coupon-ending only, null for the others: closer to the end than this no email goes out.';

export class AutomaticMailTimesBody {
  @ApiProperty({ type: 'integer', description: START })
  startHours!: number;
  @ApiProperty({ type: 'integer', nullable: true, description: STOP })
  stopHours!: number | null;
  @ApiProperty({ description: '0 until the times are changed for the first time.' })
  version!: number;
  @ApiProperty({ type: String, nullable: true, description: 'Why they were changed last.' })
  reason!: string | null;
  @ApiProperty({ type: LastChangedDto, nullable: true })
  lastChanged!: LastChangedDto | null;
}

/** With the least and the most an admin may set, in hours. */
export class AutomaticMailOwnTimesBody extends AutomaticMailTimesBody {
  @ApiProperty({ type: 'integer' })
  minHours!: number;
  @ApiProperty({ type: 'integer' })
  maxHours!: number;
}

export class ChangeAutomaticMailTimesRequest {
  @ApiProperty({ type: 'integer', description: `${START} win-back: whole days.` })
  startHours!: number;
  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: `${STOP} 24 or more under startHours.`,
  })
  stopHours!: number | null;
  @ApiProperty({ minLength: CHANGE_REASON_MIN, maxLength: CHANGE_REASON_MAX })
  reason!: string;
  @ApiProperty({ description: 'The version of the times the caller last read.' })
  expectedVersion!: number;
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
  @ApiProperty({ type: AutomaticMailOwnTimesBody })
  times!: AutomaticMailOwnTimesBody;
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

export const automaticMailTimesBody = (view: AutomaticMailTimesView): AutomaticMailTimesBody => ({
  startHours: view.startHours,
  stopHours: view.stopHours,
  version: view.version,
  reason: view.reason,
  lastChanged: lastChangedBody(view.lastChanged),
});

export const automaticMailsBody = (view: AutomaticMailsView): AutomaticMailsBody => ({
  ...view,
  messages: view.messages.map(({ message, isOn, version, lastChanged, times, counts }) => ({
    message,
    isOn,
    version,
    lastChanged: lastChangedBody(lastChanged),
    times: {
      ...automaticMailTimesBody(times),
      minHours: AUTOMATIC_MAIL_BOUNDS[message].minHours,
      maxHours: AUTOMATIC_MAIL_BOUNDS[message].maxHours,
    },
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
