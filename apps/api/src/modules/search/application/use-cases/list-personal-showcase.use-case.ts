import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  personalShowcase,
  type PersonalShowcaseDependencies,
  type PersonalShowcaseFailure,
  type PersonalShowcaseInput,
  type PersonalShowcasePage,
} from '../personal-showcase-flow';

export type {
  PersonalShowcaseDependencies,
  PersonalShowcaseFailure,
  PersonalShowcaseInput,
  PersonalShowcasePage,
};

/**
 * `search.list-personal-showcase`: one personal showcase ("for you", "recently viewed";
 * showcases phase 5) filled for the signed-in customer. Rule `own-resources`: the context's
 * customer is the subject of the views; their personalization switch and Global Privacy Control
 * apply. Never cached; never logs or returns an id of the shopper.
 */
export class ListPersonalShowcase extends UseCase<
  PersonalShowcaseInput,
  PersonalShowcasePage,
  PersonalShowcaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.list-personal-showcase',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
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
