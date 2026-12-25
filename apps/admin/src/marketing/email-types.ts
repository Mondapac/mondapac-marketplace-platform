import type { ApiFailure } from '../api/client.ts';
import { campaignPath } from './types.ts';

// The emails of a campaign as the API answers them (marketing plan PR 5.3), and its phone
// notifications, which are the same but for their texts (PR 5.5): numbers and texts, never who gets one.

/** The limits of the API. */
export const MAX_EMAILS = 20;
export const MAX_SUBJECT = 80;
export const MAX_HEADING = 80;
export const MAX_PARAGRAPH = 500;
export const MAX_PARAGRAPHS = 4;
export const MAX_BUTTON = 30;
export const MAX_PUSH_TITLE = 50;
export const MAX_PUSH_BODY = 120;

/** How it reaches the customer. It never changes once a draft is saved. */
export type EmailChannel = 'email' | 'push';
/** The kinds of mail a customer agrees to that a campaign may send. */
export const EMAIL_KINDS = ['offers', 'news'] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];
export type EmailStatus =
  'DRAFT' | 'AWAITING_APPROVAL' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'STOPPED';
export type EmailHalt =
  | 'stopped-by-admin'
  | 'campaign-changed'
  | 'link-changed'
  | 'group-changed'
  | 'mode-changed'
  | 'audience-grew'
  | 'time-over';
export type EmailBlocker =
  | 'switched-off'
  | 'sender-unconfigured'
  | 'campaign-not-planned'
  | 'link-off'
  | 'not-counted'
  | 'no-recipients'
  | 'no-sample';

export interface EmailTexts {
  readonly subject: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly button: string;
}

/** What became of the emails, in numbers; never who got one. */
export interface EmailRecipients {
  readonly sent: number;
  readonly heldOut: number;
  readonly weeklyLimit: number;
  readonly noConsent: number;
  readonly noAddress: number;
  readonly failed: number;
  readonly uncertain: number;
}

/** What a phone shows, one line each. */
export interface PushTexts {
  readonly title: string;
  readonly body: string;
}
export const isPushTexts = (texts: EmailTexts | PushTexts): texts is PushTexts => 'title' in texts;

export interface CampaignEmail {
  readonly id: string;
  readonly channel: EmailChannel;
  readonly kind: EmailKind;
  /** By language; the first language of the Market is always there. */
  readonly texts: Readonly<Record<string, EmailTexts | PushTexts>>;
  readonly linkId: string;
  /** Null: everybody who agreed to the kind. */
  readonly groupId: string | null;
  readonly status: EmailStatus;
  readonly version: number;
  /** Null while it is not counted. */
  readonly audience: number | null;
  readonly sampleAt: string | null;
  readonly sendAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly halt: EmailHalt | null;
  readonly recipients: EmailRecipients;
  /** What a draft still needs before it is scheduled, and a waiting one before a yes. */
  readonly blockers: readonly EmailBlocker[];
  /** The signed-in admin may be its second person. */
  readonly approvable: boolean;
}

/** A count that is there but not enough is too old; without one the job is still counting. */
export const blockerWords = (
  { audience }: Pick<CampaignEmail, 'audience'>,
  blocker: EmailBlocker,
): EmailBlocker | 'count-old' =>
  blocker === 'not-counted' && audience !== null ? 'count-old' : blocker;

export type SendingMode = 'off' | 'test' | 'live';
/** The mode of a channel. */
export const modeOf = (
  { mode, pushMode }: Pick<CampaignEmails, 'mode' | 'pushMode'>,
  channel: EmailChannel,
): SendingMode => (channel === 'push' ? pushMode : mode);

export interface CampaignEmails {
  /** `off`: drafts only. `test`: only the test accounts of the staff get one. */
  readonly mode: SendingMode;
  /** The same for phone notifications. */
  readonly pushMode: SendingMode;
  readonly languages: readonly string[];
  /** Above this many customers a second admin approves. */
  readonly approvalAbove: number | null;
  /** The part of the customers who get nothing, to compare with, in hundredths of a percent. */
  readonly holdOutBps: number;
  readonly linkCounting: boolean;
  readonly emails: readonly CampaignEmail[];
}

