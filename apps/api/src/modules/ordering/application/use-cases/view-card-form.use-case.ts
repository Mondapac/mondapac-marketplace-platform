import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CardForm, CardFormKeys } from '../ports/card-form-keys';

/**
 * `ordering.view-card-form`: the public half of the card payment's keys, for the storefront's card
 * fields (ADR-0080). Every buyer's browser gets these two values anyway, so anyone may ask; nothing
 * secret is in the answer, and nothing of the caller is read or stored.
 */
export class ViewCardForm extends UseCase<Record<string, never>, CardForm, never> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.view-card-form',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly keys: CardFormKeys,
  ) {
    super(gate);
  }

  protected handle(_context: CallContext): Promise<Result<CardForm, never>> {
    return Promise.resolve(ok(this.keys.now()));
  }
}
