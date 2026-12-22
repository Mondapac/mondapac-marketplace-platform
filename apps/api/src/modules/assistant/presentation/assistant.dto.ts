import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import { ApiProperty } from '@nestjs/swagger';
import { FEEDBACK_REASONS, RATINGS } from '../domain/feedback';
import {
  AUDIENCES,
  BOUNDS,
  REPLY_LANGUAGES,
  RETENTIONS,
  SCOPES,
  SUPPORT_HANDOFFS,
  USER_GROUPS,
} from '../domain/assistant-settings';

// Bodies of the assistant settings routes.

export class AssistantSettingsFields {
  @ApiProperty({ description: 'The kill switch. Default false.' })
  enabled!: boolean;
  @ApiProperty({ enum: AUDIENCES, description: 'Who sees it. Default internal.' })
  audience!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    minimum: BOUNDS.audiencePercent.min,
    maximum: BOUNDS.audiencePercent.max,
    description: 'Required when audience is percent; null otherwise.',
  })
  audiencePercent!: number | null;
  @ApiProperty({
    enum: SCOPES,
    description:
      'Default read-only. cart-suggestions adds the cart card and cart-action cards (the buyer confirms each change).',
  })
  scope!: string;
  @ApiProperty({ enum: USER_GROUPS, description: 'Default guests-and-customers.' })
  users!: string;
  @ApiProperty({ ...BOUNDS.guestMessageLimit, description: 'Per 10 minutes. Default 20.' })
  guestMessageLimit!: number;
  @ApiProperty({ ...BOUNDS.customerMessageLimit, description: 'Per 10 minutes. Default 40.' })
  customerMessageLimit!: number;
  @ApiProperty({
    enum: RETENTIONS,
    description: 'Default 30-days; a guest is kept 30 days at most.',
  })
  retention!: string;
  @ApiProperty({ enum: REPLY_LANGUAGES, description: "Default buyer (the buyer's language)." })
  replyLanguage!: string;
  @ApiProperty({
    enum: SUPPORT_HANDOFFS,
    description: 'Default email-link; in-panel-form is not available yet.',
  })
  supportHandoff!: string;
  @ApiProperty({
    type: Boolean,
    description:
      'Basket proposals from a list: the assistant may plan a typed or pasted shopping list ' +
      'into a basket card the buyer reviews. Default false. Adds nothing to a cart by itself.',
  })
  basketProposals!: boolean;
  @ApiProperty({
    type: Boolean,
    description:
      'Economic basket: a planned list may take the cheapest picks by price per kilo, litre or ' +
      'item, and a budget. Works only with basketProposals on. Default false.',
  })
  economicBasket!: boolean;
  @ApiProperty({
    type: Boolean,
    description:
      "Diet and allergy basket: a basket plan leaves out products by the buyer's allergens and " +
      "diets, from recorded and reviewed food facts only, and applies a signed-in buyer's saved " +
      'food preferences. Default false. Works only with basketProposals.',
  })
  dietBasket!: boolean;
  @ApiProperty({
    type: Boolean,
    description:
      '"Read photo of a list" (stage 3): a buyer may send a photo of a shopping list, read into ' +
      'lines the buyer checks. Default false; works only with basketProposals on.',
  })
  listPhotos!: boolean;
  @ApiProperty({ ...BOUNDS.guestPhotoLimit, description: 'Photos per hour. Default 2; 0: none.' })
  guestPhotoLimit!: number;
  @ApiProperty({
    ...BOUNDS.customerPhotoLimit,
    description: 'Photos per hour. Default 5; 0: none.',
  })
  customerPhotoLimit!: number;
  @ApiProperty({
    type: Boolean,
    description:
      'Check delivery area: the assistant may answer whether the store delivers to a postcode, ' +
      'on a card. Default false.',
  })
  deliveryAreaCheck!: boolean;
  @ApiProperty({
    type: Boolean,
    description:
      'Rating summaries: the assistant may show the published rating card of a product or a ' +
      'store. Default false.',
  })
  reviewSummaries!: boolean;
  @ApiProperty({
    type: Boolean,
    description:
      'Current offers: the assistant may show the live automatic offers (no codes). Default false.',
  })
  offersList!: boolean;
  @ApiProperty({
    type: Boolean,
    description:
      "Order status: the assistant may show a signed-in buyer's own orders and where they " +
      'stand, on a card. Never another buyer, never a change. Default false.',
  })
  orderStatus!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    maxLength: BOUNDS.welcomeTextLength,
    description: 'null or empty: the storefront default. No control characters, < or >.',
  })
  welcomeText!: string | null;
}

