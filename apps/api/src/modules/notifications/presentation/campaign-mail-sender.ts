import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CampaignMail, CampaignMailSender } from '../../marketing';
import type { SendCampaignMail } from '../application/use-cases/send-campaign-mail.use-case';
import type { SendCampaignMailSample } from '../application/use-cases/send-campaign-mail-sample.use-case';
import type { ViewCampaignMailReadiness } from '../application/use-cases/view-campaign-mail-readiness.use-case';
import type { ViewCampaignMailReadinessSystem } from '../application/use-cases/view-campaign-mail-readiness-system.use-case';

/**
 * What notifications registers with marketing at start: each method passes the caller's
 * `CallContext` unchanged to one use case, so the gate runs. Anything refused means not ready and
 * not sent.
 */
export class NotificationsCampaignMailSender implements CampaignMailSender {
  constructor(
    private readonly view: ViewCampaignMailReadiness,
    private readonly viewSystem: ViewCampaignMailReadinessSystem,
    private readonly sample: SendCampaignMailSample,
    private readonly one: SendCampaignMail,
  ) {}

  async readiness(context: CallContext, at: Temporal.Instant) {
    const view = context.actor.kind === 'system' ? this.viewSystem : this.view;
    const result = await view.execute(context, { at });
    return result.ok ? result.value : null;
  }

  async sendSample(context: CallContext, mail: CampaignMail) {
    const result = await this.sample.execute(context, { mail });
    return result.ok ? result.value : 'not-sent';
  }

  async send(context: CallContext, mail: CampaignMail, accountId: Id<'Account'>) {
    const result = await this.one.execute(context, { mail, accountId });
    return result.ok ? result.value : 'not-sent';
  }
}
