import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_BLOCK_MANAGE } from '../../contracts/permissions';
import {
  releaseMailBlock,
  type MailDeliveryDependencies,
  type MailBlockFailure,
} from '../mail-delivery-flow';

/** `notifications.release-mail-block`: mail may go to the address again. */
export class ReleaseMailBlock extends UseCase<
  { readonly address?: unknown },
  { readonly released: boolean },
  MailBlockFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.release-mail-block',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_BLOCK_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailDeliveryDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly address?: unknown }) {
    return releaseMailBlock(this.deps, context, input);
  }
}
