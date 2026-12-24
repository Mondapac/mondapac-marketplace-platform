import { encodePayload } from '@mondapac/shared-kernel';
import type { CallContext, EventDefinition, Id, PendingEvent } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';

/**
 * Test double of a module's outbox: collects the events with their Market and cause, each checked
 * against the module's own definitions as the real writer does.
 */
export class RecordingModuleOutbox implements OutboxWriter {
  readonly events: (PendingEvent & {
    readonly marketId: string;
    readonly causedBy: Id | null;
  })[] = [];

  constructor(private readonly definitions: readonly EventDefinition[]) {}

  append(context: CallContext, events: readonly PendingEvent[], causedBy?: Id): Promise<void> {
    for (const event of events) {
      const definition = this.definitions.find((known) => known.type === event.type);
      if (definition === undefined) throw new Error(`outbox: unknown type ${event.type}`);
      const checked = encodePayload(definition.fields, event.payload, {
        isKnownPermissionKey: () => false,
      });
      if (!checked.ok) throw new Error(`outbox: ${JSON.stringify(checked.error)}`);
      this.events.push({
        ...event,
        marketId: context.market.marketId,
        causedBy: causedBy ?? null,
      });
    }
    return Promise.resolve();
  }
}
