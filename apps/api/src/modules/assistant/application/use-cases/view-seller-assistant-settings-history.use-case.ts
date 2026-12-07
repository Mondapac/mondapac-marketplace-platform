import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  ChangeHistoryFailure,
  ChangeHistoryInput,
  ChangeHistoryPage,
} from '../../../../platform/audit/change-trail';
import { ASSISTANT_SETTINGS_VIEW } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import { SELLER_SETTINGS_CHANGES } from '../seller-assistant-flow';

/**
 * `assistant.view-seller-assistant-settings-history`: the changes of the Market's seller assistant
 * settings, newest first, from the `assistant.seller-settings.changed` audit rows (when, who, the
 * names of the fields that changed; never a value). Same gate as the card.
 */
export class ViewSellerAssistantSettingsHistory extends UseCase<
  ChangeHistoryInput,
  ChangeHistoryPage,
  ChangeHistoryFailure | { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.view-seller-assistant-settings-history',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ChangeHistoryInput,
  ): Promise<Result<ChangeHistoryPage, ChangeHistoryFailure | { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return Promise.resolve(err({ code: 'access.denied' } as const));
    }
    return this.deps.trail.history(context, SELLER_SETTINGS_CHANGES, input ?? {});
  }
}
