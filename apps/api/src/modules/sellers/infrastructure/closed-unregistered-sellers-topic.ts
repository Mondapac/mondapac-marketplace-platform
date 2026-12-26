import { FailClosedPlaceholder } from '../../../platform/placeholders/placeholder-markers';
import type { UnregisteredSellersTopic } from '../application/ports/buying-gate';

/**
 * Stands in for `tax`'s adviser topics until tax section PR 1.7 (ADR-0073 decision 3.5): the topic
 * `unregistered-sellers` is not open, so a seller who is not registered is closed for buying wherever
 * the gate is enforced. PR 1.7 replaces it with a late-bound reader that a module of its own binds.
 */
@FailClosedPlaceholder('tax.unregisteredSellersTopic')
export class ClosedUnregisteredSellersTopic implements UnregisteredSellersTopic {
  isOpen(): Promise<boolean> {
    return Promise.resolve(false);
  }
}
