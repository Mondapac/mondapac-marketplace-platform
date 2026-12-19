import { ApiProperty } from '@nestjs/swagger';

// Bodies and answers of the business-activity routes (catalog business-activity package).

export class BusinessActivityBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'Lower case words joined by hyphens; fixed after creation.' })
  code!: string;
  @ApiProperty({ enum: ['active', 'inactive'] }) status!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'The name by locale. The Market default locale is always present.',
  })
  names!: Record<string, string>;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({
    type: [String],
    description: 'The category branches (level 1 or 2) the activity reaches; children inherit.',
  })
  categoryIds!: string[];
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ description: 'The version a change must name.' }) version!: number;
}

export class BusinessActivityWrapBody {
  @ApiProperty({ type: BusinessActivityBody }) activity!: BusinessActivityBody;
}

export class BusinessActivityLocalesBody {
  @ApiProperty({ description: 'The Market default locale; a name in it is required.' })
  default!: string;
  @ApiProperty({ type: [String], description: 'The locales a name may be given in.' })
  supported!: string[];
}

export class BusinessActivityCategoryRefBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
}

export class BusinessActivityListItemBody extends BusinessActivityBody {
  @ApiProperty({
    type: [String],
    description: 'The row actions of the Actions menu the caller may run: edit, deactivate.',
  })
  actions!: string[];

  @ApiProperty({
    type: [BusinessActivityCategoryRefBody],
    description: 'The linked categories with their names (null when the tree could not be read).',
  })
  categories!: BusinessActivityCategoryRefBody[];

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Sellers carrying it; null if unread.',
  })
  sellerCount!: number | null;

  @ApiProperty({ nullable: true, type: Number, description: 'Sellers with it as main one.' })
  mainSellerCount!: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Published products inside the linked categories; null when not countable.',
  })
  productCount!: number | null;
}

export class BusinessActivityListBody {
  @ApiProperty({ type: [BusinessActivityListItemBody] }) items!: BusinessActivityListItemBody[];
  @ApiProperty({ nullable: true, type: String, description: 'The `afterId` of the next page.' })
  nextAfterId!: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Activities matching over all pages; null in prev-next mode and on a cursor read.',
  })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty({ description: 'Whether a page after this one exists.' }) hasNext!: boolean;
  @ApiProperty({ type: BusinessActivityLocalesBody })
  locales!: BusinessActivityLocalesBody;
}

export class BusinessActivityCreateRequest {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      'The name by locale, 1 to 80 characters each. The Market default locale is required. A name ' +
      'that asserts a certification is refused.',
  })
  names!: Record<string, string>;
  @ApiProperty({
    required: false,
    description: 'Optional fixed code; derived from the default-locale name if absent.',
  })
  code?: string;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'Up to 300 characters.',
  })
  description?: string | null;
  @ApiProperty({
    required: false,
    type: [String],
    description: 'Live category ids on level 1 or 2 of the tree, at most 100.',
  })
  categoryIds?: string[];
}

export class BusinessActivityEditRequest {
  @ApiProperty({ description: 'The version the admin saw.' }) version!: number;
  @ApiProperty({
    required: false,
    enum: ['active', 'inactive'],
    description: 'Left out: unchanged.',
  })
  status?: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  names!: Record<string, string>;
  @ApiProperty({ required: false, nullable: true, type: String }) description?: string | null;
  @ApiProperty({ required: false, type: [String] }) categoryIds?: string[];
}

export class BusinessActivityImpactBody {
  @ApiProperty({
    description:
      'What retiring the activity touches: `sellerCount`, `mainSellerCount` and `productCount` ' +
      '(null when a count could not be read), `status`, and `replacementRequired`.',
  })
  impact!: Record<string, unknown>;
}

export class BusinessActivityDeactivateRequest {
  @ApiProperty({ description: 'The version the admin saw.' }) version!: number;
  @ApiProperty({
    required: false,
    nullable: true,
    description: 'An active activity that takes the sellers whose main one this is. Required then.',
  })
  replacementActivityId?: string | null;
  @ApiProperty({ description: 'Why (1 to 300 characters); kept in each seller change log.' })
  reason!: string;
}

export class BusinessActivityVersionRequest {
  @ApiProperty({ description: 'The version the admin saw.' }) version!: number;
}

export class BusinessActivityRetiredBody {
  @ApiProperty({ type: BusinessActivityBody }) activity!: BusinessActivityBody;
  @ApiProperty({ description: 'Sellers taken off the activity.' }) moved!: number;
  @ApiProperty({ description: 'Of them, those that got the replacement as main activity.' })
  mainMoved!: number;
}

export class BusinessActivityDeletedBody {
  @ApiProperty() deleted!: boolean;
}

export class BusinessActivityBulkRequest {
  @ApiProperty({ type: [String], description: '1 to 50 activity ids.' }) ids!: string[];
  @ApiProperty({ required: false, nullable: true, description: 'Deactivate only.' })
  replacementActivityId?: string | null;
  @ApiProperty({ required: false, description: 'Deactivate only (1 to 300 characters).' })
  reason?: string;
}

export class BusinessActivityBulkBody {
  @ApiProperty({ enum: ['activate', 'deactivate', 'delete'] }) action!: string;
  @ApiProperty({
    description:
      'One entry per activity: `{ id, ok, code?, fields? }`. A failure of one never stops the others.',
  })
  results!: Record<string, unknown>[];
}
