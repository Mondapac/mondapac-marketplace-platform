import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ContentRef } from '../../domain/content';
import {
  contentTimes,
  type ContentTimes,
  type ContentTimesDependencies,
} from '../content-times-flow';

/**
 * `marketing.view-content-times`: the campaign times that decide whether buyers see a popup, slide or
 * showcase now (marketing plan PR 4.2, part 2). Rule `anonymous`: only instants, by ids the caller
 * already holds; no name, state or id of a campaign. In-process only.
 */
export class ViewContentTimes extends UseCase<
  { readonly refs: readonly ContentRef[] },
  ContentTimes,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-content-times',
    rule: { kind: 'anonymous' },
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
