import { createHash } from 'node:crypto';
import { foodFactsFingerprintText, type FingerprintFacts } from '../../domain/diet-review';

/** The fingerprint of a product's food facts: `sha256:` and 64 hex digits of the canonical text. */
export function foodFactsHashOf(facts: FingerprintFacts): string {
  return `sha256:${createHash('sha256').update(foodFactsFingerprintText(facts)).digest('hex')}`;
}
