import { randomInt } from 'node:crypto';
import { newOrderReference } from '../domain/order-reference';
import type { OrderReferenceCode } from '../domain/order-reference';
import type { OrderReferenceSource } from '../application/ports/order-reference-source';

/**
 * Order references drawn with `crypto.randomInt` (a CSPRNG, uniform, no modulo bias), so a
 * reference says nothing about other orders and cannot be guessed from one.
 */
export class CryptoOrderReferenceSource implements OrderReferenceSource {
  next(): OrderReferenceCode {
    return newOrderReference((maxExclusive) => randomInt(maxExclusive));
  }
}
