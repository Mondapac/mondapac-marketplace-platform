import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { SELLER_PURGE_MARK, type SellerPurgeMark } from '../../sellers';
import { DOCUMENT_VAULT, type DocumentVault } from '../application/ports/document-ports';
import {
  SELLER_DRAFT_CERTIFICATES,
  type SellerDraftCertificates,
} from '../application/ports/seller-draft-certificates';
import { PurgeSellerCertificates } from '../application/use-cases/purge-seller-certificates.use-case';
import { SellerDraftWorkQuery } from '../application/use-cases/seller-draft-work.use-case';
import {
  CERTIFICATION_SELLER_DRAFTS_FACADE,
  type CertificationSellerDraftsFacade,
} from '../contracts/certification-seller-drafts.facade';
import { PrismaSellerDraftCertificates } from './prisma-seller-draft-certificates';

/** What the purge of abandoned seller applications asks and deletes (sellers design 8.4). */
export const sellerPurgeProviders: readonly Provider[] = [
  {
    provide: SELLER_DRAFT_CERTIFICATES,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerDraftCertificates =>
      new PrismaSellerDraftCertificates(prisma),
  },
  {
    provide: SellerDraftWorkQuery,
    inject: [USE_CASE_GATE, UNIT_OF_WORK, SELLER_DRAFT_CERTIFICATES],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: UnitOfWork,
      draftCertificates: SellerDraftCertificates,
    ) => new SellerDraftWorkQuery(gate, { unitOfWork, draftCertificates }),
  },
  {
    provide: CERTIFICATION_SELLER_DRAFTS_FACADE,
    inject: [SellerDraftWorkQuery],
    useFactory: (work: SellerDraftWorkQuery): CertificationSellerDraftsFacade => ({
      sellerDraftWork: (context, sellerIds) => work.execute(context, { sellerIds }),
    }),
  },
  {
    provide: PurgeSellerCertificates,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      SELLER_DRAFT_CERTIFICATES,
      SELLER_PURGE_MARK,
      DOCUMENT_VAULT,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: UnitOfWork,
      draftCertificates: SellerDraftCertificates,
      purgeMark: SellerPurgeMark,
      vault: DocumentVault,
      clock: Clock,
    ) =>
      new PurgeSellerCertificates(gate, { unitOfWork, draftCertificates, purgeMark, vault, clock }),
  },
];