export class UnavailableOptionsBody {
  @ApiProperty({ enum: SCOPES, isArray: true })
  scope!: string[];
  @ApiProperty({ enum: SUPPORT_HANDOFFS, isArray: true })
  supportHandoff!: string[];
}

export class AutoOffBody {
  @ApiProperty({ description: 'When a cap switched the assistant off (ISO instant).' })
  at!: string;
  @ApiProperty({ enum: ['daily', 'monthly'] })
  cap!: string;
}

export class AssistantSpendBody {
  @ApiProperty({ description: 'Spend today, micro US dollars (the Market calendar).' })
  todayMicroUsd!: number;
  @ApiProperty({ description: 'Spend this month, micro US dollars.' })
  monthMicroUsd!: number;
  @ApiProperty({ description: 'Conversations started today.' })
  conversationsToday!: number;
  @ApiProperty({ type: AutoOffBody, nullable: true })
  lastAutoOff!: AutoOffBody | null;
}

export class AssistantSettingsBody {
  @ApiProperty({
    description: '0 while the built-in defaults are in force, then 1, 2, ... per change.',
  })
  version!: number;
  @ApiProperty({ type: AssistantSettingsFields })
  settings!: AssistantSettingsFields;
  @ApiProperty({ enum: ['set', 'not-set'], description: 'The key itself is never returned.' })
  apiKey!: string;
  @ApiProperty({ type: AssistantSpendBody })
  spend!: AssistantSpendBody;
  @ApiProperty({ type: UnavailableOptionsBody })
  unavailableOptions!: UnavailableOptionsBody;
  @ApiProperty({
    type: LastChangedDto,
    nullable: true,
    description: 'Who changed the settings last and when; null while the defaults are in force.',
  })
  lastChanged!: LastChangedDto | null;
}

export class SetAssistantSettingsRequest {
  @ApiProperty({ description: 'The version the caller last read (0 for the defaults).' })
  expectedVersion!: number;
  @ApiProperty({
    type: AssistantSettingsFields,
    description: 'Every field, replacing the current ones.',
  })
  settings!: AssistantSettingsFields;
}

/** The request header that carries an internal preview token to the storefront routes. */
export const PREVIEW_HEADER = 'x-assistant-preview';

export class PreviewTokenBody {
  @ApiProperty({
    description:
      'Send it as the x-assistant-preview header with the storefront read and each message. ' +
      'Never store it beyond the browser tab; it names no account.',
  })
  token!: string;
  @ApiProperty({ description: 'ISO 8601 instant (UTC), 30 minutes after issue.' })
  expiresAt!: string;
}

export class StorefrontRetentionBody {
  @ApiProperty({ description: '0, 30 or 365.' }) customer!: number;
  @ApiProperty({ description: '0 or 30 (a guest is kept 30 days at most).' }) guest!: number;
}

export class StorefrontAssistantBody {
  @ApiProperty({ description: 'Switched on, configured, and this visitor is in the rollout.' })
  enabled!: boolean;
  @ApiProperty({ description: 'A guest may chat; false asks a guest to sign in.' })
  guestsAllowed!: boolean;
  @ApiProperty({ enum: REPLY_LANGUAGES })
  replyLanguage!: string;
  @ApiProperty({ nullable: true, type: String, description: 'null: the storefront default text.' })
  welcomeText!: string | null;
  @ApiProperty({
    type: StorefrontRetentionBody,
    nullable: true,
    description:
      'How many days a conversation is kept (0: not kept), for a signed-in customer and for a ' +
      'guest; null while the assistant is off for this visitor.',
  })
  retentionDays!: StorefrontRetentionBody | null;
  @ApiProperty({
    type: [String],
    description:
      "Fixed button texts in the buyer's language (lang, when the Market supports it; else the " +
      "Market's default); empty while the assistant is off for this visitor.",
  })
  quickPrompts!: string[];
  @ApiProperty({
    description: 'A valid internal preview token was sent: the widget marks itself a preview.',
  })
  preview!: boolean;
  @ApiProperty({
    description:
      'The widget offers "Photo of a list" (stage 3): the switch, basket proposals and the ' +
      "reader's gateway status are on. False while the assistant is off for this visitor.",
  })
  listPhoto!: boolean;
}

