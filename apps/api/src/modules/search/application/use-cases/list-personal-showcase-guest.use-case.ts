import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  personalShowcase,
  type PersonalShowcaseDependencies,
  type PersonalShowcaseFailure,
  type PersonalShowcaseInput,
  type PersonalShowcasePage,
} from '../personal-showcase-flow';

/**
 * `search.list-personal-showcase-guest`: one personal showcase filled for a guest, from the
 * engagement guest cookie's views, only with `Engagement-Consent: granted` and without Global
 * Privacy Control (otherwise there are no views and nothing is shown). Rule `anonymous`. Never
 * cached; the cookie is never logged or returned.
 */
export class ListPersonalShowcaseGuest extends UseCase<
  PersonalShowcaseInput,
  PersonalShowcasePage,
  PersonalShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.list-personal-showcase-guest',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PersonalShowcaseDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: PersonalShowcaseInput,
  ): Promise<Result<PersonalShowcasePage, PersonalShowcaseFailure>> {
    return personalShowcase(this.deps, context, input);
  }
}
