import type { FactoryProvider } from '@nestjs/common';
import {
  TEAM_ACCESS_REPOSITORY,
  type TeamAccessRepository,
} from '../../application/ports/team-access.repository';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../../platform/subject-keys/subject-key-service';
import {
  ACCESS_DECISION_REPOSITORY,
  type AccessDecisionRepository,
} from '../../application/ports/access-decision.repository';
import {
  REAPPLY_ALLOWANCE_REPOSITORY,
  type ReapplyAllowanceRepository,
} from '../../application/ports/reapply-allowance.repository';
import { PURGED_APPLICATIONS } from '../../application/ports/purged-applications';
import { IDENTITY_SELLER_PURGE_MARK } from '../../contracts/seller-purge-mark.binding';
import { ROLE_SEED, type RoleSeed } from '../../application/ports/role-seed';
import {
  SELLER_ACCESS_REPOSITORY,
  type SellerAccessRepository,
} from '../../application/ports/seller-access.repository';
import {
  ROLE_ASSIGNMENT_REPOSITORY,
  ROLE_REPOSITORY,
  SELLER_MEMBERSHIP_REPOSITORY,
  type RoleAssignmentRepository,
  type RoleRepository,
  type SellerMembershipRepository,
} from '../../application/ports/seller-team.repository';
import {
  SELLER_TEAM_READER,
  type SellerTeamReader,
} from '../../application/ports/seller-team-reader';
import {
  STEP_UP_REPOSITORY,
  type StepUpRepository,
} from '../../application/ports/step-up.repository';
import { CheckedInRoleSeed } from '../seed/checked-in-role-seed';
import { LateBoundPurgedApplications } from './late-bound-purged-applications';
import { PrismaAccessDecisionRepository } from './prisma-access-decision.repository';
import { PrismaReapplyAllowanceRepository } from './prisma-reapply-allowance.repository';
import { PrismaSellerAccessRepository } from './prisma-seller-access.repository';
import { PrismaStepUpRepository } from './prisma-step-up.repository';
import { PrismaSellerTeamReader } from './prisma-seller-team.reader';
import {
  PrismaRoleAssignmentRepository,
  PrismaRoleRepository,
  PrismaTeamAccessRepository,
  PrismaSellerMembershipRepository,
} from './prisma-seller-team.repository';

/**
 * Binds the seller access, membership, role and assignment ports of slice 5, the access decisions
 * of slice 9, and the role seed. They live in
 * `infrastructure/` because only this layer may reach `PrismaService` and the SubjectKeyService
 * (dependency-cruiser `persistence-internals-are-private`, `subject-keys-only-in-infrastructure`).
 */
export const sellerProviders: readonly FactoryProvider[] = [
  {
    provide: STEP_UP_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): StepUpRepository => new PrismaStepUpRepository(prisma),
  },
  {
    provide: SELLER_ACCESS_REPOSITORY,
    inject: [PrismaService, SUBJECT_KEY_SERVICE],
    useFactory: (prisma: PrismaService, subjectKeys: SubjectKeyService): SellerAccessRepository =>
      new PrismaSellerAccessRepository(prisma, subjectKeys),
  },
  {
    // Slice 9: the decisions, their reasons sealed under the seller's key (data design 3.11).
    provide: ACCESS_DECISION_REPOSITORY,
    inject: [PrismaService, SUBJECT_KEY_SERVICE],
    useFactory: (prisma: PrismaService, subjectKeys: SubjectKeyService): AccessDecisionRepository =>
      new PrismaAccessDecisionRepository(prisma, subjectKeys),
  },
  {
    // Sellers design R-7: one more application, its reason sealed as a decision's.
    provide: REAPPLY_ALLOWANCE_REPOSITORY,
    inject: [PrismaService, SUBJECT_KEY_SERVICE],
    useFactory: (
      prisma: PrismaService,
      subjectKeys: SubjectKeyService,
    ): ReapplyAllowanceRepository => new PrismaReapplyAllowanceRepository(prisma, subjectKeys),
  },
  {
    // Whether sellers purged the application (sellers design 8.4).
    provide: PURGED_APPLICATIONS,
    useFactory: () => new LateBoundPurgedApplications(),
  },
  // What sellers binds the mark through (restricted contract).
  {
    provide: IDENTITY_SELLER_PURGE_MARK,
    inject: [PURGED_APPLICATIONS],
    useFactory: (purged: LateBoundPurgedApplications) => purged,
  },
  {
    // Slice 11: the seller team list's member read.
    provide: SELLER_TEAM_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerTeamReader => new PrismaSellerTeamReader(prisma),
  },
  {
    provide: SELLER_MEMBERSHIP_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerMembershipRepository =>
      new PrismaSellerMembershipRepository(prisma),
  },
  {
    provide: ROLE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RoleRepository => new PrismaRoleRepository(prisma),
  },
  {
    // Seller panel upgrade 0.3: the team access revision each store has reached.
    provide: TEAM_ACCESS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TeamAccessRepository =>
      new PrismaTeamAccessRepository(prisma),
  },
  {
    provide: ROLE_ASSIGNMENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RoleAssignmentRepository =>
      new PrismaRoleAssignmentRepository(prisma),
  },
  {
    // The checked-in seed, checked at boot (identity design 5.6).
    provide: ROLE_SEED,
    useFactory: (): RoleSeed => new CheckedInRoleSeed(),
  },
];
