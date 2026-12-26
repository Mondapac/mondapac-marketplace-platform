import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import type { MailTextDependencies, MailTextFailure } from '../mail-text-editing';
import { countMailTexts, type MailTextCounts } from '../mail-text-list-flow';

/** `notifications.count-mail-texts`: how many emails each view of the list holds. */
export class CountMailTexts extends UseCase<
  Readonly<Record<string, unknown>>,
  MailTextCounts,
  MailTextFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.count-mail-texts',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: Readonly<Record<string, unknown>>,
  ): Promise<Result<MailTextCounts, MailTextFailure>> {
    return countMailTexts(this.deps, context, query ?? {});
  }
}
