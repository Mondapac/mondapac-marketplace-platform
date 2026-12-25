import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CampaignPush, CampaignPushSender } from '../../marketing';
import type { ReadCustomersWithPushDevices } from '../application/use-cases/read-customers-with-push-devices.use-case';
import type { SendCampaignPush } from '../application/use-cases/send-campaign-push.use-case';
import type { SendCampaignPushSample } from '../application/use-cases/send-campaign-push-sample.use-case';
import type { ViewCampaignPushReadiness } from '../application/use-cases/view-campaign-push-readiness.use-case';
import type { ViewCampaignPushReadinessSystem } from '../application/use-cases/view-campaign-push-readiness-system.use-case';

/**
 * What notifications registers with marketing at start for the notifications of campaigns, like
 * {@link NotificationsCampaignMailSender}: each method passes the caller's `CallContext` unchanged
 * to one use case. Anything refused means not ready, nobody known and not sent.
 */
export class NotificationsCampaignPushSender implements CampaignPushSender {
  constructor(
    private readonly view: ViewCampaignPushReadiness,
    private readonly viewSystem: ViewCampaignPushReadinessSystem,
    private readonly devices: ReadCustomersWithPushDevices,
    private readonly sample: SendCampaignPushSample,
    private readonly one: SendCampaignPush,
  ) {}

  async readiness(context: CallContext, at: Temporal.Instant) {
    const view = context.actor.kind === 'system' ? this.viewSystem : this.view;
    const result = await view.execute(context, { at });
    return result.ok ? result.value : null;
  }

  async reachable(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    const result = await this.devices.execute(context, { accountIds });
    return result.ok ? result.value : null;
  }

  async sendSample(context: CallContext, push: CampaignPush, pageUrl: string) {
    const result = await this.sample.execute(context, { push, pageUrl });
    return result.ok ? result.value : 'not-sent';
  }

  async send(context: CallContext, push: CampaignPush, accountId: Id<'Account'>) {
    const result = await this.one.execute(context, { push, accountId });
    return result.ok ? result.value : 'not-sent';
  }
}
