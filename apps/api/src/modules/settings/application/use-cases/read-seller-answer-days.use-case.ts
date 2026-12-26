import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLER_ANSWER_DAYS_CODE } from '../../domain/definitions';
import type { AnswerDaysAtStart } from '../seller-sign-up-switch';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

/**
 * `settings.read-seller-answer-days`: within how many business days an application is answered
 * (ADR-0071 decision 5), for `sellers` when a seller submits one; the gate reads it as an anonymous
 * actor, and sellers are told it anyway. Without a row it is the Market config value. An unreadable
 * store, an invalid stored value or a Market without the config section is `settings.unavailable`,
 * never a guess.
 */
export class ReadSellerAnswerDays extends UseCase<
  Record<string, never>,
  number,
  { readonly code: 'settings.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-seller-answer-days',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly atStart: AnswerDaysAtStart,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<number, { readonly code: 'settings.unavailable' }>> {
    const start = this.atStart(context.market);
    const stored = await readStoredSettings(this.deps, context, [SELLER_ANSWER_DAYS_CODE], {
      strict: true,
    });
    if (start === undefined || stored === null) return err({ code: 'settings.unavailable' });
    return ok(Number(stored[SELLER_ANSWER_DAYS_CODE] ?? start));
  }
}
