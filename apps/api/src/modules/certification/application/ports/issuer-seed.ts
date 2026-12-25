import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One issuer of a checked-in starting list. It has no state: it is always written `proposed`. */
export interface SeededIssuer {
  /** Permanent within its Market and type; the issuer's id is computed from it. */
  readonly key: string;
  readonly displayName: string;
}

/** The starting issuers of one certification type. */
export interface SeededIssuerList {
  readonly typeCode: string;
  readonly issuers: readonly SeededIssuer[];
}

/** The versioned starting list of issuers per Market; a Market with none gets an empty list. */
export interface CertificationIssuerSeed {
  lists(market: MarketContext): readonly SeededIssuerList[];
}

export const CERTIFICATION_ISSUER_SEED = Symbol('CERTIFICATION_ISSUER_SEED');

/** What the seed writes for one issuer. */
export interface NewSeededIssuer {
  readonly id: Id<'Issuer'>;
  readonly displayName: string;
  readonly displayNameKey: string;
}

/** The writes the issuer seed needs, inside the caller's unit. Nothing here changes a row. */
export interface IssuerSeedRepository {
  /** The id of the Market's live (active or inactive) type with this code, or null. */
  liveTypeId(market: MarketContext, code: string): Promise<Id<'CertificationType'> | null>;
  /**
   * Inserts, `proposed`, each issuer whose id and whose name key within the type are both free,
   * and answers the ids inserted. A taken one is left exactly as it is, also when another run
   * writes it at the same moment.
   */
  addMissing(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
    issuers: readonly NewSeededIssuer[],
    createdAt: Temporal.Instant,
  ): Promise<readonly Id<'Issuer'>[]>;
}

export const ISSUER_SEED_REPOSITORY = Symbol('ISSUER_SEED_REPOSITORY');
