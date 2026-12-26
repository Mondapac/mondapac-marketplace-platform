import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ComingUpQuery } from '../../../../platform/work-queue/coming-up';

export const CERTIFICATES_ENDING_READER = Symbol('certification.CertificatesEndingReader');

/** The approved seller certificates whose validity ends at one instant. */
export interface CertificatesEndingAt {
  readonly at: Temporal.Instant;
  readonly count: number;
}

export interface CertificatesEndingReader {
  /**
   * The approved seller certificates that end after `now` and no later than `until`, counted by the
   * instant they end at, earliest first. An end is a midnight in a seller's zone, so there are a
   * few instants a day however many certificates end.
   */
  endingSellerCertificates(
    market: MarketContext,
    query: Pick<ComingUpQuery, 'now' | 'until'>,
  ): Promise<readonly CertificatesEndingAt[]>;
}
