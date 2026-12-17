import { HttpException } from '@nestjs/common';
import type { BoughtTogetherRequest, ShelfRequest } from '../domain/shelf-query';

const WHOLE_NUMBER = /^[0-9]{1,6}$/u;

export const fail = (status: number, code: string, details?: object): HttpException =>
  new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);

/**
 * The query string of a shelf route as a shelf request: only the `allowed` names are read; an
 * unknown name, a repeated or non-text value and a `limit` that is not a whole number are
 * `validation.failed` (400) with the field paths (never the values).
 */
export function shelfRequestOf(
  query: Record<string, unknown>,
  allowed: readonly ('category' | 'limit' | 'page')[],
): ShelfRequest {
  const { category, limit, page } = readQuery(query, allowed);
  return { category, limit, ...(page === undefined ? {} : { page }) };
}

/** The query string of the bought-together route: `offer` and `limit`, nothing else. */
export function boughtTogetherRequestOf(query: Record<string, unknown>): BoughtTogetherRequest {
  const { offer, limit } = readQuery(query, ['offer', 'limit']);
  return { offer, limit };
}

function readQuery(
  query: Record<string, unknown>,
  allowed: readonly ('category' | 'offer' | 'limit' | 'page')[],
): {
  category: string | undefined;
  offer: string | undefined;
  limit: number | undefined;
  page: number | undefined;
} {
  const fields = Object.keys(query)
    .filter((key) => !(allowed as readonly string[]).includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      code: 'unknown-field',
    }));
  const text = (name: 'category' | 'offer' | 'limit' | 'page'): string | undefined => {
    const value = query[name];
    if (value === undefined || !allowed.includes(name)) return undefined;
    if (typeof value !== 'string') {
      fields.push({ path: name, code: 'type' });
      return undefined;
    }
    return value;
  };
  const category = text('category');
  const offer = text('offer');
  const limitText = text('limit');
  let limit: number | undefined;
  if (limitText !== undefined) {
    if (WHOLE_NUMBER.test(limitText)) limit = Number(limitText);
    else fields.push({ path: 'limit', code: 'range' });
  }
  const pageText = text('page');
  let page: number | undefined;
  if (pageText !== undefined) {
    if (WHOLE_NUMBER.test(pageText)) page = Number(pageText);
    else fields.push({ path: 'page', code: 'range' });
  }
  if (fields.length > 0) throw fail(400, 'validation.failed', { fields });
  return { category, offer, limit, page };
}
