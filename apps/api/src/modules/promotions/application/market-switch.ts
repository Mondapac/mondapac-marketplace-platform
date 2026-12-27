import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { NestedUnitOfWorkError } from '../../../platform/unit-of-work/errors';
import type { PromotionsDependencies } from './promotions-dependencies';
import type { PromotionsSettings } from './ports/promotions-policy';

export type SwitchFailure =
  { readonly code: 'promotions.disabled' } | { readonly code: 'promotions.unavailable' };

/**
 * The settings with the limits in force; null when the Market has none or they cannot be read. Opens a
 * read-only unit, so never call it inside one.
 */
export async function settingsInForce(
  { policy }: Pick<PromotionsDependencies, 'policy'>,
  { market }: CallContext,
): Promise<PromotionsSettings | null> {
  try {
    return await policy.inForce(market);
  } catch (error) {
    // A caller inside a unit is a fault of this code, not an outage.
    if (error instanceof NestedUnitOfWorkError) throw error;
    // Logged by the reader. Fail closed: no discount is counted with a limit nobody knows.
    return null;
  }
}

/**
 * Whether promotions are on, in a read-only unit of its own. A switch that cannot be read is not "off":
 * it fails closed as unavailable (503), so an outage is not mistaken for the Market's choice.
 */
export async function switchOf(
  { unitOfWork, settings }: Pick<PromotionsDependencies, 'unitOfWork' | 'settings'>,
  { market }: CallContext,
): Promise<'active' | 'off' | 'unavailable'> {
  const row = await unitOfWork.run(market, async () => ok(await settings.find(market)), {
    readOnly: true,
  });
  if (!row.ok) return 'unavailable';
  return row.value?.status === 'active' ? 'active' : 'off';
}

/**
 * The Market's promotions settings while promotions are on. No settings in Market config is
 * `promotions.unavailable` (fail closed), and so are limits that cannot be read; a Market with no
 * switch row, or `off`, is `promotions.disabled`. The switch comes first: a Market that has promotions
 * off never depends on its limits. Opens read-only units, so call it before a read-write unit of the
 * use case, never inside one.
 */
export async function activeSettings(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<PromotionsSettings, SwitchFailure>> {
  if (deps.policy.settings(context.market) === null) return err({ code: 'promotions.unavailable' });
  const state = await switchOf(deps, context);
  if (state === 'off') return err({ code: 'promotions.disabled' });
  const settings = state === 'active' ? await settingsInForce(deps, context) : null;
  return settings === null ? err({ code: 'promotions.unavailable' }) : ok(settings);
}

/** Inside an open unit: whether the switch is still on (the write re-checks it). */
export async function isStillActive(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<boolean> {
  const row = await deps.settings.find(context.market);
  return row !== null && row.status === 'active';
}
