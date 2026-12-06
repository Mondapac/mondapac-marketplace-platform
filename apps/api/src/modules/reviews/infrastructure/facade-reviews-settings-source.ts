import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { ReviewsSettingsSource } from '../application/ports/reviews-settings-source';

/** {@link ReviewsSettingsSource} on the settings facade (it never throws; null is unreadable). */
export class FacadeReviewsSettingsSource implements ReviewsSettingsSource {
  constructor(private readonly settings: SettingsFacade) {}

  read(context: CallContext) {
    return this.settings.reviewsSettings(context);
  }

  blockedWords(context: CallContext) {
    return this.settings.reviewsBlockedWords(context);
  }
}
