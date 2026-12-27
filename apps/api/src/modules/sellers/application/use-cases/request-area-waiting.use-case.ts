import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  isAreaWaitingConsentVersion,
  mailboxOf,
  parseWaitingEmail,
} from '../../domain/area-waiting';
import { AreaWaitingRequested } from '../../domain/events';
import {
  budgetAlertCount,
  rateVerdict,
  WAITING_ADDRESS_LIMITS,
  WAITING_MARKET_DAILY,
  WAITING_MARKET_LIMITS,
  WAITING_ORIGIN_LIMITS,
  type RateLimit,
} from '../../domain/rate-limits';
import type { SellersUnavailable } from '../draft/draft-support';
import type {
  AreaWaitingEntryId,
  AreaWaitingPolicy,
  AreaWaitingSecrets,
  AreaWaitingStore,
} from '../ports/area-waiting';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import type { AddressFormats, ServiceAreas } from '../ports/seller-market-formats';
import { failClosed } from '../published/read-published-stores';
import { placeOfPostcode } from './onboarding-area.use-case';

export interface RequestAreaWaitingInput {
  readonly email: unknown;
  readonly postcode: unknown;
  readonly consentVersion: unknown;
  /** Where the request came from, for its cap only: kept as a keyed hash. */
  readonly origin: string;
}

/**
 * `accepted`: look in the mailbox. The same whether or not the address was known, and also when the
 * address had its mails of the day. `open`: the area takes sellers now, so there is nothing to wait for.
 */
export type RequestAreaWaitingAnswer = 'accepted' | 'open';

export type RequestAreaWaitingFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | SellersUnavailable;

export interface RequestAreaWaitingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly addressFormats: AddressFormats;
  readonly areas: ServiceAreas;
  readonly waiting: AreaWaitingStore;
  readonly waitingSecrets: AreaWaitingSecrets;
  readonly waitingPolicy: AreaWaitingPolicy;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

const logger = new Logger('SellersAreaWaiting');

/**
 * `sellers.request-area-waiting` (seller sign-up journey PR 1.4): a person asks to be told when Mondapac
 * takes sellers at their postcode. Rule `anonymous`. Each request is a new unconfirmed entry and one mail
 * that asks to confirm the address; an entry the address already has stays until the new one is confirmed.
 * So the work and the answer never tell whether an address is known, and nobody can change what another
 * person asked for. Neither the address nor the postcode is logged.
 */
export class RequestAreaWaiting extends UseCase<
  RequestAreaWaitingInput,
  RequestAreaWaitingAnswer,
  RequestAreaWaitingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.request-area-waiting',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RequestAreaWaitingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RequestAreaWaitingInput,
  ): Promise<Result<RequestAreaWaitingAnswer, RequestAreaWaitingFailure>> {
    const { market } = context;
    if (this.deps.waitingPolicy.pagesOf(market) === null)
      return err({ code: 'sellers.unavailable' });
    // The form shows only while sellers can sign up; so is the route, or a script could send its mails
    // from a Market that is not open yet. The links of mails sent before go on working.
    if (!(await this.deps.waitingPolicy.signUpOpen(context)))
      return err({ code: 'sellers.unavailable' });
    const { consentVersion } = input;
    const email = parseWaitingEmail(input.email);
    const place = await placeOfPostcode(this.deps, context, input.postcode);
    if (!place.ok && place.error.code !== 'validation.failed') return place;
    const fields = [
      ...(email.ok ? [] : [{ path: 'email', code: email.error }]),
      ...(!place.ok && 'fields' in place.error ? place.error.fields : []),
      ...(place.ok && place.value.answer === 'unknown'
        ? [{ path: 'postcode', code: 'format' }]
        : []),
      ...(isAreaWaitingConsentVersion(consentVersion)
        ? []
        : [{ path: 'consentVersion', code: 'unknown' }]),
    ];
    if (!email.ok || !place.ok || !isAreaWaitingConsentVersion(consentVersion) || fields.length > 0)
      return err({ code: 'validation.failed', fields });
    if (place.value.answer === 'open') return ok('open');

    const { waitingSecrets } = this.deps;
    const emailIndex = waitingSecrets.emailIndexOf(market, email.value);
    const allowed = await this.#reserve(
      context,
      input.origin,
      waitingSecrets.emailIndexOf(market, mailboxOf(email.value)),
    );
    if (!allowed.ok) return allowed;
    if (allowed.value === 'address-had-its-mails') return ok('accepted');

    const now = this.deps.clock.now();
    const id: AreaWaitingEntryId = this.deps.ids.next<'AreaWaitingEntry'>();
    const { postcode } = place.value;
    const stored = await failClosed(context, 'request-area-waiting', () =>
      this.deps.unitOfWork.run<void, never>(market, async () => {
        await this.deps.waiting.add(market, {
          ...{ id, email: email.value, emailIndex, postcode, consentVersion },
          createdAt: now,
        });
        await this.deps.outbox.append(context, [
          AreaWaitingRequested.record({
            aggregateId: id,
            aggregateVersion: 1,
            occurredAt: now,
            payload: { entryId: id },
          }),
        ]);
        return ok(undefined);
      }),
    );
    return stored.ok ? ok('accepted') : stored;
  }

  /**
   * The caps, each counted before the next is touched and in this order in every request: a refused
   * place does not use up the mails of an address, and neither uses up those of the Market.
   */
  async #reserve(
    context: CallContext,
    origin: string,
    mailboxIndex: Uint8Array,
  ): Promise<Result<'go' | 'address-had-its-mails', RequestAreaWaitingFailure>> {
    const { market } = context;
    const { unitOfWork, counters, counterKeys, clock } = this.deps;
    const now = clock.now();
    const count = (limits: readonly RateLimit[], subject: string) => {
      const limit = limits[0]!;
      const counted = [{ limit, keyHash: counterKeys.keyOf(market, limit.kind, subject) }];
      return failClosed(context, 'request-area-waiting', async () => {
        const reserved = await unitOfWork.run(market, async () =>
          ok(await counters.reserve(market, counted, now)),
        );
        if (!reserved.ok) throw new Error('area-waiting: the counters failed');
        return {
          count: reserved.value[0]!.count,
          verdict: rateVerdict([limit], reserved.value, now),
        };
      });
    };
    const refused = (cap: 'origin' | 'market', retryAfterSeconds: number) => {
      logger.warn({
        msg: `sellers.request-area-waiting.${cap}-limit`,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'request.throttled', retryAfterSeconds } as const);
    };

    const place = await count(WAITING_ORIGIN_LIMITS, origin);
    if (!place.ok) return place;
    if (!place.value.verdict.allowed) {
      return refused('origin', place.value.verdict.retryAfterSeconds);
    }
    const address = await count(WAITING_ADDRESS_LIMITS, Buffer.from(mailboxIndex).toString('hex'));
    if (!address.ok) return address;
    if (!address.value.verdict.allowed) return ok('address-had-its-mails');
    const all = await count(WAITING_MARKET_LIMITS, market.marketId);
    if (!all.ok) return all;
    if (!all.value.verdict.allowed) return refused('market', all.value.verdict.retryAfterSeconds);
    if (all.value.count === budgetAlertCount(WAITING_MARKET_DAILY)) {
      logger.error({
        msg: 'sellers.request-area-waiting.market-budget-80-percent',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok('go');
  }
}
