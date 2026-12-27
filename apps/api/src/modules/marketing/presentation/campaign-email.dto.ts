import {
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
  type ApiPropertyOptions,
} from '@nestjs/swagger';
import type {
  CampaignEmailsView,
  CampaignEmailView,
} from '../application/use-cases/view-campaign-emails.use-case';
import {
  CAMPAIGN_EMAIL_CHANNELS,
  CAMPAIGN_EMAIL_HALTS,
  CAMPAIGN_EMAIL_KINDS,
  CAMPAIGN_EMAIL_STATUSES,
  EMAIL_BLOCKERS,
  MAX_EMAIL_BUTTON,
  MAX_EMAIL_HEADING,
  MAX_EMAIL_PARAGRAPH,
  MAX_EMAIL_PARAGRAPHS,
  MAX_EMAIL_SUBJECT,
  MAX_PUSH_BODY,
  MAX_PUSH_TITLE,
  type CampaignEmailRecord,
} from '../domain/campaign-email';

// Bodies of the campaign email routes (marketing plan PR 5.3). Numbers and texts only: never an
// account id of a customer, never an address.

const VERSION = 'The version it was read at.';

export class EmailTextsBody {
  @ApiProperty({ maxLength: MAX_EMAIL_SUBJECT }) subject!: string;
  @ApiProperty({ maxLength: MAX_EMAIL_HEADING, description: 'Without a mark at its end.' })
  heading!: string;
  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: MAX_EMAIL_PARAGRAPHS,
    description: `Plain text of at most ${MAX_EMAIL_PARAGRAPH} characters each, no address of any kind.`,
  })
  paragraphs!: string[];
  @ApiProperty({ maxLength: MAX_EMAIL_BUTTON }) button!: string;
}

export class PushTextsBody {
  @ApiProperty({ maxLength: MAX_PUSH_TITLE, description: 'One line, no address of any kind.' })
  title!: string;
  @ApiProperty({ maxLength: MAX_PUSH_BODY, description: 'One line, no address of any kind.' })
  body!: string;
}

const TEXTS: ApiPropertyOptions = {
  type: 'object',
  additionalProperties: {
    oneOf: [{ $ref: getSchemaPath(EmailTextsBody) }, { $ref: getSchemaPath(PushTextsBody) }],
  },
  description:
    'By language; the default language of the Market is required. An email has subject, heading, paragraphs and button; a phone notification has title and body.',
};

export class CampaignEmailRequest {
  @ApiPropertyOptional({
    enum: CAMPAIGN_EMAIL_CHANNELS,
    default: 'email',
    description: 'push: a notification on the devices of customers. It cannot be changed later.',
  })
  channel?: string;
  @ApiProperty({
    enum: CAMPAIGN_EMAIL_KINDS,
    description: 'The kind of mail the customers agreed to.',
  })
  kind!: string;
  @ApiProperty(TEXTS) texts!: Record<string, EmailTextsBody | PushTextsBody>;
  @ApiProperty({ format: 'uuid', description: 'The link of the campaign its button opens.' })
  linkId!: string;
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'Only this customer group; null is everybody who agreed.',
  })
  groupId!: string | null;
}

export class CampaignEmailEditRequest extends CampaignEmailRequest {
  @ApiProperty({ description: VERSION }) expectedVersion!: number;
}

export class CampaignEmailVersionRequest {
  @ApiProperty({ description: VERSION }) expectedVersion!: number;
}

export class CampaignEmailScheduleRequest extends CampaignEmailVersionRequest {
  @ApiProperty({
    format: 'date-time',
    description: 'In the future, before the campaign ends, outside the quiet hours.',
  })
  sendAt!: string;
}

export class CampaignEmailIdBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

export class CampaignEmailBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) campaignId!: string;
  @ApiProperty({ enum: CAMPAIGN_EMAIL_CHANNELS }) channel!: string;
  @ApiProperty({ enum: CAMPAIGN_EMAIL_KINDS }) kind!: string;
  @ApiProperty(TEXTS) texts!: Record<string, EmailTextsBody | PushTextsBody>;
  @ApiProperty({ format: 'uuid' }) linkId!: string;
  @ApiProperty({ format: 'uuid', type: String, nullable: true }) groupId!: string | null;
  @ApiProperty({ enum: CAMPAIGN_EMAIL_STATUSES }) status!: string;
  @ApiProperty() version!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'How many customers it was counted to go to; null while that is not known.',
  })
  audience!: number | null;
  @ApiProperty({ format: 'date-time', type: String, nullable: true }) countedAt!: string | null;
  @ApiProperty({
    format: 'date-time',
    type: String,
    nullable: true,
    description: 'When a sample of the content as it is now was sent.',
  })
  sampleAt!: string | null;
  @ApiProperty({ format: 'date-time', type: String, nullable: true }) sendAt!: string | null;
  @ApiProperty({
    format: 'date-time',
    type: String,
    nullable: true,
    description: 'When an unfinished send ends.',
  })
  sendBy!: string | null;
  @ApiProperty({ format: 'date-time', type: String, nullable: true }) startedAt!: string | null;
  @ApiProperty({ format: 'date-time', type: String, nullable: true }) finishedAt!: string | null;
  @ApiProperty({
    enum: CAMPAIGN_EMAIL_HALTS,
    type: String,
    nullable: true,
    description: 'Why it went back to a draft, waits again or ended early.',
  })
  halt!: string | null;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class CampaignEmailRecipientsBody {
  @ApiProperty() sent!: number;
  @ApiProperty({ description: 'Got nothing on purpose, to compare with.' }) heldOut!: number;
  @ApiProperty({ description: 'Already had the most marketing messages the rule in force allows.' })
  weeklyLimit!: number;
  @ApiProperty({ description: 'Withdrew the consent before their turn.' }) noConsent!: number;
  @ApiProperty({ description: 'No confirmed address; for a notification, no device left.' })
  noAddress!: number;
  @ApiProperty() failed!: number;
  @ApiProperty({ description: 'May have got it; not tried again.' }) uncertain!: number;
}

