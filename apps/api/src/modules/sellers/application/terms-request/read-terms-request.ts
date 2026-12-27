import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { ok } from '@mondapac/shared-kernel';
import type { Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { stopsSales } from '../../domain/terms-request';
import type {
  TermsAcceptancePolicy,
  TermsRequestRecord,
  TermsRequestRepository,
} from '../ports/terms-requests';

export interface TermsRequestReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly termsRequests: TermsRequestRepository;
  readonly termsPolicy: TermsAcceptancePolicy;
  readonly clock: Clock;
}

/** Where a seller stands with the Seller terms. */
export interface TermsRequestView {
  /**
   * `none`: nothing is asked of it now. `asked`: it is asked, and sells. `stopped`: it did not accept
   * in time, and buyers cannot buy from it.
   */
  readonly state: 'none' | 'asked' | 'stopped';
  /** What is asked now; null when `none`. */
  readonly request: {
    readonly versionNo: number;
    readonly askedAt: Temporal.Instant;
    /** The first moment after the last day to accept, in `timeZone`. */
    readonly dueAt: Temporal.Instant;
    readonly timeZone: string;
    /** Sales stop at `dueAt`; false: it is only a reminder. */
    readonly stops: boolean;
    /** The mail that asks went out; until then nothing stops. */
    readonly told: boolean;
  } | null;
}

const NONE: TermsRequestView = { state: 'none', request: null };

export function latestTermsRequest(
  deps: Pick<TermsRequestReadDependencies, 'unitOfWork' | 'termsRequests'>,
  market: MarketContext,
  sellerId: Id<'Seller'>,
): Promise<TermsRequestRecord | null> {
  return deps.unitOfWork
    .run(market, async () => ok(await deps.termsRequests.latestOf(market, sellerId)), {
      readOnly: true,
    })
    .then((read) => {
      if (!read.ok) throw new Error('the request to accept the Seller terms could not be read');
      return read.value;
    });
}

/**
 * The state of the seller's last request, with the rule as it is now, as the may-sell contract reads
 * it: the panel never says that sales are stopped when they are not. A fault throws.
 */
export async function termsRequestViewOf(
  deps: Pick<TermsRequestReadDependencies, 'termsPolicy' | 'clock'>,
  context: CallContext,
  latest: TermsRequestRecord | null,
): Promise<TermsRequestView> {
  if (latest === null || latest.acceptedAt !== null || latest.closedAt !== null) return NONE;
  const { whenNew } = await deps.termsPolicy.rule(context);
  // The job closes the request within minutes.
  if (whenNew === 'not-asked') return NONE;
  const stops = latest.stops && whenNew === 'stop-sales';
  const { versionNo, askedAt, dueAt, timeZone } = latest;
  return {
    state: stops && stopsSales(latest, deps.clock.now()) ? 'stopped' : 'asked',
    request: { versionNo, askedAt, dueAt, timeZone, stops, told: latest.toldAt !== null },
  };
}
