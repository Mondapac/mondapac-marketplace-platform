import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { instantOf, type CampaignRecord, type FieldIssue } from './campaign';

// The email of a campaign (marketing plan PR 5.3; docs/modules/marketing/campaign-emails.md), and
// since PR 5.5 its phone notification, which is the same but for its texts and its channel: its
// texts per language, who gets it, when it goes, and the rules that decide whether it may. Pure:
// the Market's numbers, the languages and the time come in. Sending itself is notifications' work.

/** How it reaches a customer: a mail, or a notification on the devices they turned it on for. */
export const CAMPAIGN_EMAIL_CHANNELS = ['email', 'push'] as const;
export type CampaignEmailChannel = (typeof CAMPAIGN_EMAIL_CHANNELS)[number];

/** The kinds of marketing mail a campaign may send; the customer agrees to each on its own. */
export const CAMPAIGN_EMAIL_KINDS = ['offers', 'news'] as const;
export type CampaignEmailKind = (typeof CAMPAIGN_EMAIL_KINDS)[number];

export const CAMPAIGN_EMAIL_STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'AWAITING_APPROVAL',
  'SENDING',
  'SENT',
  'STOPPED',
] as const;
export type CampaignEmailStatus = (typeof CAMPAIGN_EMAIL_STATUSES)[number];

/** Why an email went back to a draft, waits for a second person again, or ended early. */
export const CAMPAIGN_EMAIL_HALTS = [
  'stopped-by-admin',
  'campaign-changed',
  'link-changed',
  'group-changed',
  'mode-changed',
  'audience-grew',
  'time-over',
] as const;
export type CampaignEmailHalt = (typeof CAMPAIGN_EMAIL_HALTS)[number];

/** What became of one recipient. TAKEN is a send whose end is not known; it is never repeated. */
export const RECIPIENT_STATES = [
  'TAKEN',
  'SENT',
  'HELD_OUT',
  'WEEKLY_LIMIT',
  'NO_CONSENT',
  'NO_ADDRESS',
  'FAILED',
] as const;
export type RecipientState = (typeof RECIPIENT_STATES)[number];
export type RecipientCounts = Readonly<Record<RecipientState, number>>;

export const noRecipients = (): Record<RecipientState, number> => ({
  TAKEN: 0,
  SENT: 0,
  HELD_OUT: 0,
  WEEKLY_LIMIT: 0,
  NO_CONSENT: 0,
  NO_ADDRESS: 0,
  FAILED: 0,
});
export const totalOf = (counts: RecipientCounts): number =>
  RECIPIENT_STATES.reduce((sum, state) => sum + counts[state], 0);

export const MAX_EMAILS_PER_CAMPAIGN = 20;
export const MAX_EMAIL_SUBJECT = 80;
export const MAX_EMAIL_HEADING = 80;
export const MAX_EMAIL_PARAGRAPH = 500;
export const MAX_EMAIL_PARAGRAPHS = 4;
export const MAX_EMAIL_BUTTON = 30;
/** What a closed notification shows of itself on common phones, with some room. */
export const MAX_PUSH_TITLE = 50;
export const MAX_PUSH_BODY = 120;
/** An email that could not go to everybody by then ends; an offer is not mailed days late. */
export const MAX_SENDING_HOURS = 72;
/** A count older than this is taken again before the email is scheduled. */
export const COUNT_VALID_HOURS = 24;
/** Emails without a second person within this many days count together against the limit. */
export const APPROVAL_WINDOW_DAYS = 7;
/** How long after the end of a send its recipients are kept. */
export const RECIPIENT_RETENTION_DAYS = 90;

/** One email in one language: plain text, no address and no link of its own. */
export interface EmailTexts {
  readonly subject: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly button: string;
}

/** One notification in one language: plain text on one line each. A tap opens the link. */
export interface PushTexts {
  readonly title: string;
  readonly body: string;
}

