import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_VIEW } from '../../contracts/permissions';
import type { ProgramDependencies, ProgramFailure } from '../program-dependencies';
import { viewProgram, type ProgramView } from '../program-flow';

export type { ProgramFailure, ProgramView };

type Input = void;

/** `loyalty.view-program`: what is published, what waits to start, and within what an admin sets it. */
export class ViewProgram extends UseCase<Input, ProgramView, ProgramFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-program',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProgramDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<ProgramView, ProgramFailure>> {
    return viewProgram(this.deps, context);
  }
}
