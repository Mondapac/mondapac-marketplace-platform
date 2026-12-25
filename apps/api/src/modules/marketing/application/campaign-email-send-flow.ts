import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CampaignMailOutcome } from '../contracts/campaign-mail';
import { auditEmailOf, CampaignEmailMoved } from '../domain/audit';
import {
  changeUnder,
  countedModeOf,
  needsApproval,
  noRecipients,
  RECIPIENT_RETENTION_DAYS,
  totalOf,
  unapprovedAudienceOf,
  type CampaignEmailHalt,
  type CampaignEmailRecord,
  type EmailCount,
  type RecipientState,
} from '../domain/campaign-email';
import type { CampaignRecord } from '../domain/campaign';
import type { CampaignLinkRecord } from '../domain/campaign-link';
import {
  backToDraft,
  campaignMailOf,
  campaignPushOf,
  modeOf,
  readinessOf,
  emailWithSurroundings,
  endedEmail,
  unapprovedAround,
  type CampaignEmailDependencies,
  type EmailWithSurroundings,
} from './campaign-email-flow';
import type { AudiencePage, EmailAudience } from './ports/email-audience';
import type { CampaignEmailSettings } from './ports/marketing-policy';

// The job of campaign emails (marketing plan PR 5.3): counts drafts, sends the scheduled ones and
// clears up after them. One recipient at a time, each in its own row before its mail, so nobody
// gets an email twice, whatever stops the run. Logs hold ids, codes and counts only.

export interface EmailSendDependencies extends Pick<
  CampaignEmailDependencies,
  | 'unitOfWork'
  | 'emails'
  | 'campaigns'
  | 'links'
  | 'mail'
  | 'push'
  | 'languages'
  | 'policy'
  | 'audit'
  | 'clock'
> {
  readonly audience: EmailAudience;
}

/** Emails one run looks at, and customers read at a time. */
const MAX_DUE = 50;
const PAGE = 200;
/** This many refusals in a row mean that the trouble is not the address: the run waits a while. */
const MAX_REFUSALS = 5;
const REFUSAL_PAUSE_MINUTES = 30;
/** After a mail whose end is not known, so a mail service that hangs does not use up customers. */
const UNKNOWN_PAUSE_MINUTES = 5;
/** After a count that did not fit into a run: the sends of the Market have the runs between. */
const UNFINISHED_COUNT_PAUSE_MINUTES = 5;
/** A running send that could go on and did not for this long is told to the operators. */
const STALLED_MINUTES = 30;
const PURGE_BATCH = 1000;
const MAX_PURGE_BATCHES = 10;

export interface CampaignEmailRun {
  readonly due: number;
  readonly sent: number;
  /** Emails whose step threw; the others went on. */
  readonly failed: readonly Id<'CampaignEmail'>[];
}

type Send = (accountId: Id<'Account'>) => Promise<CampaignMailOutcome>;

const OFF: CampaignEmailSettings = {
  mode: 'off',
  pushMode: 'off',
  testAccountIds: [],
  approvalAbove: 0,
  holdOutBps: 0,
  linkOrigin: '',
  runBudgetMs: 30_000,
};

/** What one recipient's row says after its mail; the others give the recipient back or end the run. */
const STATE_OF: Partial<Record<CampaignMailOutcome, RecipientState>> = {
  sent: 'SENT',
  'no-consent': 'NO_CONSENT',
  'no-address': 'NO_ADDRESS',
  'weekly-limit': 'WEEKLY_LIMIT',
  refused: 'FAILED',
};

/** Whether this customer is one of those who get nothing, always the same for one email. */
export function isHeldOut(
  emailId: Id<'CampaignEmail'>,
  accountId: Id<'Account'>,
  holdOutBps: number,
): boolean {
  const hash = createHash('sha256').update(`${emailId}:${accountId}`).digest();
  return hash.readUInt32BE(0) % 10_000 < holdOutBps;
}

/** One run for one Market. */
export async function runCampaignEmails(
  deps: EmailSendDependencies,
  context: CallContext,
): Promise<CampaignEmailRun> {
  const settings = deps.policy.settings(context.market)?.campaignEmails ?? OFF;
  const run = new CampaignEmailJob(deps, context, settings);
  return run.run();
}

