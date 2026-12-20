import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AiGateway } from '../../../platform/ai/ai-gateway';
import { LABEL_READ } from '../contracts/ai-capabilities';
import type {
  LabelReadAnswer,
  LabelReadAvailability,
  LabelReadModel,
  LabelReadRequest,
} from '../application/ports/label-read';

/**
 * {@link LabelReadModel} on `platform/ai`'s gateway (this file is on the boundary allow-list, with
 * the description writer's), as the `catalog.label-read` capability. The photo travels as one
 * `media` block of a JPEG (one page) in the only user message, with the fixed question after it;
 * the gateway refuses a file on any capability that is not `vision`, counts the page at its fixed
 * weight and reserves the most the call can cost before it is sent. The answer is used only when
 * the model ended its turn normally with text alone.
 */
export class GatewayLabelReadModel implements LabelReadModel {
  constructor(private readonly gateway: AiGateway) {}

  async availability(context: CallContext, sellerId: Id<'Seller'>): Promise<LabelReadAvailability> {
    const status = await this.gateway.status(LABEL_READ, context, { sellerId });
    if (status.on) return 'on';
    return status.reason === 'over-budget' ? 'over-budget' : 'off';
  }

  async read(
    context: CallContext,
    sellerId: Id<'Seller'>,
    request: LabelReadRequest,
    timeoutMs: number,
  ): Promise<LabelReadAnswer> {
    const run = await this.gateway.run(
      LABEL_READ,
      context,
      {
        system: request.system,
        messages: [
          {
            role: 'user',
            blocks: [
              { type: 'media', mediaType: 'image/jpeg', data: request.photoBase64, pages: 1 },
              { type: 'text', text: request.question },
            ],
          },
        ],
        tools: [],
        maxOutputTokens: request.maxOutputTokens,
      },
      { sellerId, timeoutMs },
    );
    if (!run.ok) {
      const failure =
        run.reason === 'off'
          ? 'not-configured'
          : run.reason === 'over-budget'
            ? 'over-budget'
            : run.reason === 'timeout'
              ? 'timeout'
              : 'unavailable';
      return { ok: false, failure };
    }
    const { turn } = run;
    if (turn.stop !== 'end' || turn.blocks.some((block) => block.type !== 'text')) {
      return { ok: false, failure: 'incomplete' };
    }
    const text = turn.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('');
    return text.trim().length === 0 ? { ok: false, failure: 'incomplete' } : { ok: true, text };
  }
}
