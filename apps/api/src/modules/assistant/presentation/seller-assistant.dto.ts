import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import { ApiProperty } from '@nestjs/swagger';
import {
  SELLER_ASSISTANT_FEATURES,
  SELLER_BOUNDS,
  SELLER_RETENTIONS,
} from '../domain/seller-assistant-settings';

// The HTTP shapes of the seller assistant (phase 0), for OpenAPI only: each body is checked closed
// by the controller and validated by the use case.

export class SellerAssistantUsageBody {
  @ApiProperty({ description: "Messages the seller's team sent this month (Market calendar)." })
  messagesUsed!: number;
  @ApiProperty({ description: "The plan's messages per month for the whole team." })
  messagesPerMonth!: number;
  @ApiProperty({ description: 'ISO date: the first day of the next month, when the count resets.' })
  resetsOn!: string;
}

export class SellerAssistantBody {
  @ApiProperty({
    enum: ['available', 'limit-reached', 'paused', 'not-in-plan', 'off'],
    description:
      'available: the panel takes messages. limit-reached: the month is used up (link Compare ' +
      "plans). paused: today's spend cap or an AI budget cap is full. not-in-plan: the button " +
      'reads "Available on Pro". off: no button (the Market\'s switch, the seller\'s AI switch, or a ' +
      'Login-as-Seller session).',
  })
  state!: string;
  @ApiProperty({ type: SellerAssistantUsageBody, nullable: true })
  usage!: SellerAssistantUsageBody | null;
  @ApiProperty({ enum: SELLER_ASSISTANT_FEATURES, isArray: true })
  features!: string[];
  @ApiProperty({ nullable: true, description: 'Days a new conversation keeps its text: 0 or 30.' })
  retentionDays!: number | null;
}

export class TodayOffersBody {
  @ApiProperty({ description: 'Drafts not submitted yet.' })
  drafts!: number;
  @ApiProperty({ description: 'Offers waiting for the first review.' })
  inReview!: number;
  @ApiProperty({ description: 'Offers sent back with changes to make.' })
  changesNeeded!: number;
  @ApiProperty({
    description: 'Published Offers off sale because a certification tag is suspended.',
  })
  badgePaused!: number;
  @ApiProperty({ description: 'True when badgePaused is "or more" (the scan stopped at 500).' })
  capped!: boolean;
}

export class TodayStockBody {
  @ApiProperty({ description: 'Sell units running low.' })
  low!: number;
  @ApiProperty({ description: 'Sell units out of stock.' })
  out!: number;
  @ApiProperty({ description: 'True when the counts are "or more" (the scan stopped at 500).' })
  capped!: boolean;
}

export class SellerTodayBody {
  @ApiProperty({ type: TodayOffersBody, nullable: true, description: 'Null: no Offers right.' })
  offers!: TodayOffersBody | null;
  @ApiProperty({ type: TodayStockBody, nullable: true, description: 'Null: no stock right.' })
  stock!: TodayStockBody | null;
  @ApiProperty({ description: 'When the counts were read (ISO instant).' })
  asOf!: string;
}

export class SellerMessageRequest {
  @ApiProperty({ description: 'A UUID v7 the panel makes for a new conversation, then reuses.' })
  conversationId!: string;
  @ApiProperty({ description: '1 to 1000 characters, no hidden or control characters.' })
  text!: string;
}

export class BulkEditSearchBody {
  @ApiProperty({ type: String, nullable: true, description: 'The Offers list search text.' })
  text!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The Offers list status filter.' })
  status!: string | null;
}

export class BulkEditCardBody {
  @ApiProperty({ description: 'The change set to open in the Offers list as unsaved suggestions.' })
  changeSetId!: string;
  @ApiProperty({ enum: ['price', 'stock'] })
  field!: string;
  @ApiProperty({ type: BulkEditSearchBody })
  search!: BulkEditSearchBody;
  @ApiProperty({ description: 'Offers the search selected.' })
  offers!: number;
  @ApiProperty({ description: 'Suggested values (per size, or per size and stock location).' })
  rows!: number;
  @ApiProperty({ description: 'Values already at the result.' })
  unchanged!: number;
  @ApiProperty({ description: 'Values the user may not change.' })
  withheld!: number;
  @ApiProperty({ description: 'Values whose result left the allowed range.' })
  outOfRange!: number;
  @ApiProperty({
    description: 'Sizes with no price yet, a closed price, or stock at several locations.',
  })
  skipped!: number;
  @ApiProperty({ description: 'Stock set to 0 on every location of a size.' })
  allLocations!: boolean;
  @ApiProperty({ description: 'ISO instant: the change set expires (30 minutes).' })
  expiresAt!: string;
}

export class BulkEditConfirmCardBody {
  @ApiProperty({ type: BulkEditSearchBody })
  search!: BulkEditSearchBody;
  @ApiProperty({ description: 'Offers the search selects (more than 200).' })
  offers!: number;
  @ApiProperty({
    type: Object,
    description:
      'The closed instruction: {field: "price", transform: {op, factor, amount, round}} or ' +
      '{field: "stock", transform: {op, count}}. Sent back as it is on Continue.',
  })
  change!: Record<string, unknown>;
}

