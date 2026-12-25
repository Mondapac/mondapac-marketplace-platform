import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ContentRef } from '../../domain/content';
import {
  contentTimes,
  type ContentTimes,
  type ContentTimesDependencies,
} from '../content-times-flow';

/**
 * `marketing.view-content-times-system`: `view-content-times` for the system actor, which the `anonymous` rule
 * never admits. Same read, same answer. In-process only.
 */
export class ViewContentTimesSystem extends UseCase<
  { readonly refs: readonly ContentRef[] },
  ContentTimes,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-content-times-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentTimesDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, { refs }: { readonly refs: readonly ContentRef[] }) {
    return contentTimes(this.deps, context, refs);
  }
}
