import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { NoticePeriod } from '../application/ports/notice-period';

/** {@link NoticePeriod} on the law and tax rule `points-notice` (ADR-0076). */
export class FacadeNoticePeriod implements NoticePeriod {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async days(context: CallContext): Promise<number | null> {
    const rule = await this.settings.lawRule(context, 'points-notice');
    return rule.ok ? (rule.value?.values.days ?? null) : null;
  }
}