export class BulkEditConfirmRequest {
  @ApiProperty({ description: 'The conversation the reply belongs to.' })
  conversationId!: string;
  @ApiProperty({ required: false, nullable: true, type: String })
  text?: string | null;
  @ApiProperty({
    required: false,
    nullable: true,
    enum: ['draft', 'pending-first-publish', 'changes-needed', 'published'],
  })
  status?: string | null;
  @ApiProperty({ type: Object, description: "The confirmation card's change, as it was." })
  change!: Record<string, unknown>;
}

export class SellerAssistantReplyBody {
  @ApiProperty() conversationId!: string;
  @ApiProperty({
    type: String,
    isArray: true,
    description: 'The checked sentences of the answer, plain text (no links or markup).',
  })
  sentences!: string[];
  @ApiProperty({
    type: String,
    isArray: true,
    description: 'Fixed notice codes (unavailable, refused, see-cards, blocked-word, ...).',
  })
  notices!: string[];
  @ApiProperty({ type: SellerAssistantUsageBody })
  usage!: SellerAssistantUsageBody;
  @ApiProperty({
    type: BulkEditCardBody,
    nullable: true,
    description: 'The bulk edit this message prepared (counts only, never a value); else null.',
  })
  changeSet!: BulkEditCardBody | null;
  @ApiProperty({
    type: BulkEditConfirmCardBody,
    nullable: true,
    description:
      'A bulk edit of more than 200 Offers that was NOT prepared: the panel asks the seller and ' +
      'sends this card to POST change-sets/bulk-edits on Continue; else null.',
  })
  confirmBulkEdit!: BulkEditConfirmCardBody | null;
}

export class SellerAssistantSettingsFields {
  @ApiProperty({ description: "The Market's switch. Default false." })
  enabled!: boolean;
  @ApiProperty({ ...SELLER_BOUNDS.userMessagesPer10Minutes, description: 'Default 10.' })
  userMessagesPer10Minutes!: number;
  @ApiProperty({ ...SELLER_BOUNDS.sellerFilesPerHour, description: 'Phase 1. Default 10.' })
  sellerFilesPerHour!: number;
  @ApiProperty({ ...SELLER_BOUNDS.liveChangeSetsPerSeller, description: 'Phase 1. Default 20.' })
  liveChangeSetsPerSeller!: number;
  @ApiProperty({ ...SELLER_BOUNDS.maxRowsPerFile, description: 'Phase 1. Default 2000.' })
  maxRowsPerFile!: number;
  @ApiProperty({
    enum: SELLER_ASSISTANT_FEATURES,
    isArray: true,
    description: 'Default price-list, bulk-edit, today.',
  })
  features!: string[];
  @ApiProperty({ enum: SELLER_RETENTIONS, description: 'Default 30-days.' })
  retention!: string;
}

export class SellerAssistantSettingsBody {
  @ApiProperty({ description: '0 while the built-in defaults are in force.' })
  version!: number;
  @ApiProperty({ type: SellerAssistantSettingsFields })
  settings!: SellerAssistantSettingsFields;
  @ApiProperty({ type: LastChangedDto, nullable: true })
  lastChanged!: LastChangedDto | null;
}

export class SetSellerAssistantSettingsRequest {
  @ApiProperty({ description: 'The version the caller last read (0 for the defaults).' })
  expectedVersion!: number;
  @ApiProperty({ type: SellerAssistantSettingsFields })
  settings!: SellerAssistantSettingsFields;
  @ApiProperty({
    required: false,
    description: 'Required when switching the assistant off: 1 to 500 characters.',
  })
  reason?: string;
}

// ---------------------------------------------------------------------------------------------
// The price list reader (phase 1, PR 5).

export class PriceListMappingBody {
  @ApiProperty({ required: false }) barcode?: number;
  @ApiProperty({ required: false }) sku?: number;
  @ApiProperty({ required: false }) name?: number;
  @ApiProperty({ required: false }) size?: number;
  @ApiProperty({ required: false }) brand?: number;
  @ApiProperty({ required: false }) price?: number;
  @ApiProperty({ required: false }) stock?: number;
}

export class PriceListRequest {
  @ApiProperty({ enum: ['text', 'file'] }) source!: string;
  @ApiProperty({
    required: false,
    description: 'source text: a table pasted with Tab between cells, or a comma table (500 rows).',
  })
  text?: string;
  @ApiProperty({
    required: false,
    description: 'source file: the base64 of a CSV or XLSX file of at most 5 MiB.',
  })
  data?: string;
  @ApiProperty({
    required: false,
    type: PriceListMappingBody,
    description: 'Column (0-based) per role; absent means the server guesses from the header.',
  })
  mapping?: PriceListMappingBody;
  @ApiProperty({
    enum: [true],
    description: 'The prices include GST. false is refused: the conversion is not built yet.',
  })
  pricesIncludeTax!: boolean;
  @ApiProperty({
    required: false,
    format: 'uuid',
    description:
      'A conversation id the panel made: when given, rows the seller already sells also become a ' +
      'change set (30 minutes) of price and stock suggestions. Nothing is saved to an Offer.',
  })
  conversationId?: string;
}

