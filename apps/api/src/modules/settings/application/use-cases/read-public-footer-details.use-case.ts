import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMPANY_ABN_CODE,
  SOCIAL_NETWORKS,
  SOCIAL_NONE,
  socialEnabledCode,
  socialUrlCode,
  type SocialNetwork,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readSettingValue } from '../settings-flow';

/** What the buyer site's footer shows from settings (footer pages, phase 4). */
export interface FooterDetails {
  /** The networks switched on AND with a link, in the page's order. */
  readonly social: readonly { readonly network: SocialNetwork; readonly url: string }[];
  /** The company ABN as eleven digits; null when none is set. */
  readonly abn: string | null;
}

/**
 * `settings.read-public-footer-details`: the footer's social links and ABN for the buyer site.
 * Rule `anonymous`: both are public on every page. A network shows only when its switch is on and
 * a link is stored; an unreadable store or a stored value the definition no longer allows is the
 * safe value (off, no link, no ABN), so the footer then shows less, never a guess.
 */
export class ReadPublicFooterDetails extends UseCase<Record<string, never>, FooterDetails, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-public-footer-details',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<FooterDetails, never>> {
    const read = (code: string) => readSettingValue(this.deps, context, code);
    const [rows, abn] = await Promise.all([
      Promise.all(
        SOCIAL_NETWORKS.map(async (network) => ({
          network,
          enabled: await read(socialEnabledCode(network)),
          url: await read(socialUrlCode(network)),
        })),
      ),
      read(COMPANY_ABN_CODE),
    ]);
    return ok({
      social: rows.flatMap(({ network, enabled, url }) =>
        enabled === 'on' && url !== null && url !== SOCIAL_NONE ? [{ network, url }] : [],
      ),
      abn: abn === null || abn === SOCIAL_NONE ? null : abn,
    });
  }
}