export class CampaignEmailRowBody extends CampaignEmailBody {
  @ApiProperty() recipients!: CampaignEmailRecipientsBody;
  @ApiProperty({
    enum: EMAIL_BLOCKERS,
    isArray: true,
    description: 'What a draft still needs before it is scheduled, a waiting one before a yes.',
  })
  blockers!: string[];
  @ApiProperty({ description: 'The caller may be its second person.' }) approvable!: boolean;
}

export class CampaignEmailsBody {
  @ApiProperty({
    enum: ['off', 'test', 'live'],
    description: 'off: drafts only. test: counts and mails the staff test accounts only.',
  })
  mode!: string;
  @ApiProperty({ enum: ['off', 'test', 'live'], description: 'The same for phone notifications.' })
  pushMode!: string;
  @ApiProperty({ type: [String], description: 'Languages of the texts, the default first.' })
  languages!: string[];
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'More recipients than this need a second admin.',
  })
  approvalAbove!: number | null;
  @ApiProperty({ description: 'The part that gets nothing, in basis points.' })
  holdOutBps!: number;
  @ApiProperty({ description: 'False: opens of the link and its orders are not counted.' })
  linkCounting!: boolean;
  @ApiProperty({ type: [CampaignEmailRowBody] }) emails!: CampaignEmailRowBody[];
}

const textsBody = (email: CampaignEmailRecord): CampaignEmailBody['texts'] =>
  email.channel === 'push'
    ? Object.fromEntries(
        Object.entries(email.texts).map(([language, { title, body }]) => [
          language,
          { title, body },
        ]),
      )
    : Object.fromEntries(
        Object.entries(email.texts).map(([language, texts]) => [
          language,
          {
            subject: texts.subject,
            heading: texts.heading,
            paragraphs: [...texts.paragraphs],
            button: texts.button,
          },
        ]),
      );

export const campaignEmailBody = (email: CampaignEmailRecord): CampaignEmailBody => {
  const { count, sample, contentVersion } = email;
  const counted = count?.contentVersion === contentVersion ? count : null;
  const tested = sample?.contentVersion === contentVersion ? sample : null;
  return {
    id: email.id,
    campaignId: email.campaignId,
    channel: email.channel,
    kind: email.kind,
    texts: textsBody(email),
    linkId: email.linkId,
    groupId: email.groupId,
    status: email.status,
    version: email.version,
    audience: counted?.audience ?? null,
    countedAt: counted?.at.toString() ?? null,
    sampleAt: tested?.at.toString() ?? null,
    sendAt: email.sendAt?.toString() ?? null,
    sendBy: email.sendBy?.toString() ?? null,
    startedAt: email.startedAt?.toString() ?? null,
    finishedAt: email.finishedAt?.toString() ?? null,
    halt: email.halt,
    updatedAt: email.updatedAt.toString(),
  };
};

const rowBody = ({
  email,
  recipients,
  blockers,
  approvable,
}: CampaignEmailView): CampaignEmailRowBody => ({
  ...campaignEmailBody(email),
  recipients: {
    sent: recipients.SENT,
    heldOut: recipients.HELD_OUT,
    weeklyLimit: recipients.WEEKLY_LIMIT,
    noConsent: recipients.NO_CONSENT,
    noAddress: recipients.NO_ADDRESS,
    failed: recipients.FAILED,
    uncertain: recipients.TAKEN,
  },
  blockers: [...blockers],
  approvable,
});

export const campaignEmailsBody = (view: CampaignEmailsView): CampaignEmailsBody => ({
  mode: view.mode,
  pushMode: view.pushMode,
  languages: [...view.languages],
  approvalAbove: view.approvalAbove,
  holdOutBps: view.holdOutBps,
  linkCounting: view.linkCounting,
  emails: view.emails.map(rowBody),
});
