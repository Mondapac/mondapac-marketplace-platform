import type { CapabilitySpec } from '../../../platform/ai/capability';
import {
  MAX_INPUT_TOKENS,
  MAX_MODEL_ROUNDS,
  MAX_OUTPUT_TOKENS,
  MODEL_TIMEOUT_MS,
} from '../domain/conversation';
import { PROMPT_VERSION } from '../domain/instructions';
import { SELLER_PROMPT_VERSION } from '../domain/seller-instructions';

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
];
