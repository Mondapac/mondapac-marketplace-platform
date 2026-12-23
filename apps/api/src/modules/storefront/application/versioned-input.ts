import { isRecord, problem, type Problems } from '../domain/fields';

// The inputs of a versioned document (the footer, the mega menus): a closed object that carries
// the version the screen was loaded from.

/** The version a change was made from; a problem on `expectedVersion` otherwise. */
export function expectedVersionOf(fields: Problems, raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return raw;
  problem(fields, 'expectedVersion', raw === undefined ? 'required' : 'type');
  return null;
}

/** The input as an object with no key outside `allowed`, or its problems. */
export function closedInput(
  input: unknown,
  allowed: readonly string[],
): Problems | Record<string, unknown> {
  if (!isRecord(input)) return [{ path: '', code: 'type' }];
  const fields: Problems = [];
  for (const key of Object.keys(input).sort()) {
    if (!allowed.includes(key)) problem(fields, key.slice(0, 64), 'unknown-field');
  }
  return fields.length > 0 ? fields : input;
}
