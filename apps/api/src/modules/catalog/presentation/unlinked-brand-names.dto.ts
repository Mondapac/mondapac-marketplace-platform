import { ApiProperty } from '@nestjs/swagger';
import { BrandBody } from './brand.dto';

// Bodies and answers of the Unlinked names routes (brands v2 phase 3). Brand texts sellers typed,
// their name keys and counts; never a seller id or an account id.

export class UnlinkedSpellingBody {
  @ApiProperty({ description: 'The spelling as published, tidied.' }) text!: string;
  @ApiProperty() productCount!: number;
}

export class ClosestBrandBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) logoImageId!: string | null;
}

export class UnlinkedBrandNameBody {
  @ApiProperty({
    description:
      'The near-duplicate key (lower case letters and digits, "&" read as "and"); what the ' +
      'link, ignore and export routes name.',
  })
  nameKey!: string;
  @ApiProperty({ description: 'The most used spelling.' }) name!: string;
  @ApiProperty({ type: [UnlinkedSpellingBody], description: 'At most 5, most used first.' })
  spellings!: UnlinkedSpellingBody[];
  @ApiProperty() spellingCount!: number;
  @ApiProperty() productCount!: number;
  @ApiProperty() sellerCount!: number;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) ignoredAt!: string | null;
  @ApiProperty({ nullable: true, type: ClosestBrandBody }) closestBrand!: ClosestBrandBody | null;
  @ApiProperty({
    type: [String],
    description: 'The row actions the caller may run: link, ignore, unignore.',
  })
  actions!: string[];
}

export class UnlinkedBrandNamesBody {
  @ApiProperty({ type: [UnlinkedBrandNameBody] }) items!: UnlinkedBrandNameBody[];
  @ApiProperty({ nullable: true, type: Number }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ description: 'Names in the Open view, whatever the filter.' }) openCount!: number;
  @ApiProperty({
    description: 'True when the Market has more unlinked texts than one read folds.',
  })
  capped!: boolean;
}

export class UnlinkedBrandNameLinkRequest {
  @ApiProperty() nameKey!: string;
  @ApiProperty({ format: 'uuid', description: 'An active brand.' }) brandId!: string;
}

export class UnlinkedBrandNameLinkBody {
  @ApiProperty({ type: BrandBody }) brand!: BrandBody;
  @ApiProperty({ type: [String] }) aliasesAdded!: string[];
  @ApiProperty() productsLinked!: number;
}

export class UnlinkedBrandNamesSelectorBody {
  @ApiProperty({ required: false }) q?: string;
  @ApiProperty({ required: false }) onlyFromSeveralSellers?: boolean;
  @ApiProperty({ required: false, enum: ['open', 'ignored'] }) view?: string;
}

export class UnlinkedBrandNamesIgnoreRequest {
  @ApiProperty({ description: 'true: Ignore; false: Stop ignoring.' }) ignored!: boolean;
  @ApiProperty({ required: false, type: [String], description: '1 to 200 name keys.' })
  nameKeys?: string[];
  @ApiProperty({
    required: false,
    type: UnlinkedBrandNamesSelectorBody,
    description: 'Instead of nameKeys: every row the filter matches, at most 200.',
  })
  selector?: UnlinkedBrandNamesSelectorBody;
}

export class UnlinkedBrandNamesIgnoredBody {
  @ApiProperty() changed!: number;
  @ApiProperty() skipped!: number;
}
