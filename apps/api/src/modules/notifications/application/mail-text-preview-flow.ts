import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { MailSenderIdentity } from '../../../platform/mail/layout/company-details';
import type { MarketingTopic } from '../../../platform/mail/layout/email-tokens';
import {
  MailSendError,
  type LaidOutMessage,
  type MailPreviewer,
  type MailSendFailure,
  type MailTransport,
} from '../../../platform/mail/mail-transport';
import { composeInForce, type TypedMail } from '../../../platform/mail/texts/compose-in-force';
import { withFooterLines } from '../../../platform/mail/texts/compose-mail';
import {
  checkEditedText,
  defaultEdit,
  mailTextsWithDraft,
  mailTextWarnings,
  parseEditedText,
  type EditedMailText,
  type MailTextProblem,
  type MailTextWarning,
} from '../../../platform/mail/texts/edited-text';
import type { MailTexts } from '../../../platform/mail/texts/mail-parts';
import type { MailTopic, MailWithPartsId } from '../../../platform/mail/texts/mail-registry';
import type { IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import { MailTextsTested, MAX_MAILS_PER_TEST } from '../domain/audit';
import type { MailTextRow } from '../domain/mail-text';
import { isTranslated } from '../domain/message-templates';
import type { BuyerLanguage } from './buyer-texts';
import {
  editorOf,
  invalid,
  namedMail,
  readRow,
  type MailTextDependencies,
  type MailTextFailure,
  type MailTextKey,
  type NamedMail,
} from './mail-text-editing';
import { fittingText } from './mail-text-publish-flow';
import { isSameText } from './mail-text-words';
import {
  marketingContactEmail,
  marketingFooter,
  SAMPLE_UNSUBSCRIBE_TOKEN,
  withFooter,
} from './marketing-mail-flow';
import type { MailTestLimit } from './ports/mail-test-limit';
import { messageOf } from './typed-mail';

// Looking at the text of an email before readers do (email texts plan PR 1.5): a preview by the renderer of
// the real mails, and a test to the admin's own address. Every value in both is a sample of the registry;
// nothing here reads an order, a customer or a seller.

const logger = new Logger('MailTextPreview');

export interface MailTextPreviewDependencies extends MailTextDependencies {
  readonly identity: Pick<IdentityFacade, 'ownAdminEmail'>;
  readonly languages: Pick<
    LanguagesFacade,
    'publishedLanguages' | 'translationCatalogue' | 'mailLanguageCount' | 'outdatedMailKeys'
  >;
  readonly previewer: MailPreviewer;
  readonly transport: MailTransport;
  /** Whether Business details name the Market in full, as every marketing mail needs. */
  readonly sender: MailSenderIdentity;
  readonly testLimit: MailTestLimit;
}

/** Whose words a preview or a test has: not yet saved, the draft, the edited text in force, the code's. */
export type ShownWords = 'written' | 'draft' | 'published' | 'default';

type TypedNamedMail = NamedMail & { readonly texts: MailTexts };

interface Words {
  readonly from: ShownWords;
  readonly edit: EditedMailText;
}

/** What is sent now: the edited text when it still fits the mail, else the default. */
function wordsInForce(mail: TypedNamedMail, row: MailTextRow | null): Words {
  const published = fittingText(mail, row?.published ?? null);
  return published === null
    ? { from: 'default', edit: defaultEdit(mail.texts) }
    : { from: 'published', edit: published.text };
}

/** The saved draft; what is sent now when there is none that can be read. */
function savedWords(mail: TypedNamedMail, row: MailTextRow | null): Words {
  const draft = parseEditedText(row?.draft?.text);
  return draft === null ? wordsInForce(mail, row) : { from: 'draft', edit: draft };
}

/** The pill of a marketing mail, as the flows that send it name it. */
const MARKETING_TOPIC: Partial<Record<MailTopic, MarketingTopic>> = {
  cart: 'cart',
  reviews: 'order',
  offers: 'offers',
};

/**
 * The registry's samples, with the example of a tracking link on a delivery company of the Market: the layout
 * leaves out a tracking button to any other, and its words would be missing from the preview.
 */
function samplesFor({ parts, samples }: MailTexts, host: string | null): MailTexts['samples'] {
  const tracking = parts.find((part) => 'tracking' in part);
  const slot = tracking !== undefined && 'value' in tracking ? tracking.value : null;
  const link = slot === null ? undefined : samples[slot];
  if (slot === null || link === undefined || host === null) return samples;
  const url = new URL(link);
  url.host = host;
  return { ...samples, [slot]: url.href };
}

/** The mail with these words and the registry's samples, translated as a real one would be: when every part follows them. */
function sampleMail(
  { mailId, stateId, texts }: TypedNamedMail,
  { edit }: Words,
  chosen: BuyerLanguage | undefined,
  trackingHost: string | null,
): TypedMail {
  const own = isSameText(edit, defaultEdit(texts)) ? null : mailTextsWithDraft(texts, edit);
  // A translated marketing mail has a translated footer, or it is not translated.
  const translated =
    texts.family === 'marketing' && !isTranslated('marketing-footer', chosen?.messages)
      ? undefined
      : chosen;
  // Typed, because it has parts.
  return composeInForce(
    mailId as MailWithPartsId,
    stateId,
    samplesFor(texts, trackingHost),
    translated,
    {
      of: () => own,
    },
  );
}

interface MarketingFrame {
  readonly unsubscribeUrl: string;
  readonly contactEmail: string;
}

/** The message of a mail to nobody in particular. A marketing mail has a frame, and so a footer. */
function messageFor(
  deps: MailTextPreviewDependencies,
  context: CallContext,
  { mail: { topic } }: NamedMail,
  mail: TypedMail,
  chosen: BuyerLanguage | undefined,
  frame: MarketingFrame | null,
): LaidOutMessage {
  const { marketId } = context.market;
  const message = { ...messageOf(mail, chosen), marketId };
  if (frame === null) return message;
  const footer = marketingFooter(deps, context, {
    ...frame,
    translated: mail.translated ? chosen?.messages : undefined,
  });
  const marketingTopic = MARKETING_TOPIC[topic];
  return {
    ...message,
    text: withFooter(mail.text, footer),
    document: withFooterLines(mail.document, footer),
    ...(marketingTopic === undefined ? {} : { marketingTopic }),
  };
}

/** `written`: the words in `text`. `saved`: the draft, or what is sent now when there is none. */
export const PREVIEW_SOURCES = ['written', 'saved', 'in-force', 'default'] as const;
export type PreviewSource = (typeof PREVIEW_SOURCES)[number];

export type PreviewInput = MailTextKey & {
  readonly source: unknown;
  /** The words on the screen, for `written`; null for the others. */
  readonly text: unknown;
  /** Null: the Market's default language. */
  readonly language: unknown;
};

export interface MailTextPreview {
  readonly from: ShownWords;
  /** The languages this mail can be sent in, the default first. */
  readonly languages: readonly string[];
  /** The language the mail is really in: the default one unless every part is translated. */
  readonly language: string;
  readonly senderName: string;
  readonly subject: string;
  /** The line an inbox shows after the subject. */
  readonly previewLine: string;
  readonly text: string;
  /** Null when the Market sends no HTML. */
  readonly html: string | null;
  /** What stops a publish and a test of these words. */
  readonly problems: readonly MailTextProblem[];
  readonly warnings: readonly MailTextWarning[];
}

/** Shows a mail as its reader would get it, with sample values. It stores and sends nothing. */
export async function previewMailText(
  deps: MailTextPreviewDependencies,
  context: CallContext,
  { source, text, language, ...key }: PreviewInput,
): Promise<Result<MailTextPreview, MailTextFailure>> {
  if (editorOf(context) === null) return err({ code: 'access.denied' });
  const named = namedMail(key);
  if (named === null) return err({ code: 'notifications.mail-text-not-found' });
  const { mailId, stateId, texts } = named;
  if (texts === null) return err({ code: 'notifications.mail-text-not-ready' });
  const mail = { ...named, texts };
  if (!(PREVIEW_SOURCES as readonly unknown[]).includes(source)) {
    return err(invalid('source', 'value'));
  }
  if (source !== 'written' && text !== null) return err(invalid('text', 'value'));
  const written = source === 'written' ? parseEditedText(text) : null;
  if (source === 'written' && written === null) return err(invalid('text', 'format'));

  const { market } = context;
  const standard = deps.policy.defaultLocale(market);
  // Only customers have a language: every other mail is sent in the default one.
  const languages =
    mail.mail.recipient === 'customer'
      ? await deps.languages.publishedLanguages(context)
      : [standard];
  const asked = language ?? standard;
  if (typeof asked !== 'string' || !languages.includes(asked)) {
    return err(invalid('language', 'value'));
  }
  const catalogue =
    asked === standard ? null : await deps.languages.translationCatalogue(context, asked);
  const chosen =
    catalogue === null
      ? undefined
      : { language: asked, messages: catalogue.messages, follows: catalogue.follows };

  let words: Words;
  if (written !== null) words = { from: 'written', edit: written };
  else if (source === 'default') words = { from: 'default', edit: defaultEdit(texts) };
  else {
    const row = await readRow(deps, market, named);
    words = source === 'saved' ? savedWords(mail, row) : wordsInForce(mail, row);
  }
  const composed = sampleMail(mail, words, chosen, deps.policy.sampleTrackingHost(market));
  // What a Market has not set up yet stays visible as the name of the value.
  const frame: MarketingFrame | null =
    texts.family === 'marketing'
      ? {
          unsubscribeUrl:
            deps.policy.unsubscribeUrls(market, SAMPLE_UNSUBSCRIBE_TOKEN)?.page ??
            '{unsubscribeUrl}',
          contactEmail: (await marketingContactEmail(deps, context)) ?? '{contactEmail}',
        }
      : null;
  const message = messageFor(deps, context, mail, composed, chosen, frame);
  // The default of a view-only mail has nothing to check; any other words for it are refused, and say so.
  const checked =
    mail.mail.access === 'view-only' && words.from === 'default'
      ? null
      : checkEditedText(mailId, stateId, words.edit);
  return ok({
    from: words.from,
    languages,
    language: message.language ?? standard,
    senderName: deps.policy.mailSender(market).name,
    subject: composed.subject,
    previewLine: composed.document.preheader,
    ...(await deps.previewer.layOut(message)),
    problems: checked === null || checked.fits ? [] : checked.problems,
    warnings: checked === null ? [] : mailTextWarnings(mailId, stateId, checked),
  });
}

/** Stands in every test, so that a forwarded one is never taken for a real mail. */
export const TEST_LINE =
  'This is a test. The names, numbers, codes and links in this email are examples.';

export type TestOutcome =
  | 'sent'
  /** The words have problems: `problems` says which. */
  | 'problems'
  /** The mail has no typed parts yet. */
  | 'not-ready'
  /** A marketing mail, and the Market has not set up who sends it. */
  | 'sender-unconfigured'
  /** The hour is full: `retryAt` says when it is over. */
  | 'limit'
  /** The admin's own address bounced or complained before, so nothing goes to it. */
  | 'blocked'
  | 'not-sent'
  /** The mail server did not answer in time: the test may still arrive. */
  | 'unknown';

export interface TestedMail {
  readonly mailId: string;
  readonly stateId: string | null;
  /** Whose words were tested; null when the mail has no typed parts. */
  readonly from: ShownWords | null;
  readonly outcome: TestOutcome;
  readonly problems: readonly MailTextProblem[];
}

export interface MailTextTestView {
  /** One per mail, in the order asked. */
  readonly mails: readonly TestedMail[];
  readonly retryAt: Temporal.Instant | null;
}

export interface MailTextTestInput {
  /** The mails, each a {@link MailTextKey}. */
  readonly mails: unknown;
}

function testedKeys(mails: unknown): readonly MailTextKey[] | null {
  if (!Array.isArray(mails) || mails.length === 0 || mails.length > MAX_MAILS_PER_TEST) return null;
  const keys: MailTextKey[] = [];
  for (const sent of mails as readonly unknown[]) {
    if (typeof sent !== 'object' || sent === null) return null;
    const { mail, state = null, ...rest } = sent as Readonly<Record<string, unknown>>;
    if (Object.keys(rest).length > 0 || typeof mail !== 'string') return null;
    if (state !== null && typeof state !== 'string') return null;
    keys.push({ mailId: mail, stateId: state });
  }
  const distinct = new Set(keys.map(({ mailId, stateId }) => JSON.stringify([mailId, stateId])));
  return distinct.size === keys.length ? keys : null;
}

/** Says in the mail itself, first, that it is a test. */
function asTest(mail: TypedMail): TypedMail {
  const { document } = mail;
  return {
    ...mail,
    subject: `[Test] ${mail.subject}`,
    text: `${TEST_LINE}\n\n${mail.text}`,
    document: {
      ...document,
      preheader: TEST_LINE,
      blocks: [{ kind: 'notice', tone: 'info', text: TEST_LINE }, ...document.blocks],
      body: `${TEST_LINE}\n\n${document.body}`,
    },
  };
}

/** What a marketing mail needs before one may leave; null while the Market lacks any of it. */
async function marketingFrameOf(
  deps: MailTextPreviewDependencies,
  context: CallContext,
  mails: readonly (NamedMail | null)[],
): Promise<(MarketingFrame & { readonly oneClick: string }) | null> {
  if (!mails.some((mail) => mail?.texts?.family === 'marketing')) return null;
  const { market } = context;
  const urls = deps.policy.unsubscribeUrls(market, SAMPLE_UNSUBSCRIBE_TOKEN);
  const contactEmail = await marketingContactEmail(deps, context);
  return urls === null || contactEmail === null || !(await deps.sender.isIdentified(market))
    ? null
    : { unsubscribeUrl: urls.page, oneClick: urls.oneClick, contactEmail };
}

const FAILED: Readonly<Record<MailSendFailure, TestOutcome>> = {
  'mail.transport-unconfigured': 'not-sent',
  'mail.transport-unreachable': 'not-sent',
  'mail.transport-refused': 'not-sent',
  'mail.transport-timeout': 'unknown',
  'mail.recipient-blocked': 'blocked',
};

type Prepared =
  | { readonly mail: TestedMail; readonly send: null }
  | {
      readonly mail: Omit<TestedMail, 'outcome'>;
      readonly rowId: Id<'MailText'> | null;
      readonly send: LaidOutMessage & { readonly listUnsubscribe?: string };
    };

/**
 * Sends the saved draft of each mail, or the text that is sent now when it has none, to the calling
 * admin's own confirmed address: the address is the session's, never input. Each is marked as a test, holds
 * samples only and is in the default language. Each counts for the admin's hour, and the request is audited
 * before the first one leaves.
 */
export async function testMailTexts(
  deps: MailTextPreviewDependencies,
  context: CallContext,
  { mails }: MailTextTestInput,
): Promise<Result<MailTextTestView, MailTextFailure>> {
  const by = editorOf(context);
  if (by === null) return err({ code: 'access.denied' });
  const keys = testedKeys(mails);
  if (keys === null) return err(invalid('mails', 'format'));
  const named = keys.map(namedMail);
  const { market } = context;

  const marketing = await marketingFrameOf(deps, context, named);
  const prepared: Prepared[] = [];
  for (const mail of named) {
    if (mail === null) return err({ code: 'notifications.mail-text-not-found' });
    const { mailId, stateId, texts } = mail;
    const refused = (
      outcome: TestOutcome,
      from: ShownWords | null,
      problems: readonly MailTextProblem[] = [],
    ) => prepared.push({ mail: { mailId, stateId, from, outcome, problems }, send: null });
    if (texts === null) {
      refused('not-ready', null);
      continue;
    }
    const typed = { ...mail, texts };
    const row = await readRow(deps, market, mail);
    const words = savedWords(typed, row);
    const checked = words.from === 'default' ? null : checkEditedText(mailId, stateId, words.edit);
    if (checked !== null && !checked.fits) {
      refused('problems', words.from, checked.problems);
      continue;
    }
    const frame = texts.family === 'marketing' ? marketing : null;
    if (texts.family === 'marketing' && frame === null) {
      refused('sender-unconfigured', words.from);
      continue;
    }
    const composed = asTest(
      sampleMail(typed, words, undefined, deps.policy.sampleTrackingHost(market)),
    );
    prepared.push({
      mail: { mailId, stateId, from: words.from, problems: [] },
      rowId: row?.id ?? null,
      send: {
        ...messageFor(deps, context, mail, composed, undefined, frame),
        // The token is of no customer: the link and the header of a test change nothing.
        ...(frame === null ? {} : { listUnsubscribe: frame.oneClick }),
      },
    });
  }

  if (prepared.every(({ send }) => send === null)) return ok(viewOf(prepared, new Map(), null));
  const to = await deps.identity.ownAdminEmail(context);
  if (!to.ok) return err({ code: 'access.denied' });
  const address = to.value;
  if (address === null) return err({ code: 'notifications.mail-text-test-no-address' });

  const outcomes = new Map<Prepared, TestOutcome>();
  let retryAt: Temporal.Instant | null = null;
  const leaving: Extract<Prepared, { rowId: unknown }>[] = [];
  for (const item of prepared) {
    if (item.send === null) continue;
    if (retryAt === null) {
      const seconds = await deps.testLimit.take(market, by);
      if (seconds !== null) retryAt = deps.clock.now().add({ seconds });
    }
    if (retryAt === null) leaving.push(item);
    else outcomes.set(item, 'limit');
  }
  if (leaving.length === 0) return ok(logged(context, viewOf(prepared, outcomes, retryAt)));

  const recorded = await deps.unitOfWork.run<null, MailTextFailure>(market, async () => {
    await deps.audit.record(
      context,
      MailTextsTested.entry(deps.ids.next<'MailTextsTest'>(), {
        after: {
          mails: leaving.length,
          drafts: leaving.filter(({ mail }) => mail.from === 'draft').length,
          textIds: leaving.flatMap(({ rowId }) => (rowId === null ? [] : [rowId])),
        },
      }),
    );
    return ok(null);
  });
  if (!recorded.ok) return recorded;

  const from = deps.policy.mailSender(market);
  await Promise.all(
    leaving.map(async (item) => {
      try {
        await deps.transport.send({ ...item.send, to: address, from, whenBlocked: 'fail' });
        outcomes.set(item, 'sent');
      } catch (error) {
        // Never thrown: the others have left. The class only: a message may carry the address.
        outcomes.set(item, error instanceof MailSendError ? FAILED[error.code] : 'unknown');
        if (!(error instanceof MailSendError)) {
          logger.error({
            msg: 'notifications.mail-text-test.failed',
            mail: item.mail.mailId,
            error: error instanceof Error ? error.name : 'unknown',
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
        }
      }
    }),
  );
  return ok(logged(context, viewOf(prepared, outcomes, retryAt)));
}

/** Logs what became of each mail, also when the limit stopped them all; never the address or a word. */
function logged(context: CallContext, view: MailTextTestView): MailTextTestView {
  logger.log({
    msg: 'notifications.mail-text-test.done',
    mails: view.mails.map(({ mailId, stateId, outcome }) => ({ mailId, stateId, outcome })),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return view;
}

const viewOf = (
  prepared: readonly Prepared[],
  outcomes: ReadonlyMap<Prepared, TestOutcome>,
  retryAt: Temporal.Instant | null,
): MailTextTestView => ({
  mails: prepared.map((item) =>
    item.send === null ? item.mail : { ...item.mail, outcome: outcomes.get(item) ?? 'not-sent' },
  ),
  retryAt,
});
