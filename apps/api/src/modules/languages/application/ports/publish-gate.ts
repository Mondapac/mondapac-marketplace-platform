import type { CallContext } from '@mondapac/shared-kernel';

/** The gate's answer for one language: ready, or how many checks are still not done. */
export interface PublishGateAnswer {
  readonly ready: boolean;
  readonly checksLeft: number;
}

/**
 * The pre-publish gate of a language (ADR-0057 decision 7: publish only with a green gate, checked
 * again on the server). Asked before the publish's unit; an error counts as not ready.
 */
export interface PublishGate {
  check(context: CallContext, language: string): Promise<PublishGateAnswer>;
}

export const PUBLISH_GATE = Symbol('PUBLISH_GATE');

/**
 * The gate until build phase 10 brings its checks (site text and mail reviewed, fixed lists,
 * claim words, lawyer and native reviewer sign-offs): fail closed, one check left, so no language
 * can be published before the full gate exists.
 */
export const PENDING_PUBLISH_GATE: PublishGate = Object.freeze({
  check: () => Promise.resolve({ ready: false, checksLeft: 1 }),
});
