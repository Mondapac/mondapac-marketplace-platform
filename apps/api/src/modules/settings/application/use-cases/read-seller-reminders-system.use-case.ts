import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLER_REMINDERS_CODE } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

export type SellerRemindersFailure =
  { readonly code: 'access.denied' } | { readonly code: 'settings.unavailable' };

/**
 * `settings.read-seller-reminders-system`: whether unfinished applications are reminded by mail (seller
 * sign-up journey PR 4.1), for the hourly job of `sellers`. Off without a row; a store that cannot be
 * read or a stored value the definition does not allow is `settings.unavailable`, never a guess.
 */
export class ReadSellerRemindersSystem extends UseCase<
  Record<string, never>,
  boolean,
  SellerRemindersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-seller-reminders-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<boolean, SellerRemindersFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const stored = await readStoredSettings(this.deps, context, [SELLER_REMINDERS_CODE], {
      strict: true,
    });
    return stored === null
      ? err({ code: 'settings.unavailable' })
      : ok(stored[SELLER_REMINDERS_CODE] === 'on');
  }
}
