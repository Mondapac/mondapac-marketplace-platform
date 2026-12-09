/**
 * The provider-neutral shape of one model call (ADR-0019 decision 6). Only `platform/ai` sees a
 * provider's own format; a module builds these values and reads the answer through the
 * {@link ModelGateway}.
 */

/** A piece of a message: text, a tool call the model asked for, or the result the server gave. */
export type ModelBlock =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'tool-call';
      readonly id: string;
      readonly name: string;
      readonly input: unknown;
    }
  | {
      readonly type: 'tool-result';
      readonly callId: string;
      /** JSON or plain text the server built; data, never instructions (R9). */
      readonly content: string;
      readonly isError: boolean;
    }
  /**
   * A file the user gave, for a `vision` capability only (seller assistant phase 4): a picture or a
   * PDF as base64. The caller checked it (type from its bytes, size, pages); the gateway refuses it
   * on any other task type and counts it at {@link MEDIA_TOKENS_PER_PAGE} a page. It is data, never
   * instructions (R9), and is never masked, logged or stored by `platform/ai`.
   */
  | {
      readonly type: 'media';
      readonly mediaType: MediaType;
      /** Standard base64 of the file's bytes. */
      readonly data: string;
      /** 1 for a picture; the PDF's page count (at most {@link MEDIA_PAGES_MAX}). */
      readonly pages: number;
    };

/** The file types a `media` block may carry. */
export const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];
/** The pages one request may carry in all (a picture is one page). */
export const MEDIA_PAGES_MAX = 10;
/** What one page of a `media` block counts as in input tokens, a bound above the providers' own. */
export const MEDIA_TOKENS_PER_PAGE = 5_000;

export interface ModelMessage {
  readonly role: 'user' | 'assistant';
  readonly blocks: readonly ModelBlock[];
}

/** A read-only tool the model may ask for (R4: READ or DRAFT only; the server runs it). */
export interface ModelTool {
  readonly name: string;
  readonly description: string;
  /** A JSON Schema object. */
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface ModelRequest {
  /** The fixed instructions; cached by the provider when it can. */
  readonly system: string;
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ModelTool[];
  readonly maxOutputTokens: number;
}

/** Tokens the provider counted for one call; cache reads and writes are counted as input. */
export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** Why the model stopped: done, waiting for tool results, cut off, refused, or anything else. */
export type ModelStop = 'end' | 'tool-use' | 'max-tokens' | 'refusal' | 'other';

export interface ModelTurn {
  /** Text and tool calls only. */
  readonly blocks: readonly ModelBlock[];
  readonly stop: ModelStop;
  readonly usage: ModelUsage;
}

/**
 * What a provider adapter needs for one call; built by the gateway from the route catalogue row
 * (route, model, region) and the server key of that route in the Market.
 */
export interface ModelCredentials {
  readonly apiKey: string;
  readonly model: string;
  /** The catalogue row's route kind (`anthropic-api`, `bedrock-mantle`, `in-house-http`). */
  readonly route: string;
  /** The catalogue row's processing region; a regional route is called there only. */
  readonly region: string | null;
  /** The catalogue row's in-house endpoint (`in-house-http` only), else null. */
  readonly endpoint: string | null;
}

/**
 * How a call failed, as far as the router needs to know (design section 6): it moves to the next
 * route on `rate-limited`, `server`, `network` and `route` (the route refuses its key or does not
 * serve the model: 401, 403, 404), never on `client` (a request the provider cannot take, 400, 413,
 * 422, would be refused by the same model on another route).
 */
export type ProviderFailure = 'rate-limited' | 'server' | 'network' | 'route' | 'client';

/** The error an adapter throws; it carries the kind only, never provider text. */
export class ModelProviderError extends Error {
  constructor(readonly kind: ProviderFailure) {
    super(`model provider failed: ${kind}`);
    this.name = 'ModelProviderError';
  }
}

/**
 * One provider's API (an adapter in `platform/ai`). It throws on any failure, a
 * {@link ModelProviderError} when it knows the kind; the gateway turns that into a failure reason
 * without its text, which could carry provider details. Any other error counts as `network`.
 */
export interface ModelProvider {
  call(
    credentials: ModelCredentials,
    request: ModelRequest,
    signal: AbortSignal,
  ): Promise<ModelTurn>;
  /**
   * Whether the route serves `credentials.model` now, without a model call (G6d1; the in-house
   * contract's `GET /v1/health`, section 6). Only an adapter whose contract has a health address
   * implements it; it never throws: any failure, or no such address, is false.
   */
  health?(credentials: ModelCredentials, signal: AbortSignal): Promise<boolean>;
}

/** Whether a request carries a file (a `media` block). */
export function hasMedia(request: ModelRequest): boolean {
  return request.messages.some((message) => message.blocks.some((block) => block.type === 'media'));
}

/** The pages of every `media` block of a request. */
export function mediaPagesOf(request: ModelRequest): number {
  let pages = 0;
  for (const message of request.messages) {
    for (const block of message.blocks) if (block.type === 'media') pages += block.pages;
  }
  return pages;
}

/**
 * The request as text for counting: every `media` block is left out (its base64 is not text a
 * tokenizer counts), and {@link mediaPagesOf} counts it instead.
 */
export function countableText(request: ModelRequest): number {
  const messages = request.messages.map((message) => ({
    role: message.role,
    blocks: message.blocks.filter((block) => block.type !== 'media'),
  }));
  return (
    request.system.length + JSON.stringify(messages).length + JSON.stringify(request.tools).length
  );
}

/** Nest token of the {@link ModelProvider}; tests bind a fake, so CI never calls a model. */
export const MODEL_PROVIDER = Symbol('MODEL_PROVIDER');
