import type { CapabilitySpec } from '../../../platform/ai/capability';
import {
  MAX_INPUT_TOKENS,
  MAX_MODEL_ROUNDS,
  MAX_OUTPUT_TOKENS,
  MODEL_TIMEOUT_MS,
} from '../domain/conversation';
import { PROMPT_VERSION } from '../domain/instructions';
import { SELLER_PROMPT_VERSION } from '../domain/seller-instructions';
import {
  SELLER_READ_FILE_MAX_OUTPUT_TOKENS,
  SELLER_READ_FILE_PROMPT_VERSION,
} from '../domain/seller-file';
import { LIST_PHOTO_MAX_OUTPUT_TOKENS, LIST_PHOTO_PROMPT_VERSION } from '../domain/list-photo';

/**
 * assistant's AI capabilities (docs/design/domain/platform-ai.md section 4), registered with the
 * gateway at boot. The buyer chat (AIC-*) is market-only: guests and customers, READ and DRAFT
 * tools, one `run` per model round.
 */
export const BUYER_CHAT = 'assistant.buyer-chat';

/**
 * The seller assistant (seller assistant design section 10; build phase 0): its chat in the seller
 * panel, and the reading of a pasted or uploaded price list (phase 1, no tools). Both are
 * seller-scoped, so the gateway also evaluates the seller's own AI switch (SEL-25) and counts the
 * seller's day; the seller's plan (`assistant.seller`) and the Market's "Seller assistant" switch
 * are checked by this module before the gateway is asked.
 */
export const SELLER_CHAT = 'assistant.seller-chat';
export const SELLER_EXTRACT = 'assistant.seller-extract';
/**
 * Reading a picture or PDF of a price list or invoice into a table the seller checks (phase 4):
 * the `vision` task type, one call with the file and no tools (R9), seller-scoped.
 */
export const SELLER_READ_FILE = 'assistant.seller-read-file';

/**
 * Reading a buyer's photo of a shopping list into lines the buyer checks (stage 3, ADR-0062): the
 * `vision` task type, one call with the photo and no tools (R9), for guests and customers.
 */
export const BUYER_READ_LIST = 'assistant.buyer-read-list';

export const ASSISTANT_AI_CAPABILITIES: readonly CapabilitySpec[] = [
  {
    id: BUYER_CHAT,
    audience: 'buyer',
    task: 'chat',
    sellerScoped: false,
    maxInputTokens: MAX_INPUT_TOKENS,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    maxToolRounds: MAX_MODEL_ROUNDS,
    timeoutMs: MODEL_TIMEOUT_MS,
    promptVersion: PROMPT_VERSION,
    // The customer's own message; the tools read public catalogue data only (no order tool yet).
    dataCategories: ['customer-message'],
  },
  {
    id: SELLER_CHAT,
    audience: 'seller',
    task: 'chat',
    sellerScoped: true,
    maxInputTokens: MAX_INPUT_TOKENS,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    maxToolRounds: MAX_MODEL_ROUNDS,
    timeoutMs: MODEL_TIMEOUT_MS,
    promptVersion: SELLER_PROMPT_VERSION,
    // The seller's own message and the seller's own product texts (ADR-0019 decision 3).
    dataCategories: ['seller-text'],
  },
  {
    id: SELLER_EXTRACT,
    audience: 'seller',
    task: 'extract',
    sellerScoped: true,
    maxInputTokens: MAX_INPUT_TOKENS,
    maxOutputTokens: 4_000,
    // One call, no tools (R9: a file is data); the server matches the rows.
    maxToolRounds: 0,
    timeoutMs: MODEL_TIMEOUT_MS,
    promptVersion: SELLER_PROMPT_VERSION,
    dataCategories: ['seller-text'],
  },
  {
    id: SELLER_READ_FILE,
    audience: 'seller',
    task: 'vision',
    sellerScoped: true,
    // Up to 10 pages at the gateway's fixed weight a page, and the fixed instructions.
    maxInputTokens: 60_000,
    maxOutputTokens: SELLER_READ_FILE_MAX_OUTPUT_TOKENS,
    maxToolRounds: 0,
    timeoutMs: 60_000,
    promptVersion: SELLER_READ_FILE_PROMPT_VERSION,
    // The seller's own picture or PDF of a price list or invoice (john, 9 Dec 2026).
    dataCategories: ['seller-file'],
  },
  {
    id: BUYER_READ_LIST,
    audience: 'buyer',
    task: 'vision',
    sellerScoped: false,
    // One photo at the gateway's fixed weight a page, and the fixed instructions.
    maxInputTokens: 8_000,
    maxOutputTokens: LIST_PHOTO_MAX_OUTPUT_TOKENS,
    maxToolRounds: 0,
    timeoutMs: 30_000,
    promptVersion: LIST_PHOTO_PROMPT_VERSION,
    // The buyer's own photo of a shopping list (ADR-0062).
    dataCategories: ['customer-photo'],
  },
];