export class ListPhotoRequest {
  @ApiProperty({ description: 'The base64 of a JPEG, PNG or WebP photo of at most 2 MiB.' })
  data!: string;
  @ApiProperty({
    required: false,
    type: String,
    description: "The widget's random visitor id (16 to 64 of A-Z a-z 0-9 _ -), for a rollout.",
  })
  visitor?: string;
}

export class ListPhotoItemBody {
  @ApiProperty({ description: 'The product as written, 1 to 80 characters, plain text.' })
  text!: string;
  @ApiProperty({ nullable: true, type: Number, description: 'The amount written, or null.' })
  quantity!: number | null;
  @ApiProperty({ nullable: true, type: String, description: 'The unit written, or null.' })
  unit!: string | null;
  @ApiProperty({ enum: ['high', 'low'], description: 'low: shown to the buyer as "not sure".' })
  confidence!: string;
}

export class ListPhotoResultBody {
  @ApiProperty({
    type: [ListPhotoItemBody],
    description: 'At most 40 lines, in the order written.',
  })
  items!: ListPhotoItemBody[];
  @ApiProperty({ description: 'The photo held more lines than a list may have.' })
  truncated!: boolean;
}

export class SendMessageRequest {
  @ApiProperty({ description: "The buyer's message: 1 to 1000 characters." })
  text!: string;
  @ApiProperty({
    required: false,
    type: String,
    description: "The widget's random visitor id (16 to 64 of A-Z a-z 0-9 _ -), for a rollout.",
  })
  visitor?: string;
}

export class FeedbackRequest {
  @ApiProperty({ enum: RATINGS })
  rating!: string;
  @ApiProperty({
    enum: FEEDBACK_REASONS,
    required: false,
    nullable: true,
    description: 'Only with rating down.',
  })
  reason?: string | null;
}

export class FeedbackBody {
  @ApiProperty({ enum: RATINGS })
  rating!: string;
  @ApiProperty({ enum: FEEDBACK_REASONS, nullable: true, type: String })
  reason!: string | null;
}

export class InsightsDayBody {
  @ApiProperty({ description: "A day of the Market's calendar, YYYY-MM-DD." })
  day!: string;
  @ApiProperty()
  conversations!: number;
  @ApiProperty({ description: 'Micro US dollars (1e-6 USD).' })
  spendMicroUsd!: number;
}

export class InsightsFeedbackBody {
  @ApiProperty()
  up!: number;
  @ApiProperty()
  down!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Up / (up + down), 0 to 1.' })
  upShare!: number | null;
  @ApiProperty({
    description:
      'Thumbs down by reason: wrong, not-found, other (a down without a reason is in none).',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reasons!: Record<string, number>;
}

export class UnansweredRowBody {
  @ApiProperty({ description: 'The latest wording of the group, masked, 200 characters at most.' })
  query!: string;
  @ApiProperty()
  count!: number;
  @ApiProperty({ description: 'ISO 8601 instant.' })
  lastAt!: string;
  @ApiProperty({
    description: 'Turns of the group by reason: unavailable, tool-failed, no-results, thumbs-down.',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reasons!: Record<string, number>;
}

export class UnansweredBody {
  @ApiProperty({ description: 'Groups, at most 200.' })
  total!: number;
  @ApiProperty()
  page!: number;
  @ApiProperty()
  pageSize!: number;
  @ApiProperty({ description: 'True when more flagged turns existed than were read.' })
  truncated!: boolean;
  @ApiProperty({ type: [UnansweredRowBody] })
  rows!: UnansweredRowBody[];
}

export class InsightsBody {
  @ApiProperty()
  from!: string;
  @ApiProperty()
  to!: string;
  @ApiProperty({ type: [InsightsDayBody] })
  days!: InsightsDayBody[];
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  totals!: { conversations: number; spendMicroUsd: number };
  @ApiProperty({ type: InsightsFeedbackBody })
  feedback!: InsightsFeedbackBody;
  @ApiProperty({ description: 'Assistant replies that showed the support card.' })
  handoffs!: number;
  @ApiProperty({ type: UnansweredBody })
  unanswered!: UnansweredBody;
}