interface CommonTerms {
  readonly kind: CampaignEmailKind;
  /** The campaign's link the button, or a tap on the notification, opens. */
  readonly linkId: Id<'CampaignLink'>;
  /** Only customers of this group; null is everybody who agreed to the kind. */
  readonly groupId: Id<'CustomerGroup'> | null;
}

/** The texts by language; the Market's default language is always there. */
export interface MailTerms {
  readonly channel: 'email';
  readonly texts: Readonly<Record<string, EmailTexts>>;
}
export interface PushTerms {
  readonly channel: 'push';
  readonly texts: Readonly<Record<string, PushTexts>>;
}

/**
 * What the admin writes. Every change of it needs a new count, sample and approval. The channel
 * never changes: who agreed to it, and what a text may be, hang on it.
 */
export type CampaignEmailTerms = CommonTerms & (MailTerms | PushTerms);

/** Who a count was made of: the staff test accounts, or every customer who agreed. */
export type CountedMode = 'test' | 'live';
/** While campaign emails are off, a draft is counted as it would be when they go on. */
export const countedModeOf = (mode: 'off' | 'test' | 'live'): CountedMode =>
  mode === 'test' ? 'test' : 'live';

/** How many customers would get it, for one content version. */
export interface EmailCount {
  readonly mode: CountedMode;
  readonly contentVersion: number;
  readonly audience: number;
  /** The group's version when it was counted; null without a group, or when it is gone. */
  readonly groupVersion: number | null;
  readonly at: Temporal.Instant;
}

/** The sample an admin got, for one content version and the page its button opened then. */
export interface EmailSample {
  readonly contentVersion: number;
  readonly linkPath: string;
  readonly at: Temporal.Instant;
}

interface CampaignEmailState {
  readonly id: Id<'CampaignEmail'>;
  readonly campaignId: Id<'Campaign'>;
  readonly status: CampaignEmailStatus;
  /** Optimistic lock: every decision of a person and every change of state adds one. */
  readonly version: number;
  /** Rises with the terms alone. */
  readonly contentVersion: number;
  readonly count: EmailCount | null;
  readonly sample: EmailSample | null;
  readonly sendAt: Temporal.Instant | null;
  /** When an unfinished send ends. */
  readonly sendBy: Temporal.Instant | null;
  /** The most recipients it may reach before a second person looks at it (again). */
  readonly audienceLimit: number | null;
  readonly lastEditedByAccountId: Id<'Account'>;
  readonly scheduledByAccountId: Id<'Account'> | null;
  readonly approvedByAccountId: Id<'Account'> | null;
  readonly startedAt: Temporal.Instant | null;
  readonly finishedAt: Temporal.Instant | null;
  readonly halt: CampaignEmailHalt | null;
  /** The last account the send has dealt with. */
  readonly cursor: Id<'Account'> | null;
  readonly progressAt: Temporal.Instant | null;
  /** The final counts, written once after the end; until then the rows are counted. */
  readonly results: RecipientCounts | null;
  /** When the job has something to do for it: count, send, end or clear up. */
  readonly nextWorkAt: Temporal.Instant | null;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export type CampaignEmailRecord = CampaignEmailTerms & CampaignEmailState;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (text: string): number => Array.from(text).length;

/** Every control or invisible character but the joiners that Persian and Arabic words need. */
const HIDDEN = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** An address of any kind: the only link of the email is its button. */
const ADDRESS = /:\/\/|www\.|\S@\S|[^\s.]\.\p{L}[\p{L}\p{M}]+|\b\d{1,3}(?:\.\d{1,3}){3}\b/iu;
/** The dots of other scripts and widths make addresses too, and what is not seen hides none. */
const holdsAddress = (text: string): boolean =>
  ADDRESS.test(
    text
      .normalize('NFKC')
      .replaceAll('\u3002', '.')
      .replaceAll(/[\u200c\u200d]|\p{Variation_Selector}/gu, ''),
  );

function textOf(raw: unknown, max: number, path: string, issues: FieldIssue[]): string {
  if (typeof raw !== 'string') {
    issues.push({ path, code: 'type' });
    return '';
  }
  const text = raw.trim();
  if (text === '') issues.push({ path, code: 'required' });
  else if (count(text) > max) issues.push({ path, code: 'too-long' });
  else if (HIDDEN.test(text)) issues.push({ path, code: 'characters' });
  else if (holdsAddress(text)) issues.push({ path, code: 'address' });
  return text;
}

function textsOf(raw: unknown, path: string, issues: FieldIssue[]): EmailTexts {
  const input = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) issues.push({ path, code: 'type' });
  const subject = textOf(input.subject, MAX_EMAIL_SUBJECT, `${path}.subject`, issues);
  const heading = textOf(input.heading, MAX_EMAIL_HEADING, `${path}.heading`, issues);
  // The mail layout takes a first line with an end mark for a sentence, not for the heading.
  if (/[.,:;!?]$/u.test(heading)) issues.push({ path: `${path}.heading`, code: 'end-mark' });
  const button = textOf(input.button, MAX_EMAIL_BUTTON, `${path}.button`, issues);
  if (button.includes(':')) issues.push({ path: `${path}.button`, code: 'characters' });
  const { paragraphs } = input;
  if (!Array.isArray(paragraphs)) {
    issues.push({ path: `${path}.paragraphs`, code: 'type' });
    return { subject, heading, paragraphs: [], button };
  }
  if (paragraphs.length < 1 || paragraphs.length > MAX_EMAIL_PARAGRAPHS) {
    issues.push({ path: `${path}.paragraphs`, code: 'count' });
    return { subject, heading, paragraphs: [], button };
  }
  return {
    subject,
    heading,
    paragraphs: paragraphs.map((paragraph: unknown, index) =>
      textOf(paragraph, MAX_EMAIL_PARAGRAPH, `${path}.paragraphs.${index}`, issues),
    ),
    button,
  };
}

