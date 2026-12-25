import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  CERTIFICATION_ISSUER_SEED,
  ISSUER_SEED_REPOSITORY,
  type CertificationIssuerSeed,
  type IssuerSeedRepository,
} from '../application/ports/issuer-seed';
import { SeedCertificationIssuers } from '../application/use-cases/seed-certification-issuers.use-case';
import { PrismaIssuerSeedRepository } from './prisma-issuer-seed.repository';
import { CheckedInIssuerSeed } from './seed/checked-in-issuer-seed';

/** The starting list of issuers (certification design 5.2): its files, its store, its use case. */
export const issuerSeedProviders: readonly Provider[] = [
  {
    provide: CERTIFICATION_ISSUER_SEED,
    useFactory: (): CertificationIssuerSeed => new CheckedInIssuerSeed(),
  },
  {
    provide: ISSUER_SEED_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): IssuerSeedRepository =>
      new PrismaIssuerSeedRepository(prisma),
  },
  {
    provide: SeedCertificationIssuers,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ISSUER_SEED_REPOSITORY,
      CERTIFICATION_ISSUER_SEED,
      AUDIT_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: UnitOfWork,
      issuers: IssuerSeedRepository,
      seed: CertificationIssuerSeed,
      audit: AuditWriter,
      clock: Clock,
    ) => new SeedCertificationIssuers(gate, { unitOfWork, issuers, seed, audit, clock }),
  },
];
