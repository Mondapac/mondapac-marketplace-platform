import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BuyerTermsChange, BuyerTermsFacade } from '../../../legal';
import type { CustomerDirectoryRecord } from '../../../identity';
import type { SettingsFacade } from '../../../settings';
import { isNoticeDue, nextNoticeTry } from '../../domain/points-change-notice';
import { isToldOfTerms, termsApplyFrom, termsNoticeTime } from '../../domain/terms-notice';
import { buyerLanguage, type BuyerTextDependencies } from '../buyer-texts';
import type { TermsNoticeRepository } from '../ports/terms-notice.repository';
import { termsChangeMail } from '../terms-change-mail';
import { messageOf } from '../typed-mail';

/** Customers read per page, the most identity answers. */
export const TERMS_NOTICE_PAGE_SIZE = 200;
/** Attempts per run, and how long a run goes on; the next run continues. */
export const MAX_TERMS_NOTICES_PER_RUN = 2000;
export const TERMS_NOTICE_RUN_MS = 240_000;
/** This many refusals in a row end the run: the mail provider refuses everything. */
const MAX_REFUSALS_IN_A_ROW = 5;

export interface TermsNoticeDependencies extends BuyerTextDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly legal: Pick<BuyerTermsFacade, 'buyerTermsChange'>;
  readonly settings: Pick<SettingsFacade, 'lawRule'>;
  readonly notices: TermsNoticeRepository;
  readonly transport: MailTransport;
  /** The mail texts an admin put in force (ADR-0075). */
  readonly mailTexts: MailTextsReader;
  readonly clock: Clock;
}

type Counts = { sent: number; 'no-address': number; failed: number };

export interface SendTermsNoticesOutput {
  /** The version that is announced; null when none is. */
  readonly versionNo: number | null;
  readonly outcomes: Readonly<Counts>;
}

export type SendTermsNoticesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'notifications.terms-notices-failed' };

/** What ends a run early, by a code that is safe to log. */
class RunFailed extends Error {}

interface Announcement extends BuyerTermsChange {
  readonly noticeDays: number;
  readonly termsUrl: string;
}

/**
 * `notifications.send-terms-notices` (lawyer's answer 24; rule `system`, run by the job
 * `notifications.terms-notices` for each hosted Market): tells every customer who signed up before
 * it that the Terms of use have a new version, when the law rule `buyer-terms-notice` says so. An
 * account notice, not marketing: no consent, quiet hours or weekly limit; it asks for nothing. The
 * rule and the version are read again for every page of customers, so a rule switched off or a newer
 * version ends the mails. An attempt is taken before the send and the row closed after it: a mail
 * that did not leave is tried again, later each time, and a crash between the two can send one a
 * second time. Safe to run twice and concurrently.
 */
