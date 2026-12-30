import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { LivePopup } from '../contracts/storefront.facade';
import { isStoredSignUp, popupStatusOf } from '../domain/popups';
import { campaignShowings, popupRef } from './campaign-display';
import { signUpFormsOn, withSignUpForms } from './guest-sign-up-forms';
import type { StorefrontDependencies } from './storefront-dependencies';

type Deps = Pick<
  StorefrontDependencies,
  'unitOfWork' | 'popups' | 'clock' | 'campaignDisplay' | 'guestSignUpForms'
>;

/**
 * The popup `id` with the number of its live version, for engagement to count only what buyers are
 * shown (popup upgrade PR 2.1): approved, not paused, not archived, inside its window and
 * inside the time of its campaigns, in the call's Market, and no sign-up form while the Market has them
 * turned off. Anything else, a malformed id included, answers null, all alike. Whether a linked
 * offer is still live is not asked here, so its owner is not asked: a popup whose offer ended a
 * moment ago may still be counted. One read-only unit, two reads by key.
 */
export async function livePopup(
  ports: Deps,
  context: CallContext,
  input: { readonly id: string },
): Promise<Result<LivePopup | null, never>> {
  const parsed = parseId<'StorefrontPopup'>(input?.id);
  if (!parsed.ok) return ok(null);
  const deps = await withSignUpForms(ports, context);
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<LivePopup | null, never>(
    market,
    async () => {
      const popup = await deps.popups.findPopup(market, parsed.value);
      if (popup === null || popup.liveVersionId === null) return ok(null);
      if (popupStatusOf(popup, now) !== 'live') return ok(null);
      const [version] = await deps.popups.versionsByIds(market, [popup.liveVersionId]);
      if (version === undefined) return ok(null);
      const signUpForm = isStoredSignUp(version.content);
      if (signUpForm && !signUpFormsOn(deps)) return ok(null);
      return ok({ id: popup.id, versionNo: version.versionNo, signUpForm });
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return read;
  const ref = popupRef(read.value.id);
  return (await campaignShowings(deps, context, [ref], now)).of(ref).shows ? read : ok(null);
}
