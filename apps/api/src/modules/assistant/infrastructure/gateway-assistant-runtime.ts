import type { CallContext, Id, MarketId } from '@mondapac/shared-kernel';
import type { AiGateway } from '../../../platform/ai/ai-gateway';
import type { ModelRequest } from '../../../platform/ai/model-provider';
import {
  BUYER_CHAT,
  BUYER_READ_LIST,
  SELLER_CHAT,
  SELLER_READ_FILE,
} from '../contracts/ai-capabilities';
import type { ListPhotoRuntime } from '../application/ports/list-photo';
import type {
  SellerAssistantRuntime,
  SellerFileRuntime,
} from '../application/ports/seller-assistant';
import type {
  AssistantRuntime,
  ModelAnswer,
  RuntimeAvailability,
} from '../application/ports/assistant-runtime';

/**
 * {@link AssistantRuntime} on `platform/ai`'s gateway (this file is on its boundary allow-list),
 * as the `assistant.buyer-chat` capability. It never sees the API key: the gateway answers only
 * whether the chat may run, and prices each call so the spend caps can be counted. The models are
 * the Market's list for the chat task type (AI Gateway settings); without one the chat is off.
 */
export class GatewayAssistantRuntime implements AssistantRuntime {
  constructor(private readonly gateway: AiGateway) {}

  apiKeyConfigured(marketId: MarketId): boolean {
    return this.gateway.setup(marketId).keyConfigured;
  }

  async availability(context: CallContext): Promise<RuntimeAvailability> {
    const status = await this.gateway.status(BUYER_CHAT, context, {});
    if (status.on) return 'on';
    // A full cap is the gateway's cap answer: the assistant shows itself paused (G4d2).
    return status.reason === 'over-budget' ? 'over-budget' : 'off';
  }

  async complete(
    context: CallContext,
    request: ModelRequest,
    timeoutMs: number,
    turnId: string,
  ): Promise<ModelAnswer> {
    const run = await this.gateway.run(BUYER_CHAT, context, request, { timeoutMs, turnId });
    if (run.ok) return { ok: true, turn: run.turn, costMicroUsd: run.costMicroUsd };
    // A full AI budget cap (or the gateway's round or input cap) ends the turn as unavailable.
    const failure =
      run.reason === 'off'
        ? 'not-configured'
        : run.reason === 'timeout'
          ? 'timeout'
          : 'unavailable';
    return { ok: false, failure, costMicroUsd: run.costMicroUsd };
  }
}

/**
 * {@link SellerAssistantRuntime} on the same gateway, as the `assistant.seller-chat` capability
 * (seller-scoped: the gateway evaluates the seller's own AI switch, SEL-25, the acting-as state and
 * counts the seller's day). The seller comes from the session, never from the model.
 */
export class GatewaySellerAssistantRuntime implements SellerAssistantRuntime {
  constructor(private readonly gateway: AiGateway) {}

  async availability(context: CallContext, sellerId: Id<'Seller'>): Promise<RuntimeAvailability> {
    const status = await this.gateway.status(SELLER_CHAT, context, { sellerId });
    if (status.on) return 'on';
    return status.reason === 'over-budget' ? 'over-budget' : 'off';
  }

  async complete(
    context: CallContext,
    sellerId: Id<'Seller'>,
    request: ModelRequest,
    timeoutMs: number,
    turnId: string,
  ): Promise<ModelAnswer> {
    const run = await this.gateway.run(SELLER_CHAT, context, request, {
      sellerId,
      timeoutMs,
      turnId,
    });
    if (run.ok) return { ok: true, turn: run.turn, costMicroUsd: run.costMicroUsd };
    const failure =
      run.reason === 'off'
        ? 'not-configured'
        : run.reason === 'timeout'
          ? 'timeout'
          : 'unavailable';
    return { ok: false, failure, costMicroUsd: run.costMicroUsd };
  }
}

/**
 * {@link SellerFileRuntime} on the same gateway, as the `assistant.seller-read-file` capability
 * (the `vision` task type; seller-scoped). The file travels in the request as a `media` block; the
 * gateway refuses it on any other capability, counts a page at a fixed weight and reserves the
 * most the call can cost before it is sent.
 */
export class GatewaySellerFileRuntime implements SellerFileRuntime {
  constructor(private readonly gateway: AiGateway) {}

  async availability(context: CallContext, sellerId: Id<'Seller'>): Promise<RuntimeAvailability> {
    const status = await this.gateway.status(SELLER_READ_FILE, context, { sellerId });
    if (status.on) return 'on';
    return status.reason === 'over-budget' ? 'over-budget' : 'off';
  }

  async read(
    context: CallContext,
    sellerId: Id<'Seller'>,
    request: ModelRequest,
    timeoutMs: number,
  ): Promise<ModelAnswer> {
    const run = await this.gateway.run(SELLER_READ_FILE, context, request, { sellerId, timeoutMs });
    if (run.ok) return { ok: true, turn: run.turn, costMicroUsd: run.costMicroUsd };
    const failure =
      run.reason === 'off'
        ? 'not-configured'
        : run.reason === 'timeout'
          ? 'timeout'
          : 'unavailable';
    return { ok: false, failure, costMicroUsd: run.costMicroUsd };
  }
}

/**
 * {@link ListPhotoRuntime} on the same gateway, as the `assistant.buyer-read-list` capability (the
 * `vision` task type, buyer population, no tools; ADR-0062). The photo travels as one `media` block
 * of a JPEG; the gateway refuses a file on any capability that is not `vision`, counts the page at
 * its fixed weight and reserves the most the call can cost before it is sent.
 */
export class GatewayListPhotoRuntime implements ListPhotoRuntime {
  constructor(private readonly gateway: AiGateway) {}

  async availability(context: CallContext): Promise<RuntimeAvailability> {
    const status = await this.gateway.status(BUYER_READ_LIST, context, {});
    if (status.on) return 'on';
    return status.reason === 'over-budget' ? 'over-budget' : 'off';
  }

  async read(context: CallContext, request: ModelRequest, timeoutMs: number): Promise<ModelAnswer> {
    const run = await this.gateway.run(BUYER_READ_LIST, context, request, { timeoutMs });
    if (run.ok) return { ok: true, turn: run.turn, costMicroUsd: run.costMicroUsd };
    const failure =
      run.reason === 'off'
        ? 'not-configured'
        : run.reason === 'timeout'
          ? 'timeout'
          : 'unavailable';
    return { ok: false, failure, costMicroUsd: run.costMicroUsd };
  }
}
