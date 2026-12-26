import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import type { MailTextFailure } from '../mail-text-editing';
import {
  previewMailText,
  type MailTextPreviewDependencies,
  type PreviewInput,
  type MailTextPreview,
} from '../mail-text-preview-flow';

export {
  PREVIEW_SOURCES,
  type MailTextPreview,
  type PreviewSource,
} from '../mail-text-preview-flow';

/** `notifications.preview-mail-text`: an email as its reader would get it, with sample values. */
export class PreviewMailText extends UseCase<PreviewInput, MailTextPreview, MailTextFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.preview-mail-text',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: PreviewInput,
  ): Promise<Result<MailTextPreview, MailTextFailure>> {
    return previewMailText(this.deps, context, input);
  }
}
