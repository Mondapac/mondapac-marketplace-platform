import type { CallContext } from '@mondapac/shared-kernel';
import type { LivePopupVersion } from '../application/ports/live-popup';
import type { StorefrontFacade } from '../../storefront';

/**
 * {@link LivePopupVersion} on storefront's public facade. The caller's `CallContext` goes through
 * unchanged. A refusal counts as "not live", so nothing is counted.
 */
export class FacadeLivePopup implements LivePopupVersion {
  constructor(private readonly storefront: StorefrontFacade) {}

  async of(context: CallContext, popupId: string): Promise<number | null> {
    const answer = await this.storefront.livePopup(context, popupId);
    return answer.ok ? (answer.value?.versionNo ?? null) : null;
  }

  async ofSignUpForm(context: CallContext, popupId: string): Promise<number | null> {
    const answer = await this.storefront.livePopup(context, popupId);
    return answer.ok && answer.value?.signUpForm === true ? answer.value.versionNo : null;
  }
}
