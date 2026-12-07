import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SETTINGS_VIEW } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  SELLER_SETTINGS_CHANGES,
  viewSellerAssistantSettings,
  type SellerSettingsFailure,
  type SellerSettingsPage,
} from '../seller-assistant-flow';

/** `assistant.view-seller-assistant-settings`: an admin reads the Market's seller assistant settings. */
export class ViewSellerAssistantSettings extends UseCase<
  Record<string, never>,
  SellerSettingsPage,
  SellerSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.view-seller-assistant-settings',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SellerSettingsPage, SellerSettingsFailure>> {
    const view = await viewSellerAssistantSettings(this.deps, context);
    if (!view.ok) return view;
    const lastChanged = await this.deps.trail.lastChanged(context, SELLER_SETTINGS_CHANGES);
    return ok({ ...view.value, lastChanged });
  }
}
