import 'server-only';
import type { ApiRead } from '../storefront/api.ts';
import { readOnce } from '../storefront/category-tree.ts';
import { DEFAULT_LOOK, lookOf, type Look } from './appearance.ts';

/**
 * The look of this Market (Appearance tab), read once per request. With the API off, or a failed or
 * malformed read, the site keeps today's look (a failed read is logged by `apiGet`).
 */
export async function loadLook(
  read: (path: string) => Promise<ApiRead<unknown>> = readOnce,
): Promise<Look> {
  const answer = await read('storefront/appearance');
  return answer.kind === 'ok' ? lookOf(answer.body) : DEFAULT_LOOK;
}