function pushTextsOf(raw: unknown, path: string, issues: FieldIssue[]): PushTexts {
  const input = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) issues.push({ path, code: 'type' });
  return {
    title: textOf(input.title, MAX_PUSH_TITLE, `${path}.title`, issues),
    body: textOf(input.body, MAX_PUSH_BODY, `${path}.body`, issues),
  };
}

/** The texts of every language. `languages` are those they may be written in, the default first. */
function textsByLanguage<T>(
  raw: unknown,
  languages: readonly string[],
  one: (raw: unknown, path: string, issues: FieldIssue[]) => T,
  issues: FieldIssue[],
): Record<string, T> {
  const texts: Record<string, T> = {};
  if (!isRecord(raw)) {
    issues.push({ path: 'texts', code: 'type' });
    return texts;
  }
  const first = languages[0];
  if (first === undefined || !Object.hasOwn(raw, first)) {
    issues.push({ path: `texts.${first ?? 'default'}`, code: 'required' });
  }
  for (const [language, value] of Object.entries(raw)) {
    if (languages.includes(language)) texts[language] = one(value, `texts.${language}`, issues);
    else issues.push({ path: 'texts', code: 'language' });
  }
  return texts;
}

function idOf<T extends string>(raw: unknown): Id<T> | null {
  const id = typeof raw === 'string' ? parseId<T>(raw) : null;
  return id !== null && id.ok ? id.value : null;
}

/**
 * The terms of an email or a notification; without a channel it is an email. `languages` are those
 * texts may be written in, the default first.
 */