export class SendTermsNotices extends UseCase<
  Record<string, never>,
  SendTermsNoticesOutput,
  SendTermsNoticesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-terms-notices',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendTermsNotices');

  constructor(
    gate: UseCaseGate,
    private readonly deps: TermsNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendTermsNoticesOutput, SendTermsNoticesFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const outcomes: Counts = { sent: 0, 'no-address': 0, failed: 0 };
    try {
      return ok({ versionNo: await this.#tellAll(context, outcomes), outcomes });
    } catch (error) {
      this.#logger.warn({
        msg: 'notifications.terms-notices.failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        // This run's own code, else the error's class only: its message may carry an address.
        cause:
          error instanceof RunFailed
            ? error.message
            : error instanceof Error
              ? error.name
              : 'unknown',
        ...outcomes,
      });
      return err({ code: 'notifications.terms-notices-failed' });
    }
  }

  /** What is announced now, or null. */
  async #announcement(context: CallContext): Promise<Announcement | null> {
    const { clock, legal, policy, settings } = this.deps;
    const rule = answer(await settings.lawRule(context, 'buyer-terms-notice'));
    if (rule === null || rule.values.whenTermsChange !== 'email') return null;
    const change = answer(await legal.buyerTermsChange(context));
    if (change === null || termsNoticeTime(change.publishedAt, clock.now()) !== 'due') return null;
    const termsUrl = policy.termsPage(context.market);
    if (termsUrl === null) throw new RunFailed('terms-page.unset');
    return { ...change, noticeDays: rule.values.noticeDays, termsUrl };
  }

  async #tellAll(context: CallContext, outcomes: Counts): Promise<number | null> {
    const { clock, identity, notices, policy, unitOfWork } = this.deps;
    const { market } = context;
    const start = clock.now();
    const timeIsUp = () =>
      clock.now().epochMilliseconds - start.epochMilliseconds > TERMS_NOTICE_RUN_MS;
    let first: number | null = null;
    let after: Id<'Account'> | null = null;
    let tried = 0;
    let refusals = 0;
    while (!timeIsUp()) {
      const news = await this.#announcement(context);
      if (news === null || (first !== null && news.versionNo !== first)) return first;
      first = news.versionNo;
      const page: readonly CustomerDirectoryRecord[] = answer(
        await identity.customerDirectoryPage(context, { after, limit: TERMS_NOTICE_PAGE_SIZE }),
      );
      const buyers = page
        .filter((customer) => isToldOfTerms(customer, news.publishedAt))
        .map(({ accountId }) => accountId);
      const records = answer(
        await unitOfWork.run(
          market,
          async () => ok(await notices.recordsOf(market, news.versionNo, buyers)),
          { readOnly: true },
        ),
      );
      for (const accountId of buyers) {
        const now = clock.now();
        const record = records.get(accountId);
        if (!isNoticeDue(record, now)) continue;
        if (tried === MAX_TERMS_NOTICES_PER_RUN || timeIsUp()) return first;
        const attempts = record?.attempts ?? 0;
        const key = { versionNo: news.versionNo, accountId };
        const nextTryAt = nextNoticeTry(attempts + 1, now);
        const timeZone = policy.marketTimezone(market);
        const appliesFrom = termsApplyFrom({ ...news, now, timeZone });
        const taken = answer(
          await unitOfWork.run(market, async () =>
            ok(await notices.take(market, key, attempts, { now, nextTryAt, appliesFrom })),
          ),
        );
        if (!taken) continue;
        tried += 1;
        const outcome = await this.#tell(context, news, accountId, appliesFrom);
        outcomes[outcome] += 1;
        if (outcome === 'failed') refusals += 1;
        if (outcome === 'sent') {
          refusals = 0;
          await unitOfWork.run(market, async () => {
            await notices.markSent(market, key, clock.now());
            return ok(undefined);
          });
        }
        if (refusals === MAX_REFUSALS_IN_A_ROW) throw new RunFailed('mail.refused');
      }
      if (page.length < TERMS_NOTICE_PAGE_SIZE) return first;
      after = page.at(-1)!.accountId;
    }
    return first;
  }

  /** One buyer's mail. A fault stays with this buyer: one bad address must not stop the others. */
  async #tell(
    context: CallContext,
    news: Announcement,
    accountId: Id<'Account'>,
    appliesFrom: Temporal.PlainDate,
  ): Promise<keyof Counts> {
    const { identity, mailTexts, policy, transport } = this.deps;
    const { market } = context;
    try {
      const to = await identity.contactEmailOf(context, { kind: 'customer', accountId });
      if (!to.ok) return 'failed';
      if (to.value === null) return 'no-address';
      const chosen = await buyerLanguage(this.deps, context, accountId);
      const mail = termsChangeMail({
        appliesFrom,
        termsUrl: news.termsUrl,
        locale: policy.formatLocale(market),
        translated: chosen,
        edited: await mailTexts.inForce(market),
      });
      await transport.send({
        ...messageOf(mail, chosen),
        to: to.value,
        from: policy.mailSender(market),
        marketId: market.marketId,
      });
      return 'sent';
    } catch {
      return 'failed';
    }
  }
}

/** The value of an answer; a refusal ends the run with its code. */
function answer<T>(result: Result<T, { readonly code: string }>): T {
  if (!result.ok) throw new RunFailed(result.error.code);
  return result.value;
}
