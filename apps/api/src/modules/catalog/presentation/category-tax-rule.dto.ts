import { ApiProperty } from '@nestjs/swagger';
import { TAX_RULE_CHOICES } from '../domain/category-tax-rule';
import { CategoryTaxEffectBody } from './category-admin.dto';

const CODE = {
  type: String,
  nullable: true,
  description: 'A tax category code of the Market. Null: the seller must choose.',
} as const;

export class CategoryTaxOptionBody {
  @ApiProperty() code!: string;
  @ApiProperty({ description: 'The message key the panels show it by.' }) labelKey!: string;
}

export class CategoryOwnTaxRuleBody {
  @ApiProperty({
    enum: TAX_RULE_CHOICES,
    description: '`parent`: the category follows its parent, or was never set (`version` 0).',
  })
  choice!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Only with `tax-category`.' })
  taxCategoryCode!: string | null;
  @ApiProperty({ description: '0 when the category never had a rule.' }) version!: number;
}

export class CategoryTaxValueBody {
  @ApiProperty(CODE) taxCategoryCode!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The category that holds the rule. Null: no category on the way up has one.',
  })
  sourceCategoryId!: string | null;
}

export class CategoryTaxProductsBody {
  @ApiProperty() taxCategoryCode!: string;
  @ApiProperty() products!: number;
}

export class CategoryTaxRuleBody {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ description: 'The tree version a change must name.' }) treeVersion!: number;
  @ApiProperty({ type: [CategoryTaxOptionBody], description: "The Market's tax categories." })
  offered!: CategoryTaxOptionBody[];
  @ApiProperty({ type: CategoryOwnTaxRuleBody }) own!: CategoryOwnTaxRuleBody;
  @ApiProperty({
    type: CategoryTaxValueBody,
    nullable: true,
    description: 'What "Use parent category" gives. Null for a department.',
  })
  parent!: CategoryTaxValueBody | null;
  @ApiProperty({ type: CategoryTaxValueBody, description: 'What a new product here starts with.' })
  effective!: CategoryTaxValueBody;
  @ApiProperty({ description: 'Live categories below it that follow it.' }) followers!: number;
  @ApiProperty({
    type: [CategoryTaxProductsBody],
    description:
      'Published products whose primary category is this one or one that follows it, by the tax ' +
      'category they carry. A rule never changes them.',
  })
  products!: CategoryTaxProductsBody[];
}

export class CategoryTaxRuleDraftRequest {
  @ApiProperty({ description: 'The tree version the page read.' }) treeVersion!: number;
  @ApiProperty({ enum: TAX_RULE_CHOICES }) choice!: string;
  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Required with `tax-category`, refused with another choice.',
  })
  taxCategoryCode?: string | null;
  @ApiProperty({ description: '10 to 500 characters.' }) reason!: string;
}

export class CategoryMoveTaxDraftRequest {
  @ApiProperty({ description: 'The tree version the page read.' }) treeVersion!: number;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The new parent; null makes the category a department.',
  })
  parentId!: string | null;
}

export class CategoryTaxDraftBody extends CategoryTaxEffectBody {
  @ApiProperty({ format: 'uuid' }) draftId!: string;
  @ApiProperty({
    description: 'The `subject` to ask the two-step code for (action catalog.category-tax.change).',
  })
  subject!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

export class CategoryTaxRuleSetRequest {
  @ApiProperty({ format: 'uuid' }) draftId!: string;
}

class TaxRuleAuthorBody {
  @ApiProperty({ enum: ['member', 'platform', 'system'] }) kind!: string;
  @ApiProperty({ type: String, nullable: true }) displayName!: string | null;
}

export class CategoryTaxRuleHistoryItemBody {
  @ApiProperty() version!: number;
  @ApiProperty({ enum: TAX_RULE_CHOICES }) choice!: string;
  @ApiProperty({ type: String, nullable: true }) taxCategoryCode!: string | null;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ type: TaxRuleAuthorBody }) by!: TaxRuleAuthorBody;
}

export class CategoryTaxRuleHistoryBody {
  @ApiProperty({ type: [CategoryTaxRuleHistoryItemBody], description: 'Newest first.' })
  items!: CategoryTaxRuleHistoryItemBody[];
  @ApiProperty({
    type: Number,
    nullable: true,
    description: '`after` of the next page; null: last.',
  })
  next!: number | null;
}

export class CategoryTaxReadinessBody {
  @ApiProperty({ description: 'The live categories.' }) categories!: number;
  @ApiProperty({ description: 'Of them, those with no tax rule of their own or above them.' })
  withoutRule!: number;
}