class CampaignEmailJob {
  readonly #logger = new Logger('CampaignEmailJob');
  readonly #deadline: Temporal.Instant;
  #sent = 0;

  constructor(
    private readonly deps: EmailSendDependencies,
    private readonly context: CallContext,
    private readonly settings: CampaignEmailSettings,
  ) {
    this.#deadline = deps.clock.now().add({ milliseconds: settings.runBudgetMs });
  }

  async run(): Promise<CampaignEmailRun> {
    const { deps, context } = this;
    const due = await this.#read(() => deps.emails.due(context.market, deps.clock.now(), MAX_DUE));
    const failed: Id<'CampaignEmail'>[] = [];
    for (const email of due) {
      if (this.#outOfTime()) break;
      try {
        await this.#step(email);
      } catch (error) {
        failed.push(email.id);
        this.#log('error', 'marketing.campaign-email.step-failed', email.id, {
          cause: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
    return { due: due.length, sent: this.#sent, failed };
  }

  #step(email: CampaignEmailRecord): Promise<void> {
    switch (email.status) {
      case 'DRAFT':
        return this.#count(email);
      case 'AWAITING_APPROVAL':
        return this.#unapproved(email);
      case 'SCHEDULED':
      case 'SENDING':
        return this.#send(email.id);
      case 'SENT':
      case 'STOPPED':
        return email.results === null ? this.#settle(email) : this.#purge(email);
    }
  }

  /** Due when its campaign ends: nobody approved it. The end may have been moved meanwhile. */
  async #unapproved(email: CampaignEmailRecord): Promise<void> {
    const { deps, context } = this;
    const found = await this.#read(() => emailWithSurroundings(deps, context, email.id));
    if (found === null) return;
    const { endsAt } = found.campaign;
    if (Temporal.Instant.compare(endsAt, this.#now()) > 0) {
      await this.#write(() =>
        deps.emails.workAgain(context.market, email.id, email.version, endsAt),
      );
      return;
    }
    await this.#end(email, { status: 'STOPPED', halt: 'time-over' });
  }

  /** The customers a page holds, less those a test may not reach. */
  async #page(email: CampaignEmailRecord, after: Id<'Account'> | null): Promise<AudiencePage> {
    const { channel, kind, groupId } = email;
    const page = await this.deps.audience.page(this.context, {
      channel,
      kind,
      groupId,
      after,
      limit: PAGE,
    });
    if (modeOf(this.settings, channel) !== 'test') return page;
    const accountIds = page.accountIds.filter((id) => this.settings.testAccountIds.includes(id));
    return { ...page, accountIds };
  }

  /**
   * How many it goes to in all: those it reached, and the customers from its cursor on that have
   * no row yet (for a draft: everybody). Null when the time was not enough.
   */
  async #audienceOf(email: CampaignEmailRecord, reachedSoFar = 0): Promise<EmailCount | null> {
    let audience = reachedSoFar;
    let groupVersion: number | null;
    let after = email.cursor;
    do {
      if (this.#outOfTime()) return null;
      const page: AudiencePage = await this.#page(email, after);
      const known =
        reachedSoFar === 0
          ? new Set()
          : await this.#read(() =>
              this.deps.emails.recipientsAmong(this.context.market, email.id, page.accountIds),
            );
      audience += page.accountIds.filter((accountId) => !known.has(accountId)).length;
      groupVersion = page.groupVersion;
      after = page.nextAfter;
    } while (after !== null);
    return {
      mode: countedModeOf(modeOf(this.settings, email.channel)),
      contentVersion: email.contentVersion,
      audience,
      groupVersion,
      at: this.#now(),
    };
  }

