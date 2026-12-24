import type { CallContext } from '@mondapac/shared-kernel';
import type { IncludedTaxPreview } from '../application/use-cases/included-tax-preview.use-case';
import type { IncludedTaxLineInput, TaxPreviewFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class TaxPreviewFacadeImplementation implements TaxPreviewFacade {
  constructor(private readonly preview: IncludedTaxPreview) {}

  includedTax(context: CallContext, lines: readonly IncludedTaxLineInput[]) {
    return this.preview.execute(context, { lines });
  }
}
