import type { UseCaseGate } from '../../src/platform/authz';
import { MembershipsFacadeImplementation } from '../../src/modules/memberships/presentation/memberships.facade';
import type { MembershipsDependencies } from '../../src/modules/memberships/application/memberships-dependencies';
import { ListProgramChoices } from '../../src/modules/memberships/application/use-cases/list-program-choices.use-case';
import { ReadOwnEntitlements } from '../../src/modules/memberships/application/use-cases/read-own-entitlements.use-case';
import { ReadPreviewProgram } from '../../src/modules/memberships/application/use-cases/read-preview-program.use-case';
import { ReadPublicProgram } from '../../src/modules/memberships/application/use-cases/read-public-program.use-case';
import { ReadSellerEntitlements } from '../../src/modules/memberships/application/use-cases/read-seller-entitlements.use-case';

/** The memberships facade over one dependency object, as the module builds it. */
export const facadeOf = (gate: UseCaseGate, deps: MembershipsDependencies) =>
  new MembershipsFacadeImplementation(
    new ReadOwnEntitlements(gate, deps),
    new ReadSellerEntitlements(gate, deps),
    new ReadPublicProgram(gate, deps),
    new ReadPreviewProgram(gate, deps),
    new ListProgramChoices(gate, deps),
  );
