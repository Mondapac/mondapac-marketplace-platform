import type { CapabilitySpec } from '../../../platform/ai/capability';
import {
  WRITER_MAX_INPUT_TOKENS,
  WRITER_MAX_OUTPUT_TOKENS,
  WRITER_PROMPT_VERSION,
  WRITER_TIMEOUT_MS,
} from '../domain/description-writer/writer-prompt';
import {
  LABEL_READ_MAX_OUTPUT_TOKENS,
  LABEL_READ_PROMPT_VERSION,
  LABEL_READ_TIMEOUT_MS,
} from '../domain/food-label-read';

/**
 * catalog's AI capabilities (docs/design/domain/platform-ai.md section 4), registered with the
 * gateway at boot. The description writer (AIS-03) is two capabilities, one per audience: a seller
 * writes for their own product under their own switch (SEL-25), an admin writes platform content.
 * One call, no tools (R4, R9); the caps are the writer's own limits.
 */
const WRITER = {
  task: 'write',
  maxInputTokens: WRITER_MAX_INPUT_TOKENS,
  maxOutputTokens: WRITER_MAX_OUTPUT_TOKENS,
  maxToolRounds: 0,
  timeoutMs: WRITER_TIMEOUT_MS,
  promptVersion: WRITER_PROMPT_VERSION,
  // The product text typed in the form: the category of seller texts (ADR-0019 decision 3), also
  // when an admin types it.
  dataCategories: ['seller-text'],
} as const;

export const DESCRIPTION_WRITER_SELLER = 'catalog.description-writer.seller';
export const DESCRIPTION_WRITER_ADMIN = 'catalog.description-writer.admin';

/**
 * Reading the label photo of a food pack into a draft of the Food facts card (diet and allergen
 * plan 8b, DA2 part 5; ADR-0061): the `vision` task type, one call with the photo and no tools
 * (R9), seller-scoped. The seller checks every value before it is saved (R4).
 */
export const LABEL_READ = 'catalog.label-read';

export const CATALOG_AI_CAPABILITIES: readonly CapabilitySpec[] = [
  { id: DESCRIPTION_WRITER_SELLER, audience: 'seller', sellerScoped: true, ...WRITER },
  { id: DESCRIPTION_WRITER_ADMIN, audience: 'admin', sellerScoped: false, ...WRITER },
  {
    id: LABEL_READ,
    audience: 'seller',
    task: 'vision',
    sellerScoped: true,
    // One photo at the gateway's fixed weight a page, the fixed instructions and the code list.
    maxInputTokens: 12_000,
    maxOutputTokens: LABEL_READ_MAX_OUTPUT_TOKENS,
    maxToolRounds: 0,
    timeoutMs: LABEL_READ_TIMEOUT_MS,
    promptVersion: LABEL_READ_PROMPT_VERSION,
    // The seller's photo of a food pack's printed label (ADR-0061).
    dataCategories: ['product-label'],
  },
];
