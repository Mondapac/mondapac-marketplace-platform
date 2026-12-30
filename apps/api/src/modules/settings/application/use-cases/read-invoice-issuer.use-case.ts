import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  BUSINESS_LEGAL_NAME_CODE,
  COMPANY_ABN_CODE,
  COMPANY_NUMBER_SCHEME,
  writtenAbn,
} from '../../domain/definitions';
import { readCompanyDetails, type CompanyDetailsDependencies } from '../company-details';

/** Who issues Mondapac's own invoices in a Market: the company of its Business details. */
export interface InvoiceIssuer {
  readonly legalName: string;
  /** The number the way people write it. */
  readonly businessNumber: { readonly scheme: string; readonly number: string };
}

/**
 * `settings.read-invoice-issuer` (tax 3.5): the company Mondapac's own invoices are from. Null while its
 * legal name or its business number is not set: a tax invoice has to carry both. Throws when the store
 * cannot be read.
 */
export class ReadInvoiceIssuer extends UseCase<Record<string, never>, InvoiceIssuer | null, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-invoice-issuer',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CompanyDetailsDependencies,
  ) {
    super(gate);
  }

  protected async handle({ market }: CallContext) {
    const text = await readCompanyDetails(this.deps, market);
    const [legalName, number] = [text(BUSINESS_LEGAL_NAME_CODE), text(COMPANY_ABN_CODE)];
    if (legalName === null || number === null) return ok(null);
    return ok({
      legalName,
      businessNumber: { scheme: COMPANY_NUMBER_SCHEME, number: writtenAbn(number) },
    });
  }
}
