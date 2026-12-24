import type { UseCaseGate } from '../../src/platform/authz';
import type { MembershipsDependencies } from '../../src/modules/memberships/application/memberships-dependencies';
import { ReadBuyerLevel } from '../../src/modules/memberships/application/use-cases/read-buyer-level.use-case';
import { ReadMemberBenefits } from '../../src/modules/memberships/application/use-cases/read-member-benefits.use-case';
import { ReadOwnBuyerLevel } from '../../src/modules/memberships/application/use-cases/read-own-buyer-level.use-case';
import { ReadOwnEntitlements } from '../../src/modules/memberships/application/use-cases/read-own-entitlements.use-case';
import { ReadOwnMemberBenefits } from '../../src/modules/memberships/application/use-cases/read-own-member-benefits.use-case';
import { ReadSellerEntitlements } from '../../src/modules/memberships/application/use-cases/read-seller-entitlements.use-case';
import { MembershipsFacadeImplementation } from '../../src/modules/memberships/presentation/memberships.facade';

/** The facade over one set of dependencies, for tests. */
export const facadeOver = (gate: UseCaseGate, deps: MembershipsDependencies) =>
  new MembershipsFacadeImplementation({
    own: new ReadOwnEntitlements(gate, deps),
    ofSeller: new ReadSellerEntitlements(gate, deps),
    ownLevel: new ReadOwnBuyerLevel(gate, deps),
    levelOf: new ReadBuyerLevel(gate, deps),
    ownBenefits: new ReadOwnMemberBenefits(gate, deps),
    benefitsOf: new ReadMemberBenefits(gate, deps),
  });
