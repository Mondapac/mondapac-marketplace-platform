import type { CallContext, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  lastMomentOf,
  type ComingUp,
  type ComingUpQuery,
} from '../../../../platform/work-queue/coming-up';
import {
  countAdminWorkQueue,
  type WorkQueueCountDependencies,
} from '../../../../platform/work-queue/count-work-queue';
import type { CertificatesEnding } from '../../contracts/certification-work-queue.facade';
import { CERTIFICATION_SELLER_CERTIFICATE_VIEW } from '../../contracts/permissions';
import type { CertificatesEndingReader } from '../ports/certificates-ending.reader';

export interface ListCertificatesEndingDependencies extends WorkQueueCountDependencies<CertificatesEndingReader> {
  /** The Market's IANA zone (Market configuration): the days are the Market's. */
  readonly zoneOf: (market: MarketContext) => string;
}

/**
 * `certification.list-certificates-ending` (dashboard plan PR 3): how many approved seller
 * certificates end on each Market day of the window, for the admin dashboard's "Next 7 days".
 * Counts only: no seller, type or certificate leaves the module. Key
 * `certification.seller-certificate.view`, platform admins acting as themselves only.
 */
export class ListCertificatesEnding extends UseCase<
  ComingUpQuery,
  ComingUp<CertificatesEnding>,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.list-certificates-ending',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_SELLER_CERTIFICATE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ListCertificatesEndingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: ComingUpQuery,
  ): Promise<Result<ComingUp<CertificatesEnding>, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, async (reader) => {
      const zone = this.deps.zoneOf(context.market);
      const days = new Map<string, { at: Temporal.Instant; count: number }>();
      for (const { at, count } of await reader.endingSellerCertificates(context.market, query)) {
        const day = lastMomentOf(at).toZonedDateTimeISO(zone).toPlainDate().toString();
        const known = days.get(day);
        // Earliest first, so a day keeps the instant its first certificates end at.
        if (known === undefined) days.set(day, { at, count });
        else known.count += count;
      }
      return { items: [...days.values()].slice(0, query.limit), total: days.size };
    });
  }
}
