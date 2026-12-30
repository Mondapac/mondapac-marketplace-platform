import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  changeActorSourceOf,
  IDENTITY_FACADE,
  IdentityModule,
  type IdentityFacade,
} from '../identity';
import { MEMBERSHIPS_FACADE, MembershipsModule, type MembershipsFacade } from '../memberships';
import { REPORTING_KPI_FACADE, ReportingModule, type ReportingKpiFacade } from '../reporting';
import { MEMBER_PEERS } from './application/ports/member-peers';
import { PROGRAM_PEERS } from './application/ports/program-peers';
import { FacadeMemberPeers } from './infrastructure/facade-member-peers';
import { FacadeProgramPeers } from './infrastructure/facade-program-peers';
import type { LateBoundMemberPeers } from './infrastructure/late-bound-member-peers';
import type { LateBoundProgramPeers } from './infrastructure/late-bound-program-peers';
import { LoyaltyModule } from './loyalty.module';

/**
 * Binds what the admin side of the points program asks (marketing PR 6.2): the plans of the buyers'
 * club, the sales of the last 30 days, the names of the admins and who the members are (PR 6.6). A module of its own because
 * `LoyaltyModule` stays a leaf: memberships and reporting reach customers, and customers imports
 * loyalty. Registered in `BINDING_MODULES` in `modules/index.ts` and not exported from the entry
 * point, like `LoyaltyOrderEventsModule`.
 */
@Module({ imports: [LoyaltyModule, IdentityModule, MembershipsModule, ReportingModule] })
export class LoyaltyProgramModule implements OnModuleInit {
  constructor(
    @Inject(PROGRAM_PEERS) private readonly peers: LateBoundProgramPeers,
    @Inject(MEMBER_PEERS) private readonly people: LateBoundMemberPeers,
    @Inject(MEMBERSHIPS_FACADE) private readonly memberships: MembershipsFacade,
    @Inject(REPORTING_KPI_FACADE) private readonly reporting: ReportingKpiFacade,
    @Inject(IDENTITY_FACADE) private readonly identity: IdentityFacade,
  ) {}

  onModuleInit(): void {
    this.people.bind(new FacadeMemberPeers(this.identity));
    this.peers.bind(
      new FacadeProgramPeers(
        this.memberships,
        this.reporting,
        changeActorSourceOf(this.identity),
        this.identity,
      ),
    );
  }
}
