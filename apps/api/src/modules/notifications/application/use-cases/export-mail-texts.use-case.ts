import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import {
  exportMailTexts,
  type MailTextListDependencies,
  type MailTextListFailure,
} from '../mail-text-list-flow';

export { MAIL_TEXT_EXPORT_COLUMNS, type MailTextListFailure } from '../mail-text-list-flow';

/** `notifications.export-mail-texts`: the emails of the list, or the chosen ones, as a CSV or XLSX file. */
export class ExportMailTexts extends UseCase<
  Readonly<Record<string, unknown>>,
  ExportFile,
  MailTextListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.export-mail-texts',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: Readonly<Record<string, unknown>>,
  ): Promise<Result<ExportFile, MailTextListFailure>> {
    return exportMailTexts(this.deps, context, query ?? {});
  }
}
