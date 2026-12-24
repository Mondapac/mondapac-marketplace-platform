import type { UseCaseGate } from '../../src/platform/authz';
import type { MembershipsDependencies } from '../../src/modules/memberships/application/memberships-dependencies';
import { ListProgramChoices } from '../../src/modules/memberships/application/use-cases/list-program-choices.use-case';
import { ReadBuyerLevel } from '../../src/modules/memberships/application/use-cases/read-buyer-level.use-case';
import { ReadMemberBenefits } from '../../src/modules/memberships/application/use-cases/read-member-benefits.use-case';
import { ReadOwnBuyerLevel } from '../../src/modules/memberships/application/use-cases/read-own-buyer-level.use-case';
import { ReadOwnEntitlements } from '../../src/modules/memberships/application/use-cases/read-own-entitlements.use-case';
import { ReadOwnMemberBenefits } from '../../src/modules/memberships/application/use-cases/read-own-member-benefits.use-case';
import { ReadPreviewProgram } from '../../src/modules/memberships/application/use-cases/read-preview-program.use-case';
import { ReadPublicProgram } from '../../src/modules/memberships/application/use-cases/read-public-program.use-case';
import { ReadSellerEntitlements } from '../../src/modules/memberships/application/use-cases/read-seller-entitlements.use-case';
import { MembershipsFacadeImplementation } from '../../src/modules/memberships/presentation/memberships.facade';

/** The memberships facade over one dependency object, as the module builds it. */
export const facadeOf = (gate: UseCaseGate, deps: MembershipsDependencies) =>
  new MembershipsFacadeImplementation({
    own: new ReadOwnEntitlements(gate, deps),
    ofSeller: new ReadSellerEntitlements(gate, deps),
    ownLevel: new ReadOwnBuyerLevel(gate, deps),
    levelOf: new ReadBuyerLevel(gate, deps),
    ownBenefits: new ReadOwnMemberBenefits(gate, deps),
    benefitsOf: new ReadMemberBenefits(gate, deps),
    program: new ReadPublicProgram(gate, deps),
    preview: new ReadPreviewProgram(gate, deps),
    choices: new ListProgramChoices(gate, deps),
  });
