import { ApiProperty } from '@nestjs/swagger';
import type { TaxSettingsView } from '../application/use-cases/view-tax-settings.use-case';
import { TAX_CONTROL_CODES, TAX_PAGE_CODES } from '../domain/definitions';
import { SettingBody, settingBody } from './settings.dto';

const NULLABLE_NUMBER = { type: Number, nullable: true } as const;
const REASON = { maxLength: 500, description: 'Why, 1 to 500 characters; always required.' };

export class TaxInvoiceLimitsBody {
  @ApiProperty({ description: 'From this total with tax (minor units) an invoice is needed.' })
  requiredMinor!: number;
  @ApiProperty({ description: 'From this total with tax the invoice names the buyer.' })
  buyerDetailsMinor!: number;
}

export class TaxSettingProposalBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: [...TAX_CONTROL_CODES] }) code!: string;
  @ApiProperty() value!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) proposedAt!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Display name of the admin.' })
  proposedBy!: string | null;
  @ApiProperty({ description: 'The setting changed since: it can only be withdrawn.' })
  stale!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'What stops this admin from approving it: tax.second-admin-required, ' +
      'tax.second-admin-waiting, tax.second-admin-missing, or null.',
  })
  blockedBy!: string | null;
  @ApiProperty({ description: 'What the two-step code is asked for.' }) subject!: string;
}

export class TaxSettingsBody {
  @ApiProperty({ type: [SettingBody] }) settings!: SettingBody[];
  @ApiProperty({ description: 'ISO 4217, the currency of every amount.' }) currency!: string;
  @ApiProperty({ ...NULLABLE_NUMBER, description: '1 to 12.' }) yearStartMonth!: number | null;
  @ApiProperty({ type: TaxInvoiceLimitsBody, nullable: true })
  invoiceLimits!: TaxInvoiceLimitsBody | null;
  @ApiProperty({ type: [TaxSettingProposalBody] }) proposals!: TaxSettingProposalBody[];
  @ApiProperty({
    ...NULLABLE_NUMBER,
    description: 'How many admins count as one of two; null when it cannot be read.',
  })
  secondAdmins!: number | null;
}

export class TaxSettingChangeEntry {
  @ApiProperty({ enum: [...TAX_PAGE_CODES] }) code!: string;
  @ApiProperty({
    description:
      'The threshold as <currency>:<minor units> or none; the percentage 50 to 100; the period ' +
      'month or quarter.',
  })
  value!: string;
  @ApiProperty({ description: 'The version the admin saw; a stale edit is refused (409).' })
  expectedVersion!: number;
}

export class ChangeTaxSettingsRequest {
  @ApiProperty({ type: [TaxSettingChangeEntry], description: 'Each setting at most once.' })
  changes!: TaxSettingChangeEntry[];
  @ApiProperty({
    required: false,
    description: 'The note for the reviewer, 1 to 500 characters; required where reviewed.',
  })
  note?: string;
}

export class ProposeTaxSettingRequest {
  @ApiProperty({ enum: [...TAX_CONTROL_CODES] }) code!: string;
  @ApiProperty({ description: 'The days 0 to 30, or on or off.' }) value!: string;
  @ApiProperty({ description: 'The version the admin saw.' }) expectedVersion!: number;
  @ApiProperty(REASON) reason!: string;
}

export class ProposedTaxSettingBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'What the two-step code of the approval is asked for.' })
  subject!: string;
}

export class TaxProposalRef {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

export const taxSettingsBody = (view: TaxSettingsView): TaxSettingsBody => {
  const { currency, yearStartMonth, invoiceLimitsMinor: limits } = view.facts;
  return {
    settings: view.settings.map(settingBody),
    currency,
    yearStartMonth,
    invoiceLimits:
      limits === null
        ? null
        : { requiredMinor: limits.required, buyerDetailsMinor: limits.buyerDetails },
    proposals: view.proposals.map(({ proposedAt, ...proposal }) => ({
      ...proposal,
      proposedAt: proposedAt.toString(),
    })),
    secondAdmins: view.secondAdmins,
  };
};
