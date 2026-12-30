import { Module, type DynamicModule, type Type } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';

/**
 * What the lawyer must confirm before a feature may run in a Market, one lock each (ADR-0073
 * decision 4.6). An admin records the answer on the Adviser answers page.
 */
export const LEGAL_TOPICS = ['guest-sign-up-forms', 'push-marketing', 'google-one-tap'] as const;
export type LegalTopic = (typeof LEGAL_TOPICS)[number];

/**
 * Whether the Market's recorded legal answer opens a topic. `tax` answers it, because it holds the
 * answers of every adviser. A port here because `tax` imports `identity`, which imports no module
 * (identity brief R7).
 */
export interface LegalTopicGate {
  /**
   * True only while a recorded answer says the plan is right; false without one, and when it cannot
   * be read (fail closed). It opens a unit of its own: ask before opening one, never inside.
   */
  isOpen(context: CallContext, topic: LegalTopic): Promise<boolean>;
}

export const LEGAL_TOPIC_GATE = Symbol('LEGAL_TOPIC_GATE');
/** The implementation, as the module passed to {@link LegalTopicsModule} exports it. */
export const LEGAL_TOPIC_GATE_SOURCE = Symbol('LEGAL_TOPIC_GATE_SOURCE');

/**
 * Global: exports the port's token only. `modules/index.ts` passes the module that provides and
 * exports the source (`tax`), so `platform/` imports no module.
 */
@Module({})
export class LegalTopicsModule {
  static register(source: Type): DynamicModule {
    return {
      module: LegalTopicsModule,
      global: true,
      imports: [source],
      providers: [{ provide: LEGAL_TOPIC_GATE, useExisting: LEGAL_TOPIC_GATE_SOURCE }],
      exports: [LEGAL_TOPIC_GATE],
    };
  }
}
