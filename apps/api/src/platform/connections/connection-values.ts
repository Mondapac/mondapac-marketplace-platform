import { inspect } from 'node:util';
import type { PlainConnectionValues } from './connection-service';

const REDACTED = '[connection values]';

/**
 * The values of one service on their way to its adapter. Only `get` gives a value: printing, logging,
 * spreading or serialising the object gives a fixed text, so a key does not reach a log, an audit row,
 * an event, a job or an answer by mistake.
 */
export class ConnectionValues {
  readonly #values: ReadonlyMap<string, string>;

  constructor(values: PlainConnectionValues) {
    this.#values = new Map(Object.entries(values));
  }

  /** The value of a field the service declares; throws for any other name. */
  get(field: string): string {
    const value = this.#values.get(field);
    if (value === undefined) throw new Error('This connection has no such field');
    return value;
  }

  /** Whether there is a value for the field; only the server's own set may lack one. */
  has(field: string): boolean {
    return this.#values.has(field);
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }
}
