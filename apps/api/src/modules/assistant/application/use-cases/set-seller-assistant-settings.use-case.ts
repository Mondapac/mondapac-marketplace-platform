import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SETTINGS_MANAGE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  SELLER_SETTINGS_CHANGES,
  setSellerAssistantSettings,
  type SellerSettingsFailure,
  type SellerSettingsPage,
} from '../seller-assistant-flow';

interface Input {
  readonly settings: unknown;
  readonly expectedVersion: unknown;
  readonly reason?: unknown;
}

/**
 * `assistant.set-seller-assistant-settings`: a senior admin replaces the Market's seller assistant
 * settings (protected key `assistant.settings.manage`; a fresh two-step code for every change but
 * switching it off, which needs a reason instead).
 */
export class SetSellerAssistantSettings extends UseCase<
  Input,
  SellerSettingsPage,
  SellerSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.set-seller-assistant-settings',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SETTINGS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<SellerSettingsPage, SellerSettingsFailure>> {
    const result = await setSellerAssistantSettings(this.deps, context, input);
    if (result.ok || result.error.code === 'assistant.conflict') {
      const lastChanged = await this.deps.trail.lastChanged(context, SELLER_SETTINGS_CHANGES);
      return result.ok
        ? ok({ ...result.value, lastChanged })
        : err({ code: 'assistant.conflict', lastChanged });
    }
    return result;
  }
}