export function parseEmailTerms(
  raw: {
    readonly channel?: unknown;
    readonly kind?: unknown;
    readonly texts?: unknown;
    readonly linkId?: unknown;
    readonly groupId?: unknown;
  },
  languages: readonly string[],
): Result<CampaignEmailTerms, readonly FieldIssue[]> {
  const issues: FieldIssue[] = [];
  const channel =
    raw.channel === undefined
      ? 'email'
      : CAMPAIGN_EMAIL_CHANNELS.find((one) => one === raw.channel);
  if (channel === undefined) return err([{ path: 'channel', code: 'value' }]);
  const kind = CAMPAIGN_EMAIL_KINDS.find((one) => one === raw.kind);
  if (kind === undefined) issues.push({ path: 'kind', code: 'value' });
  const linkId = idOf<'CampaignLink'>(raw.linkId);
  if (linkId === null) issues.push({ path: 'linkId', code: 'required' });
  const groupId =
    raw.groupId === undefined || raw.groupId === null ? null : idOf<'CustomerGroup'>(raw.groupId);
  if (raw.groupId !== undefined && raw.groupId !== null && groupId === null) {
    issues.push({ path: 'groupId', code: 'value' });
  }
  const terms: MailTerms | PushTerms =
    channel === 'email'
      ? { channel, texts: textsByLanguage(raw.texts, languages, textsOf, issues) }
      : { channel, texts: textsByLanguage(raw.texts, languages, pushTextsOf, issues) };
  return issues.length > 0 || kind === undefined || linkId === null
    ? err(issues)
    : ok({ ...terms, kind, linkId, groupId });
}

const linesOf = (texts: EmailTexts | PushTexts): readonly unknown[] =>
  'title' in texts
    ? [texts.title, texts.body]
    : [texts.subject, texts.heading, texts.paragraphs, texts.button];

/** The same terms, whatever the order the languages came in. */
export function sameTerms(a: CampaignEmailTerms, b: CampaignEmailTerms): boolean {
  const flat = (terms: CampaignEmailTerms) =>
    JSON.stringify([
      terms.channel,
      terms.kind,
      terms.linkId,
      terms.groupId,
      Object.entries<EmailTexts | PushTexts>(terms.texts)
        .sort(([x], [y]) => (x < y ? -1 : 1))
        .map(([language, one]) => [language, linesOf(one)]),
    ]);
  return flat(a) === flat(b);
}

const reached = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(at, now) <= 0;

/** When the send of an email ends at the latest: with its campaign, or after three days. */
export function sendByOf(
  start: Temporal.Instant,
  campaign: Pick<CampaignRecord, 'endsAt'>,
): Temporal.Instant {
  const late = start.add({ hours: MAX_SENDING_HOURS });
  return Temporal.Instant.compare(late, campaign.endsAt) < 0 ? late : campaign.endsAt;
}

/** The instant a send was asked for: in the future and before the campaign ends. */
export function parseSendAt(
  raw: unknown,
  campaign: Pick<CampaignRecord, 'endsAt'>,
  now: Temporal.Instant,
): Result<Temporal.Instant, readonly FieldIssue[]> {
  const at = instantOf(raw);
  if (at === null) return err([{ path: 'sendAt', code: 'value' }]);
  if (reached(at, now)) return err([{ path: 'sendAt', code: 'past' }]);
  if (reached(campaign.endsAt, at)) return err([{ path: 'sendAt', code: 'after-campaign' }]);
  return ok(at);
}

/** Why an email cannot be scheduled yet; the panel says each in words. */
export const EMAIL_BLOCKERS = [
  'switched-off',
  'sender-unconfigured',
  'campaign-not-planned',
  'link-off',
  'not-counted',
  'no-recipients',
  'no-sample',
] as const;
export type EmailBlocker = (typeof EMAIL_BLOCKERS)[number];

export interface EmailSurroundings {
  /** The mode of its channel. */
  readonly mode: 'off' | 'test' | 'live';
  /**
   * Business details name the sender, and the mail can carry its unsubscribe link and contact; for a
   * notification: the server has its push key and the Market lets customers turn it on.
   */
  readonly senderReady: boolean;
  readonly campaign: Pick<CampaignRecord, 'status' | 'endsAt'>;
  readonly link: { readonly path: string; readonly active: boolean } | null;
  readonly now: Temporal.Instant;
}

