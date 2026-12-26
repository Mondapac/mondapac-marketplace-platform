import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAIL_ATTEMPTS_MAX, nextMailTry } from '../../domain/area-waiting';
import type { SellerMailPolicy } from '../ports/ai-access-notice.ports';
import type {
  AreaWaitingEntryId,
  AreaWaitingPolicy,
  AreaWaitingStore,
} from '../ports/area-waiting';
import type { ServiceAreas } from '../ports/seller-market-formats';
import { areaOpenMail } from '../seller-mails';

/** Mails one run sends in a Market; the next run, ten minutes later, goes on. */
export const NOTIFY_OPENED_AREAS_BATCH = 100;

export interface NotifyOpenedAreasDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly areas: ServiceAreas;
  readonly waiting: AreaWaitingStore;
  readonly waitingPolicy: AreaWaitingPolicy;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
  readonly clock: Clock;
}

export interface NotifiedOpenedAreas {
  readonly mailed: number;
  readonly failed: number;
  /** Deleted without a mail after the last try. */
  readonly givenUp: number;
}

/**
 * `sellers.notify-opened-areas`, system actor, one Market per run: mails everybody on the waiting list
 * whose postcode takes sellers now, once, and deletes the entry with its address. It reads the areas as
 * they are instead of waiting for an event, so it does not matter how a postcode came to be open: the
 * switch, an edit of the postcodes, a new area, or seller sign-up that was closed until now. Nobody is
 * mailed while sign-up is closed, because the mail says that they can sign up.
 *
 * Each entry is claimed before its mail, so two runs never mail one person; a crash between the mail and
 * the delete mails again at the next try. A mail that fails is tried again five times over four days,
 * then the entry goes.
 */
export class NotifyOpenedAreas extends UseCase<
  void,
  NotifiedOpenedAreas,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.notify-opened-areas',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('NotifyOpenedAreas');

  constructor(
    gate: UseCaseGate,
    private readonly deps: NotifyOpenedAreasDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<NotifiedOpenedAreas, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { waiting, waitingPolicy, areas, clock, mailTexts } = this.deps;
    const counts = { mailed: 0, failed: 0, givenUp: 0 };
    const pages = waitingPolicy.pagesOf(market);
    if (pages === null) return ok(counts);

    const postcodes = [
      ...(await this.#read(context, () => waiting.waitingByPostcode(market))).keys(),
    ];
    if (postcodes.length === 0) return ok(counts);
    const areaOf = await areas.lookup(market);
    const open = postcodes.filter((code) => areaOf(code)?.sellerOnboardingEnabled === true);
    if (open.length === 0 || !(await waitingPolicy.signUpOpen(context))) return ok(counts);

    const due = await this.#read(context, () =>
      waiting.dueForMail(market, open, clock.now(), NOTIFY_OPENED_AREAS_BATCH),
    );
    if (due.length === 0) return ok(counts);
    const texts = await mailTexts.inForce(market);
    for (const entry of due) {
      if (entry.mailAttempts >= MAIL_ATTEMPTS_MAX) {
        if (await this.#remove(context, entry.id)) counts.givenUp += 1;
        this.#logger.error({
          msg: 'sellers.notify-opened-areas.given-up',
          ...log(context, entry.id),
        });
        continue;
      }
      const claimed = await this.deps.unitOfWork.run<boolean, never>(market, async () =>
        ok(
          await waiting.claimMail(market, entry, nextMailTry(clock.now(), entry.mailAttempts + 1)),
        ),
      );
      if (!claimed.ok || !claimed.value) continue;
      const found = await this.#read(context, async () => {
        const row = await waiting.find(market, entry.id);
        const to = await waiting.emailOf(market, entry.id);
        return row === null || to === null ? null : { to, postcode: row.postcode };
      });
      // Left the list since.
      if (found === null) continue;
      try {
        await this.deps.transport.send({
          ...areaOpenMail({ postcode: found.postcode, signUpPage: pages.signUpPage }, texts),
          to: found.to,
          from: this.deps.mailPolicy.sender(market),
          marketId: market.marketId,
        });
      } catch (error) {
        counts.failed += 1;
        this.#logger.warn({
          msg: 'sellers.notify-opened-areas.mail-failed',
          error: error instanceof Error ? error.name : 'unknown',
          attempt: entry.mailAttempts + 1,
          ...log(context, entry.id),
        });
        continue;
      }
      await this.#remove(context, entry.id);
      counts.mailed += 1;
    }
    return ok(counts);
  }

  async #read<T>({ market }: CallContext, read: () => Promise<T>): Promise<T> {
    const answer = await this.deps.unitOfWork.run<T, never>(market, async () => ok(await read()), {
      readOnly: true,
    });
    if (!answer.ok) throw new Error('notify-opened-areas: the read unit failed');
    return answer.value;
  }

  async #remove({ market }: CallContext, id: AreaWaitingEntryId): Promise<boolean> {
    const removed = await this.deps.unitOfWork.run<boolean, never>(market, async () =>
      ok(await this.deps.waiting.remove(market, id)),
    );
    return removed.ok && removed.value;
  }
}

const log = (context: CallContext, entryId: AreaWaitingEntryId) => ({
  entryId,
  marketId: context.market.marketId,
  correlationId: context.correlationId,
});
