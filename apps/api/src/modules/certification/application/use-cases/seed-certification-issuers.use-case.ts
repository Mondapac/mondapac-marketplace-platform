import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, uuidV7 } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { IssuerSeededAudit } from '../../domain/audit';
import { issuerNameKey } from '../../domain/registry';
import type { CertificationIssuerSeed, IssuerSeedRepository } from '../ports/issuer-seed';

/** The time part of every seeded issuer id (2026-12-24T00:00:00Z). Changing it changes every id. */
const SEED_ID_UNIX_MS = 1_798_070_400_000;

/**
 * The id of a seeded issuer: the same for the same Market, type and key in every run, so the seed
 * finds an issuer an admin has renamed. In the version 7 layout, the only one `parseId` accepts.
 */
export function seededIssuerId(marketId: string, typeCode: string, key: string): Id<'Issuer'> {
  const digest = createHash('sha256')
    .update(`certification.issuer-seed|${marketId}|${typeCode}|${key}`)
    .digest();
  return uuidV7(SEED_ID_UNIX_MS, new Uint8Array(digest.subarray(0, 10))) as Id<'Issuer'>;
}

export interface SeedCertificationIssuersOutput {
  /** Issuers added by this run; 0 once the Market has them all. */
  readonly created: number;
  /** Types of the starting list that the Market does not have live. */
  readonly skippedTypeCodes: readonly string[];
}

export interface SeedCertificationIssuersFailure {
  readonly code: 'access.denied';
}

export interface SeedCertificationIssuersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly issuers: IssuerSeedRepository;
  readonly seed: CertificationIssuerSeed;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * The starting list of issuers (certification design 5.2; CERT-04). Rule `system`, run per hosted
 * Market by the type seed's job, after the types. It writes the issuers that are missing as
 * `proposed`, without an expert reference, so no certificate can name one until an admin activates
 * it. It only ever creates: an issuer that exists by id or by name key is left alone whatever its
 * name or state. A type that does not exist or is not live is skipped, not a fault. One unit per
 * type: the rows and one `certification.issuer.seeded` audit entry for each.
 */
export class SeedCertificationIssuers extends UseCase<
  Record<string, never>,
  SeedCertificationIssuersOutput,
  SeedCertificationIssuersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.seed-certification-issuers',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SeedCertificationIssuers');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeedCertificationIssuersDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SeedCertificationIssuersOutput, SeedCertificationIssuersFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, issuers, seed, audit, clock } = this.deps;
    let created = 0;
    const skippedTypeCodes: string[] = [];
    for (const list of seed.lists(market)) {
      const done = await unitOfWork.run<number | null, never>(market, async () => {
        const typeId = await issuers.liveTypeId(market, list.typeCode);
        if (typeId === null) return ok(null);
        const added = await issuers.addMissing(
          market,
          typeId,
          list.issuers.map(({ key, displayName }) => ({
            id: seededIssuerId(market.marketId, list.typeCode, key),
            displayName,
            displayNameKey: issuerNameKey(displayName),
          })),
          clock.now(),
        );
        for (const issuerId of added) {
          await audit.record(context, IssuerSeededAudit.entry(issuerId, { after: { typeId } }));
        }
        return ok(added.length);
      });
      if (!done.ok) continue;
      if (done.value === null) skippedTypeCodes.push(list.typeCode);
      else created += done.value;
    }
    if (skippedTypeCodes.length > 0) {
      this.#logger.log({
        msg: 'certification.seed-issuers.type-skipped',
        typeCodes: skippedTypeCodes,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok({ created, skippedTypeCodes });
  }
}