export class PriceFileRequest {
  @ApiProperty({
    description:
      'The base64 of a PNG, JPEG or WebP picture, or of a PDF (at most 10 pages), at most 5 MiB.',
  })
  data!: string;
}

export class PriceFileRowBody {
  @ApiProperty({ description: 'The row as the model copied it (the header is row 1).' })
  line!: number;
  @ApiProperty({ type: String, isArray: true }) cells!: string[];
}

export class PriceFileResultBody {
  @ApiProperty({ type: String, isArray: true }) header!: string[];
  @ApiProperty({ description: 'False when the file had no header: header is then the first row.' })
  hasHeader!: boolean;
  @ApiProperty({ type: PriceFileRowBody, isArray: true }) rows!: PriceFileRowBody[];
  @ApiProperty({ enum: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] })
  mediaType!: string;
  @ApiProperty() pages!: number;
  @ApiProperty({ description: 'The most rows the next step (POST price-lists) takes.' })
  maxRows!: number;
}

export class PriceListProductBody {
  @ApiProperty() productId!: string;
  @ApiProperty() productCode!: string;
  @ApiProperty({ nullable: true }) name!: string | null;
  @ApiProperty({ nullable: true }) brandName!: string | null;
  @ApiProperty({ nullable: true }) categoryName!: string | null;
  @ApiProperty() alreadySelling!: boolean;
}

export class PriceListMatchBody {
  @ApiProperty({
    enum: [
      'matched',
      'likely',
      'pick-one',
      'already-selling',
      'not-on-platform',
      'cant-sell',
      'not-checked',
    ],
  })
  status!: string;
  @ApiProperty({ required: false, enum: ['barcode', 'sku'] }) by?: string;
  @ApiProperty({ required: false, type: PriceListProductBody, nullable: true })
  product?: PriceListProductBody | null;
  @ApiProperty({ required: false, nullable: true, description: 'already-selling by SKU.' })
  offerId?: string | null;
  @ApiProperty({ required: false, type: PriceListProductBody, isArray: true })
  candidates?: PriceListProductBody[];
  @ApiProperty({ required: false }) total?: number;
  @ApiProperty({ required: false, enum: ['not-your-categories', 'no-activity'] })
  reason?: string;
}

export class PriceListCurrentBody {
  @ApiProperty({ enum: ['ready', 'not-found', 'several-variants', 'no-variant'] })
  state!: string;
  @ApiProperty({ nullable: true }) variantId!: string | null;
  @ApiProperty({ nullable: true, description: 'Regular price now, minor units as a string.' })
  priceNowMinor!: string | null;
  @ApiProperty({ nullable: true, description: 'Stock now, when the Variant has one location.' })
  stockNow!: number | null;
}

export class PriceListChangeSetBody {
  @ApiProperty() id!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty() rows!: number;
  @ApiProperty() unchanged!: number;
  @ApiProperty() withheld!: number;
  @ApiProperty() outOfRange!: number;
}

export class PriceListRowBody {
  @ApiProperty({ description: 'The line of the file or text (a spreadsheet row number).' })
  line!: number;
  @ApiProperty({ nullable: true }) barcode!: string | null;
  @ApiProperty({ nullable: true }) sku!: string | null;
  @ApiProperty({ nullable: true }) name!: string | null;
  @ApiProperty({ nullable: true }) size!: string | null;
  @ApiProperty({ nullable: true }) brand!: string | null;
  @ApiProperty({ nullable: true, description: 'Minor units of the currency, as a string.' })
  priceMinor!: string | null;
  @ApiProperty({ nullable: true }) stock!: number | null;
  @ApiProperty({ type: PriceListMatchBody }) match!: PriceListMatchBody;
  @ApiProperty({
    type: PriceListCurrentBody,
    nullable: true,
    description: 'Only for an already-selling row whose Offer is known.',
  })
  current!: PriceListCurrentBody | null;
}

export class PriceListSkippedBody {
  @ApiProperty() line!: number;
  @ApiProperty() reason!: string;
}

export class PriceListResultBody {
  @ApiProperty({ type: String, isArray: true }) header!: string[];
  @ApiProperty() hasHeader!: boolean;
  @ApiProperty({ type: PriceListMappingBody }) mapping!: PriceListMappingBody;
  @ApiProperty({
    description: 'The mapping is the server guess: show it for the seller to confirm.',
  })
  mappingGuessed!: boolean;
  @ApiProperty() currency!: string;
  @ApiProperty({ type: PriceListRowBody, isArray: true }) rows!: PriceListRowBody[];
  @ApiProperty({ type: PriceListSkippedBody, isArray: true }) skipped!: PriceListSkippedBody[];
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  counts!: Record<string, number>;
  @ApiProperty({ type: PriceListChangeSetBody, nullable: true })
  changeSet!: PriceListChangeSetBody | null;
  @ApiProperty({
    nullable: true,
    description: 'Why no change set was made when conversationId was given.',
  })
  changeSetNotice!: string | null;
}