export const campaignEmailsPath = (campaignId: string) => `${campaignPath(campaignId)}/emails`;
export const emailPath = (id: string) => `marketing/admin/campaign-emails/${id}`;
/** The code for scheduling and approving is for one version of one email. */
export const sendProof = ({ id, version }: Pick<CampaignEmail, 'id' | 'version'>) => ({
  actionKey: 'marketing.campaign-email.send',
  subject: `${id}:${version}`,
});

/** The fields of the email form, and where the API may find something in them. */
export type EmailField =
  'subject' | 'heading' | 'text' | 'button' | 'title' | 'body' | 'linkId' | 'groupId';
export interface FieldProblem {
  /** Null for the link and the group, which are the same in every language. */
  readonly language: string | null;
  readonly field: EmailField;
  readonly code: string;
  /** Which paragraph of the text, from 1. */
  readonly paragraph: number | null;
}

const TEXT_CODES = ['required', 'too-long', 'characters', 'address', 'layout', 'end-mark', 'count'];

/** What the API refused, by field; null when a problem is of no field of the form. */
export function fieldProblemsOf(failure: ApiFailure): readonly FieldProblem[] | null {
  const fields = failure.details?.fields ?? [];
  const found = fields.flatMap(({ path, code }): readonly FieldProblem[] => {
    if (path === 'linkId' || path === 'groupId') {
      return [{ language: null, field: path, code: 'gone', paragraph: null }];
    }
    const [, language, field, place] = /^texts\.([^.]+)\.(\w+)(?:\.(\d))?$/u.exec(path ?? '') ?? [];
    if (language === undefined || field === undefined) return [];
    const known = code !== undefined && TEXT_CODES.includes(code) ? code : 'other';
    if (field === 'paragraphs') {
      const paragraph = place === undefined ? null : Number(place) + 1;
      return [{ language, field: 'text', code: known, paragraph }];
    }
    return field === 'subject' ||
      field === 'heading' ||
      field === 'button' ||
      field === 'title' ||
      field === 'body'
      ? [{ language, field, code: known, paragraph: null }]
      : [];
  });
  return found.length === 0 || found.length < fields.length ? null : found;
}

/** Each line of the field is a paragraph; empty lines only part them for the eye. */
export const paragraphsOf = (text: string): readonly string[] =>
  text
    .split(/\n+/u)
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** How the panel words a refused command: one message id per answer of the API. */
export type EmailProblem =
  | 'network'
  | 'denied'
  | 'changed'
  | 'too-many'
  | 'not-ready'
  | 'second-person'
  | 'too-many-samples'
  | 'sample-no-address'
  | 'sample-not-sent'
  | 'past'
  | 'after-campaign'
  | 'quiet-hours'
  | 'time'
  | 'generic';

const BY_CODE: Readonly<Record<string, EmailProblem>> = {
  network: 'network',
  'marketing.changed': 'changed',
  'marketing.invalid-state': 'changed',
  'marketing.not-found': 'changed',
  'marketing.email-not-ready': 'not-ready',
  'marketing.second-person-needed': 'second-person',
  'marketing.too-many-samples': 'too-many-samples',
  'marketing.sample-no-address': 'sample-no-address',
  'marketing.sample-not-sent': 'sample-not-sent',
};

export function emailProblemOf(failure: ApiFailure): EmailProblem {
  const field = failure.details?.fields?.[0];
  if (field?.path === 'sendAt') {
    return field.code === 'past' || field.code === 'after-campaign' || field.code === 'quiet-hours'
      ? field.code
      : 'time';
  }
  if (field?.code === 'too-many') return 'too-many';
  return BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');
}
/** What the page shows is old: the dialog offers a new reading instead of its action. */
export const isStale = (problem: EmailProblem | null): boolean =>
  problem === 'changed' || problem === 'not-ready' || problem === 'second-person';
