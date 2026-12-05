import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_ALL_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

/**
 * The Market's stored buyer reviews settings, `code -> value`, for `reviews` (reviews v2 phase 0).
 * A code with no row is absent: reviews then uses the Market config value (the initial value). A
 * stored value the definition no longer allows is the safe value.
 */
export type ReviewsStoredSettings = Readonly<Record<string, string>>;

export type Unavailable = { readonly code: 'settings.unavailable' };

/** The stored rows in one go, for both twins. */
export async function readReviewsStoredSettings(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<Result<ReviewsStoredSettings, Unavailable>> {
  const values = await readStoredSettings(deps, context, REVIEWS_ALL_CODES);
  return values === null ? err({ code: 'settings.unavailable' }) : ok(values);
}

/**
 * `settings.read-reviews-settings`: for any request of the Market (guest, buyer, seller, admin);
 * the gate reads it as an anonymous actor and none of it is secret. An unreadable store is
 * `settings.unavailable`: reviews then fails closed (unavailable), never "off" by guess.
 */
export class ReadReviewsSettings extends UseCase<
  Record<string, never>,
  ReviewsStoredSettings,
  Unavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-reviews-settings',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return readReviewsStoredSettings(this.deps, context);
  }
}
