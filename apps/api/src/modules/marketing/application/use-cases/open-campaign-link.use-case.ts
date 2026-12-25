import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  openCampaignLink,
  type OpenedLink,
  type OpenLinkFailure,
  type OpenLinkInput,
  type OrderSourceDependencies,
} from '../order-source-flow';

/**
 * `marketing.open-campaign-link`: the buyer site asks where a link goes and counts its opening
 * (rule `anonymous`: no session, cookie or any identifier of the sender is read).
 */
export class OpenCampaignLink extends UseCase<OpenLinkInput, OpenedLink, OpenLinkFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.open-campaign-link',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderSourceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OpenLinkInput) {
    return openCampaignLink(this.deps, context, input);
  }
}
