import { ApiProperty } from '@nestjs/swagger';

// Body and answer of the seller regular-price preview route (seller assistant phase 1, PR 4a).
// Ids, codes and minor-unit strings only; never Cost.

export class RegularPricePreviewLineRequest {
  @ApiProperty({ format: 'uuid' })
  offerId!: string;

  @ApiProperty({ format: 'uuid' })
  variantId!: string;

  @ApiProperty({
    description:
      'Minor units of the Market currency as a string of digits, no sign, no leading zeros, at most 16 digits.',
    example: '1999',
  })
  amount!: string;
}

export class RegularPricePreviewsRequest {
  @ApiProperty({
    type: [RegularPricePreviewLineRequest],
    description: '1 to 50 lines, each (offerId, variantId) once.',
  })
  lines!: RegularPricePreviewLineRequest[];
}

export class RegularPricePreviewLineBody {
  @ApiProperty({ format: 'uuid' })
  offerId!: string;

  @ApiProperty({ format: 'uuid' })
  variantId!: string;

  @ApiProperty({
    enum: ['accepted', 'held', 'unchanged', 'refused'],
    description:
      'What saving this price now would do: in force now, held for review, equal to the price in force, or refused with `code`.',
  })
  outcome!: 'accepted' | 'held' | 'unchanged' | 'refused';

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'With refused only: pricing.offer-not-found, pricing.amount-out-of-range, pricing.currency-mismatch, pricing.series-retired or pricing.regular-not-above-special.',
  })
  code!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The series version the preview was measured on (send it as expectedVersion when saving); null when the Variant has no price yet or the Offer was not found.',
  })
  seriesVersion!: number | null;
}

export class RegularPricePreviewsBody {
  @ApiProperty({ type: [RegularPricePreviewLineBody] })
  lines!: RegularPricePreviewLineBody[];
}
