import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  MailCompanyDetails,
  MailCompanyDetailsSource,
} from '../../../platform/mail/layout/company-details';
import {
  acceptedValue,
  BUSINESS_CITY_CODE,
  BUSINESS_COUNTRY_CODE,
  BUSINESS_LEGAL_NAME_CODE,
  BUSINESS_POSTCODE_CODE,
  BUSINESS_STATE_CODE,
  BUSINESS_STREET_CODE,
  COMPANY_ABN_CODE,
  findDefinition,
  SOCIAL_NONE,
} from '../domain/definitions';
import type { SettingsDependencies } from './settings-dependencies';

/**
 * settings' implementation of `platform/mail`'s {@link MailCompanyDetailsSource} port (footer
 * management phase 4): the Market's Business details for every mail's company line.
 *
 * Not a use case: the mail frame reads it for every mail, whoever it goes to, the answer is the
 * same public text the buyer site's footer shows, and it never leaves the server except in that
 * line. It reads the Market in a read-only unit of its own and throws when the store cannot be
 * read (the frame then keeps the configured line). A stored value the definition no longer
 * allows counts as not set.
 */
export class SettingsMailCompanyDetails implements MailCompanyDetailsSource {
  constructor(private readonly deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>) {}

  async read(market: MarketContext): Promise<MailCompanyDetails | null> {
    const rows = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.settings.list(market)),
      { readOnly: true },
    );
    if (!rows.ok) throw new Error('settings: the Business details could not be read');
    const text = (code: string): string | null => {
      const definition = findDefinition(code)!;
      const row = rows.value.find((candidate) => candidate.code === code);
      const value = row === undefined ? null : acceptedValue(definition, row.value);
      return value === null || value === SOCIAL_NONE ? null : value;
    };
    const legalName = text(BUSINESS_LEGAL_NAME_CODE);
    if (legalName === null) return null;
    const street = text(BUSINESS_STREET_CODE);
    const city = text(BUSINESS_CITY_CODE);
    const state = text(BUSINESS_STATE_CODE);
    const postcode = text(BUSINESS_POSTCODE_CODE);
    const country = text(BUSINESS_COUNTRY_CODE);
    return {
      legalName,
      businessNumber: text(COMPANY_ABN_CODE),
      address:
        street === null || city === null || state === null || postcode === null || country === null
          ? null
          : { street, city, state, postcode, country },
    };
  }
}