/** Everything that must be true of an email before it is scheduled, and again at the approval. */
export function blockersOf(
  email: Pick<CampaignEmailRecord, 'contentVersion' | 'count' | 'sample'>,
  around: EmailSurroundings,
  /** At the approval the count may be old: the limit is on what is really sent. */
  countMayBeOld = false,
): readonly EmailBlocker[] {
  const { count: counted, sample, contentVersion } = email;
  const { campaign, link, now } = around;
  const blockers: EmailBlocker[] = [];
  if (around.mode === 'off') blockers.push('switched-off');
  if (!around.senderReady) blockers.push('sender-unconfigured');
  if (campaign.status !== 'PLANNED' || reached(campaign.endsAt, now)) {
    blockers.push('campaign-not-planned');
  }
  if (link === null || !link.active) blockers.push('link-off');
  if (
    counted === null ||
    counted.contentVersion !== contentVersion ||
    (around.mode !== 'off' && counted.mode !== countedModeOf(around.mode)) ||
    (!countMayBeOld && reached(counted.at.add({ hours: COUNT_VALID_HOURS }), now))
  ) {
    blockers.push('not-counted');
  } else if (counted.audience === 0) {
    blockers.push('no-recipients');
  }
  if (
    sample === null ||
    sample.contentVersion !== contentVersion ||
    (link !== null && sample.linkPath !== link.path)
  ) {
    blockers.push('no-sample');
  }
  return blockers;
}

/**
 * Whether an email needs a second person: when it, with the campaign emails of the days around it
 * that nobody approved, goes to more customers than the Market lets one person mail.
 */
export const needsApproval = (audience: number, others: number, approvalAbove: number): boolean =>
  audience + others > approvalAbove;

/** Room for customers who agree or join the group between the count and the send. */
const withRoom = (audience: number): number => audience + Math.max(Math.ceil(audience / 10), 50);

/** The most recipients an email may reach before a second person looks at it (again). */
export function audienceLimitOf(
  audience: number,
  approval: 'approved' | { readonly others: number; readonly approvalAbove: number },
): number {
  if (approval === 'approved') return withRoom(audience);
  return Math.min(withRoom(audience), Math.max(approval.approvalAbove - approval.others, 0));
}

/**
 * How many customers an email that nobody approved counts for against the limit of one person: all
 * it may still reach, not only those it was counted at; once it has ended, those it reached.
 */
export function unapprovedAudienceOf(
  email: Pick<CampaignEmailRecord, 'count' | 'audienceLimit' | 'results'>,
): number {
  if (email.results !== null) return totalOf(email.results);
  return Math.max(email.count?.audience ?? 0, email.audienceLimit ?? 0);
}

/** Whether this admin may be the second person: not who wrote it last, nor who scheduled it. */
export const mayApprove = (
  email: Pick<CampaignEmailRecord, 'lastEditedByAccountId' | 'scheduledByAccountId'>,
  accountId: Id<'Account'>,
): boolean => email.lastEditedByAccountId !== accountId && email.scheduledByAccountId !== accountId;

/** What the caller's fresh two-step code opens: this email as it is now, nothing else. */
export const emailProofSubject = (email: Pick<CampaignEmailRecord, 'id' | 'version'>): string =>
  `${email.id}:${email.version}`;

/**
 * What changed under an email since it was tested and decided on; null when nothing did. An email
 * never goes out for a campaign, a page or a group other than the one that was looked at.
 */
export function changeUnder(
  email: Pick<CampaignEmailRecord, 'sample' | 'count' | 'groupId'>,
  now: {
    readonly campaign: Pick<CampaignRecord, 'status'> | null;
    readonly link: { readonly path: string; readonly active: boolean } | null;
    readonly groupVersion: number | null;
    readonly mode: CountedMode;
  },
): CampaignEmailHalt | null {
  if (now.campaign === null || now.campaign.status !== 'PLANNED') return 'campaign-changed';
  if (now.link === null || !now.link.active || now.link.path !== email.sample?.linkPath) {
    return 'link-changed';
  }
  // Staff test accounts were counted, or every customer was: never one for the other.
  if (email.count?.mode !== now.mode) return 'mode-changed';
  const counted = email.count.groupVersion;
  return email.groupId !== null && (counted === null || now.groupVersion !== counted)
    ? 'group-changed'
    : null;
}
