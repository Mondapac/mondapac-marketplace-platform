import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { ProgramDependencies, ProgramFailure } from '../program-dependencies';
import { previewProgram, type DraftInput, type ProgramPreview } from '../program-flow';

export type { ProgramPreview };

type Input = DraftInput;

/** `loyalty.preview-program`: the cost of a draft and what it takes away from buyers. Saves nothing. */
export class PreviewProgram extends UseCase<Input, ProgramPreview, ProgramFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.preview-program',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProgramDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<ProgramPreview, ProgramFailure>> {
    return previewProgram(this.deps, context, input);
  }
}
