import { ApiProperty } from '@nestjs/swagger';

// The History card of the brand page over HTTP (brands v2 phase 5). Codes, flags and counts
// only: the brand's audit rows hold no name or spelling.

export class BrandHistoryActorBody {
  @ApiProperty({
    enum: ['member', 'seller', 'system'],
    description:
      'member: an admin; seller: the seller who proposed the brand (the page names the store ' +
      'from the brand); system: a job or the platform.',
  })
  kind!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The admin's display name; null for a former admin, a seller or the system.",
  })
  displayName!: string | null;
}

export class BrandHistoryStatusBody {
  @ApiProperty({ nullable: true, enum: ['draft', 'active', 'archived'] }) before!: string | null;
  @ApiProperty({ nullable: true, enum: ['draft', 'active', 'archived'] }) after!: string | null;
}

export class BrandHistoryUndoBody {
  @ApiProperty({ enum: ['source', 'target'] }) side!: string;
  @ApiProperty({ description: 'Whether the source came back (the last Market undid it).' })
  brandBack!: boolean;
}

export class BrandHistoryItemBody {
  @ApiProperty({ description: 'The change; also the cursor of the next page (`after`).' })
  id!: string;
  @ApiProperty({
    enum: [
      'created',
      'proposed',
      'edited',
      'approved',
      'archived',
      'merged',
      'aliases-changed',
      'merge-dismissed',
      'merged-into',
      'merge-undone',
      'restored',
    ],
  })
  action!: string;
  @ApiProperty({ description: 'ISO 8601 instant (UTC).' }) at!: string;
  @ApiProperty({ type: BrandHistoryActorBody }) by!: BrandHistoryActorBody;
  @ApiProperty({ type: BrandHistoryStatusBody, nullable: true })
  status!: BrandHistoryStatusBody | null;
  @ApiProperty({
    type: [String],
    enum: [
      'name',
      'slug',
      'summary',
      'originCountry',
      'pictures',
      'seo',
      'headerFocus',
      'translations',
    ],
    description: 'The parts an edit changed; empty for any other action.',
  })
  changed!: string[];
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'integer' },
    description:
      'merged: sourceCount, productsMoved, aliasesAdded; aliases-changed: added, removed, ' +
      'productsLinked; merge-dismissed: groupSize; merged-into: productsMoved; merge-undone: ' +
      'productsBack, productsKept; archived: productsUnlinked, spellingsFreed; restored: ' +
      'spellingsBack; empty otherwise.',
  })
  counts!: Record<string, number>;
  @ApiProperty({ nullable: true, type: Boolean, description: 'archived: a reason was given.' })
  reasonGiven!: boolean | null;
  @ApiProperty({ nullable: true, type: Boolean, description: "approved: a seller's proposal." })
  proposedBySeller!: boolean | null;
  @ApiProperty({
    type: BrandHistoryUndoBody,
    nullable: true,
    description: 'merge-undone: which side this brand was and whether the source came back.',
  })
  undo!: BrandHistoryUndoBody | null;
}

export class BrandHistoryBody {
  @ApiProperty({ type: [BrandHistoryItemBody], description: 'Newest first.' })
  items!: BrandHistoryItemBody[];
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The `after` of the next page; null on the last page.',
  })
  next!: string | null;
}
