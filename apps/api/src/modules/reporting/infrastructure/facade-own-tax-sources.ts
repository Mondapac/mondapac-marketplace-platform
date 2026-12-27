import type { CallContext } from '@mondapac/shared-kernel';
import type { LawRule, SettingsFacade } from '../../settings';
import type { AdviserTopicsFacade } from '../../tax/contracts/adviser-topics.contract';
import type { OwnTaxStatusFacade } from '../../tax/contracts/own-tax-status.contract';
import type { OwnTaxSources } from '../application/ports/own-tax-sources';
import { parseMarketDay } from '../domain/facts';
import { OWN_TAX_TOPICS, type OwnTaxTopic, type RegistrationLimit } from '../domain/own-tax-report';

/**
 * {@link OwnTaxSources} on the owners' contracts (ADR-0073 decisions 4 and 6). It learns when Mondapac was
 * registered and which answers are in, for a report under its own protected key, and works out no tax.
 */
export class FacadeOwnTaxSources implements OwnTaxSources {
  constructor(
    private readonly own: Pick<OwnTaxStatusFacade, 'ownRegistrations'>,
    private readonly topics: AdviserTopicsFacade,
    private readonly settings: Pick<SettingsFacade, 'lawRule' | 'taxReportPeriod'>,
  ) {}

  async registrations(context: CallContext) {
    const read = await this.own.ownRegistrations(context);
    if (!read.ok) throw new Error('the own registrations cannot be read');
    return read.value.map(({ registered, startsOn }) => ({
      registered,
      from: parseMarketDay(startsOn),
    }));
  }

  async openTopics(context: CallContext): Promise<ReadonlySet<OwnTaxTopic>> {
    const read = await this.topics.openTopics(context, OWN_TAX_TOPICS);
    if (!read.ok) throw new Error('the adviser topics cannot be read');
    return new Set(OWN_TAX_TOPICS.filter((topic) => read.value.has(topic)));
  }

  /** The law's one limit to register: it is kept with the warning to the sellers and is Mondapac's too. */
  async registrationLimit(context: CallContext): Promise<RegistrationLimit | null> {
    const values = await this.rule(context, 'seller-registration-warning');
    return values === null
      ? null
      : { thresholdMinor: values.thresholdMinor, warnFromPercent: values.warnFromPercent };
  }

  async taxYearMonth(context: CallContext): Promise<number | null> {
    return (await this.rule(context, 'tax-year'))?.startMonth ?? null;
  }

  reportPeriod(context: CallContext) {
    return this.settings.taxReportPeriod(context);
  }

  private async rule<R extends LawRule>(context: CallContext, name: R) {
    const rule = await this.settings.lawRule(context, name);
    if (!rule.ok) throw new Error(`the rule ${name} cannot be read`);
    return rule.value?.values ?? null;
  }
}