  async #count(email: CampaignEmailRecord): Promise<void> {
    const count = await this.#audienceOf(email);
    if (count === null) {
      this.#log('warn', 'marketing.campaign-email.count-unfinished', email.id);
      await this.#later(email, UNFINISHED_COUNT_PAUSE_MINUTES);
      return;
    }
    await this.#write(() => this.deps.emails.saveCount(this.context.market, email.id, count));
  }

  /** The final counts, once a mail under way at the end has settled. */
  async #settle(email: CampaignEmailRecord): Promise<void> {
    const { emails } = this.deps;
    const { market } = this.context;
    await this.#write(async () => {
      const counts = await emails.countRecipients(market, [email.id]);
      const kept = (email.finishedAt ?? this.#now()).add({ hours: RECIPIENT_RETENTION_DAYS * 24 });
      await emails.saveResults(market, email.id, counts.get(email.id) ?? noRecipients(), kept);
    });
  }

  /** Deletes who got it, 90 days after the end; the counts stay. */
  async #purge(email: CampaignEmailRecord): Promise<void> {
    const { emails } = this.deps;
    const { market } = this.context;
    for (let batch = 0; batch < MAX_PURGE_BATCHES && !this.#outOfTime(); batch += 1) {
      const deleted = await this.#write(() =>
        emails.purgeRecipients(market, email.id, PURGE_BATCH),
      );
      if (deleted < PURGE_BATCH) {
        await this.#write(() => emails.workAgain(market, email.id, email.version, null));
        return;
      }
    }
  }

  async #send(id: Id<'CampaignEmail'>): Promise<void> {
    const { deps, context, settings } = this;
    const found = await this.#read(() => emailWithSurroundings(deps, context, id));
    if (found === null) return;
    const { campaign, link } = found;
    let { email } = found;
    const now = this.#now();
    const over = (at: Temporal.Instant | null) =>
      at !== null && Temporal.Instant.compare(at, now) <= 0;
    if (over(email.sendBy) || over(campaign.endsAt)) {
      return this.#end(email, { status: 'STOPPED', halt: 'time-over' });
    }
    const setMode = modeOf(settings, email.channel);
    const readiness =
      setMode === 'off' ? null : await readinessOf(deps, context, email.channel, now);
    if (readiness === null || !readiness.senderReady || readiness.quiet) {
      // Nothing may go now. It stays due, and the wait does not count as a stall.
      await this.#progress(email, email.cursor);
      return;
    }
    let page = await this.#page(email, email.cursor);
    const mode = countedModeOf(setMode);
    const { groupVersion } = page;
    const change = changeUnder(email, { campaign, link, groupVersion, mode });
    if (change !== null) return this.#changed(email, change);
    if (email.status === 'SCHEDULED') {
      const started = await this.#start(found);
      if (started === null) return;
      email = started;
    } else if (this.#stalled(email)) {
      this.#log('error', 'marketing.campaign-email.stalled', id);
    }

    const [language] = await deps.languages.writable(context);
    const send = this.#sender(email, link!, campaign, language ?? '');
    const counts = await this.#read(() => deps.emails.countRecipients(context.market, [id]));
    let reachedSoFar = totalOf(counts.get(id) ?? noRecipients());
    let refusals = 0;
    let cursor = email.cursor;
    for (;;) {
      const known = await this.#read(() =>
        deps.emails.recipientsAmong(context.market, id, page.accountIds),
      );
      for (const accountId of page.accountIds) {
        if (known.has(accountId)) continue;
        // The cursor stays, so the next run finds the rest of this page.
        if (this.#outOfTime()) return;
        if (reachedSoFar >= (email.audienceLimit ?? 0)) return this.#outgrown(id, reachedSoFar);
        const heldOut = setMode === 'live' && isHeldOut(id, accountId, settings.holdOutBps);
        const taken = await this.#take(id, accountId, heldOut ? 'HELD_OUT' : 'TAKEN');
        // `there-already`: another run is at work on this page, and may give the customer back.
        if (taken !== 'taken') return;
        reachedSoFar += 1;
        if (heldOut) continue;
        const outcome = await this.#sendTo(send, id, accountId);
        if (outcome === 'held' || outcome === 'not-sent') return;
        // It may have left; the row stays TAKEN.
        if (outcome === 'unknown') return this.#later(email, UNKNOWN_PAUSE_MINUTES);
        refusals = outcome === 'refused' ? refusals + 1 : 0;
        if (refusals >= MAX_REFUSALS) {
          this.#log('error', 'marketing.campaign-email.refused', id);
          return this.#later(email, REFUSAL_PAUSE_MINUTES);
        }
      }
      if (page.nextAfter === null) return this.#end(email, { status: 'SENT', halt: null });
      if (!(await this.#progress({ id, cursor }, page.nextAfter))) return;
      cursor = page.nextAfter;
      if (this.#outOfTime()) return;
      page = await this.#page(email, cursor);
      // An admin may have changed the campaign or its link meanwhile.
      const around = await this.#read(() => emailWithSurroundings(deps, context, id));
      if (around === null) return;
      const later = changeUnder(email, {
        campaign: around.campaign,
        link: around.link,
        groupVersion: page.groupVersion,
        mode,
      });
      if (later !== null) return this.#changed(email, later);
    }
  }

  /** Begins the send, unless together with others it now needs a second person. */
  async #start({ email, campaign }: EmailWithSurroundings): Promise<CampaignEmailRecord | null> {
    const { deps, context } = this;
    if (email.approvedByAccountId === null && email.count !== null) {
      // Two emails scheduled at the same moment did not see each other.
      const others = await this.#read(() =>
        unapprovedAround(deps, context, email.id, email.sendAt ?? this.#now()),
      );
      if (needsApproval(unapprovedAudienceOf(email), others, this.settings.approvalAbove)) {
        await this.#move(waiting(email, email.count, campaign.endsAt, this.#now()), email);
        return null;
      }
    }
    const now = this.#now();
    const after: CampaignEmailRecord = {
      ...email,
      status: 'SENDING',
      version: email.version + 1,
      startedAt: now,
      progressAt: now,
      nextWorkAt: now,
      updatedAt: now,
    };
    return (await this.#move(after, email)) ? after : null;
  }

  /** More customers than were counted (and approved): a second person looks at the new number. */
  async #outgrown(id: Id<'CampaignEmail'>, reachedSoFar: number): Promise<void> {
    const found = await this.#read(() => emailWithSurroundings(this.deps, this.context, id));
    if (found === null || found.email.status !== 'SENDING') return;
    const count = await this.#audienceOf(found.email, reachedSoFar);
    if (count === null) return this.#later(found.email, 0);
    await this.#move(waiting(found.email, count, found.campaign.endsAt, this.#now()), found.email);
  }

  /** The campaign, the page or the group is not the one that was looked at. */
  async #changed(email: CampaignEmailRecord, halt: CampaignEmailHalt): Promise<void> {
    if (email.startedAt !== null) return this.#end(email, { status: 'STOPPED', halt });
    const now = this.#now();
    const draft = { ...backToDraft(email, now), halt };
    await this.#move(
      halt === 'group-changed' || halt === 'mode-changed'
        ? { ...draft, count: null, nextWorkAt: now }
        : draft,
      email,
    );
  }

  async #end(
    email: CampaignEmailRecord,
    end: Pick<CampaignEmailRecord, 'status' | 'halt'>,
  ): Promise<void> {
    await this.#move(endedEmail(email, end, this.#now()), email);
  }

  /** Lets the job look at it again after some minutes, behind the emails that waited longer. */
  async #later(email: CampaignEmailRecord, minutes: number): Promise<void> {
    const at = this.#now().add({ minutes });
    await this.#write(() =>
      this.deps.emails.workAgain(this.context.market, email.id, email.version, at),
    );
  }

  /** Writes a change of state over the one it was decided on, with its audit row. */
  #move(after: CampaignEmailRecord, before: CampaignEmailRecord): Promise<boolean> {
    return this.#write(async () => {
      if (!(await this.deps.emails.update(this.context.market, after))) return false;
      await this.deps.audit.record(
        this.context,
        CampaignEmailMoved.entry(after.id, {
          before: { status: auditEmailOf(before).status },
          after: { status: auditEmailOf(after).status, reason: after.halt },
        }),
      );
      return true;
    });
  }

  /** Writes the recipient's row, if the email is still being sent. */
  #take(
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
    state: RecipientState,
  ): Promise<'taken' | 'there-already' | 'ended'> {
    const { emails } = this.deps;
    const { market } = this.context;
    return this.#write(async () => {
      if ((await emails.find(market, id))?.status !== 'SENDING') return 'ended';
      const added = await emails.addRecipient(market, id, accountId, state, this.#now());
      return added ? 'taken' : 'there-already';
    });
  }

  /** How one customer gets it, by its channel. */
  #sender(
    email: CampaignEmailRecord,
    link: CampaignLinkRecord,
    campaign: CampaignRecord,
    language: string,
  ): Send {
    const { deps, context, settings } = this;
    if (email.channel === 'push') {
      const push = campaignPushOf(email, link, campaign, language);
      return (accountId) => deps.push.send(context, push, accountId);
    }
    const mail = campaignMailOf(email, link, settings.linkOrigin, language);
    return (accountId) => deps.mail.send(context, mail, accountId);
  }

  async #sendTo(
    send: Send,
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
  ): Promise<CampaignMailOutcome> {
    const { emails } = this.deps;
    const { market } = this.context;
    let outcome: CampaignMailOutcome;
    let cause = 'timeout';
    try {
      outcome = await send(accountId);
    } catch (error) {
      outcome = 'unknown';
      cause = error instanceof Error ? error.name : 'unknown';
    }
    if (outcome === 'unknown') {
      this.#log('error', 'marketing.campaign-email.send-uncertain', id, { cause });
    }
    const state = STATE_OF[outcome];
    if (state !== undefined) {
      await this.#write(() => emails.settleRecipient(market, id, accountId, state));
      if (state === 'SENT') this.#sent += 1;
    } else if (outcome !== 'unknown') {
      await this.#write(() => emails.releaseRecipient(market, id, accountId));
    }
    return outcome;
  }

  #progress(
    email: Pick<CampaignEmailRecord, 'id' | 'cursor'>,
    to: Id<'Account'> | null,
  ): Promise<boolean> {
    return this.#write(() =>
      this.deps.emails.advance(this.context.market, email.id, email.cursor, to, this.#now()),
    );
  }

  #stalled(email: CampaignEmailRecord): boolean {
    const since = email.progressAt ?? email.startedAt;
    if (since === null) return false;
    const limit = since.add({ minutes: STALLED_MINUTES });
    return Temporal.Instant.compare(limit, this.#now()) <= 0;
  }

  #now(): Temporal.Instant {
    return this.deps.clock.now();
  }

  #outOfTime(): boolean {
    return Temporal.Instant.compare(this.#now(), this.#deadline) >= 0;
  }

  async #read<T>(work: () => Promise<T>): Promise<T> {
    const read = await this.deps.unitOfWork.run<T, never>(
      this.context.market,
      async () => ok(await work()),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('campaign emails could not be read');
    return read.value;
  }

  async #write<T>(work: () => Promise<T>): Promise<T> {
    const written = await this.deps.unitOfWork.run<T, never>(this.context.market, async () =>
      ok(await work()),
    );
    if (!written.ok) throw new Error('campaign emails could not be written');
    return written.value;
  }

  #log(
    level: 'warn' | 'error',
    msg: string,
    emailId: Id<'CampaignEmail'>,
    more: Readonly<Record<string, string>> = {},
  ): void {
    this.#logger[level]({
      msg,
      marketId: this.context.market.marketId,
      correlationId: this.context.correlationId,
      emailId,
      ...more,
    });
  }
}

/** An email that waits for a second person because of how many customers it goes to. */
const waiting = (
  email: CampaignEmailRecord,
  count: EmailCount,
  campaignEnds: Temporal.Instant,
  now: Temporal.Instant,
): CampaignEmailRecord => ({
  ...email,
  status: 'AWAITING_APPROVAL',
  version: email.version + 1,
  count,
  halt: 'audience-grew',
  sendBy: null,
  audienceLimit: null,
  approvedByAccountId: null,
  nextWorkAt: campaignEnds,
  updatedAt: now,
});
