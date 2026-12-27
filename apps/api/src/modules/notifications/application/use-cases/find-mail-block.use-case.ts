import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_BLOCK_MANAGE } from '../../contracts/permissions';
import {
  findMailBlock,
  type MailDeliveryDependencies,
  type MailBlockFailure,
  type MailBlockView,
} from '../mail-delivery-flow';

export type { MailBlockView };

/** `notifications.find-mail-block`: whether one address gets no mail, and why. By the whole address only. */
export class FindMailBlock extends UseCase<
  { readonly address?: unknown },
  MailBlockView,
  MailBlockFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.find-mail-block',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_BLOCK_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailDeliveryDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly address?: unknown }) {
    return findMailBlock(this.deps, context, input);
  }
}
