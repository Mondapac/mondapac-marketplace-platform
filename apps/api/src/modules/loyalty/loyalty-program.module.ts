import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  changeActorSourceOf,
  IDENTITY_FACADE,
  IdentityModule,
  type IdentityFacade,
} from '../identity';
import { MEMBERSHIPS_FACADE, MembershipsModule, type MembershipsFacade } from '../memberships';
import { REPORTING_KPI_FACADE, ReportingModule, type ReportingKpiFacade } from '../reporting';
import { PROGRAM_PEERS } from './application/ports/program-peers';
import { FacadeProgramPeers } from './infrastructure/facade-program-peers';
import type { LateBoundProgramPeers } from './infrastructure/late-bound-program-peers';
import { LoyaltyModule } from './loyalty.module';

/**
 * Binds what the admin side of the points program asks (marketing PR 6.2): the plans of the buyers'
 * club, the sales of the last 30 days and the names of the admins. A module of its own because
 * `LoyaltyModule` stays a leaf: memberships and reporting reach customers, and customers imports
 * loyalty. Registered in `BINDING_MODULES` in `modules/index.ts` and not exported from the entry
 * point, like `LoyaltyOrderEventsModule`.
 */
@Module({ imports: [LoyaltyModule, IdentityModule, MembershipsModule, ReportingModule] })
export class LoyaltyProgramModule implements OnModuleInit {
  constructor(
    @Inject(PROGRAM_PEERS) private readonly peers: LateBoundProgramPeers,
    @Inject(MEMBERSHIPS_FACADE) private readonly memberships: MembershipsFacade,
    @Inject(REPORTING_KPI_FACADE) private readonly reporting: ReportingKpiFacade,
    @Inject(IDENTITY_FACADE) private readonly identity: IdentityFacade,
  ) {}

  onModuleInit(): void {
    this.peers.bind(
      new FacadeProgramPeers(this.memberships, this.reporting, changeActorSourceOf(this.identity)),
    );
  }
}
