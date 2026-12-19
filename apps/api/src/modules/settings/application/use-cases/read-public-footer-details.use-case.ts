import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  BUSINESS_CITY_CODE,
  BUSINESS_COUNTRY_CODE,
  BUSINESS_LEGAL_NAME_CODE,
  BUSINESS_POSTCODE_CODE,
  BUSINESS_STATE_CODE,
  BUSINESS_STREET_CODE,
  BUSINESS_TRADING_NAME_CODE,
  COMPANY_ABN_CODE,
  SOCIAL_NETWORKS,
  SOCIAL_NONE,
  socialEnabledCode,
  socialUrlCode,
  type SocialNetwork,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readSettingValue } from '../settings-flow';

/** The company's postal address, given only when every part is set. */
export interface BusinessAddress {
  readonly street: string;
  readonly city: string;
  readonly state: string;
  readonly postcode: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
}

/** What the buyer site's footer shows from settings (footer pages, phase 4). */
export interface FooterDetails {
  /** The networks switched on AND with a link, in the page's order. */
  readonly social: readonly { readonly network: SocialNetwork; readonly url: string }[];
  /** The company ABN as eleven digits; null when none is set. */
  readonly abn: string | null;
  /**
   * The Business details (footer management phase 4): the legal name for the copyright line, and
   * the trading name and address for the search engines' organisation data. Null when not set.
   */
  readonly legalName: string | null;
  readonly tradingName: string | null;
  readonly address: BusinessAddress | null;
}

/**
 * `settings.read-public-footer-details`: the footer's social links and the Business details (ABN,
 * legal and trading name, address) for the buyer site. Rule `anonymous`: all are public on every
 * page (the footer and the search engines' organisation data show them). A network shows only when its switch is on and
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
    const text = async (code: string): Promise<string | null> => {
      const value = await read(code);
      return value === null || value === SOCIAL_NONE ? null : value;
    };
    const [rows, abn, legalName, tradingName, street, city, state, postcode, country] =
      await Promise.all([
        Promise.all(
          SOCIAL_NETWORKS.map(async (network) => ({
            network,
            enabled: await read(socialEnabledCode(network)),
            url: await read(socialUrlCode(network)),
          })),
        ),
        text(COMPANY_ABN_CODE),
        text(BUSINESS_LEGAL_NAME_CODE),
        text(BUSINESS_TRADING_NAME_CODE),
        text(BUSINESS_STREET_CODE),
        text(BUSINESS_CITY_CODE),
        text(BUSINESS_STATE_CODE),
        text(BUSINESS_POSTCODE_CODE),
        text(BUSINESS_COUNTRY_CODE),
      ]);
    return ok({
      social: rows.flatMap(({ network, enabled, url }) =>
        enabled === 'on' && url !== null && url !== SOCIAL_NONE ? [{ network, url }] : [],
      ),
      abn,
      legalName,
      tradingName,
      // A part-address would read as a wrong one: all five parts, or none.
      address:
        street !== null && city !== null && state !== null && postcode !== null && country !== null
          ? { street, city, state, postcode, country }
          : null,
    });
  }
}
