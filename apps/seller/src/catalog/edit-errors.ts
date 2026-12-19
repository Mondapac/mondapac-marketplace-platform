import type { ApiFailure } from '../api/client.ts';
import { categoryIssuesOf, isCategoryIssue, type CategoryIssues } from './category-issues.ts';

/** What the freeze refused about one tag of the product, or about the whole list (`index` null). */
export interface TopicIssue {
  /** The place of the tag in the draft's `topicIds`; null for the whole list. */
  readonly index: number | null;
  readonly code: 'unknown' | 'archived' | 'duplicate' | 'too-many';
}

export interface EditProblem {
  /** Full message key. */
  readonly key: string;
  readonly values?: Record<string, string | number>;
  /** `path: code` lines of the draft or text the API refused, shown as plain text. */
  readonly details: readonly string[];
  /** The refusals about the product's tags, told by the field and the banner in words. */
  readonly topicIssues?: readonly TopicIssue[];
  /** The refusals about the product's categories, told by the category field. */
  readonly categoryIssues?: CategoryIssues;
  /** The refusals of the Food facts card (`food-facts.*`), told in words by that card. */
  readonly foodIssues?: readonly { readonly path: string; readonly code: string }[];
  /** The screen is stale: the seller should read the product again. */
  readonly reload: boolean;
}

/** A refusal the Food facts card tells in words (DA1 part 4: FreezeRevision `food-facts.*`). */
const isFoodIssue = (item: { readonly code: string }) => item.code.startsWith('food-facts.');

const BY_CODE: Readonly<Record<string, string>> = {
  'claim-text.refused': 'claim-text',
  'revision.not-ready': 'not-ready',
  'working-copy.invalid-content': 'invalid-content',
  'working-copy.not-found': 'no-draft',
  'conflict.stale': 'stale',
  'product.not-editable': 'not-editable',
  'product.not-a-draft': 'not-editable',
  'product.not-found': 'not-found',
  'variant.id-taken': 'variant',
  'variant.unknown': 'variant',
  'variant.fixed': 'variant',
  'variant.limit-reached': 'variant',
  'variant.not-found': 'variant',
  'variant.not-proposed': 'variant',
  'variant.none': 'variant',
  'seller.not-eligible': 'not-eligible',
  'access.denied': 'denied',
};

const TOPIC_CODES: ReadonlySet<string> = new Set(['unknown', 'archived', 'duplicate', 'too-many']);

/** The issues at `topicIds` and `topicIds.<n>` as tag problems; other paths are not tag problems. */
export function topicIssuesOf(
  issues: readonly { readonly path: string; readonly code: string }[],
): TopicIssue[] {
  const found: TopicIssue[] = [];
  for (const { path, code } of issues) {
    if (!TOPIC_CODES.has(code)) continue;
    const at = /^topicIds(?:\.(\d{1,3}))?$/.exec(path);
    if (at === null) continue;
    if (at[1] === undefined) {
      if (code === 'too-many') found.push({ index: null, code });
    } else if (code !== 'too-many') {
      found.push({ index: Number(at[1]), code: code as TopicIssue['code'] });
    }
  }
  return found;
}

const RELOAD = new Set(['stale', 'not-editable', 'not-found', 'no-draft']);

export function editProblemOf(failure: ApiFailure): EditProblem {
  const topicIssues = topicIssuesOf(failure.details?.issues ?? []);
  // A tag refusal is told in words (by the tag field and the banner), not as a raw line.
  const lines = [
    ...(failure.details?.fields ?? []),
    ...(failure.details?.issues ?? []).filter(
      (item) =>
        !(item.path.startsWith('topicIds') && topicIssuesOf([item]).length > 0) &&
        !isCategoryIssue(item) &&
        !isFoodIssue(item),
    ),
  ].map((item) => `${item.path}: ${item.code}`);
  const foodIssues = (failure.details?.issues ?? []).filter(isFoodIssue);
  const categoryIssues = categoryIssuesOf(failure.details?.issues ?? []);
  const hasCategoryIssues =
    categoryIssues.list !== undefined || Object.keys(categoryIssues.items).length > 0;
  const pending = (failure.details?.issues ?? []).some(
    (item) => item.code === 'attribute.suggestion-pending',
  );
  const named =
    pending && failure.code === 'revision.not-ready' ? 'suggestion-pending' : BY_CODE[failure.code];
  const name =
    named ??
    (failure.code === 'request.throttled'
      ? 'throttled'
      : failure.code === 'validation.failed'
        ? 'invalid'
        : failure.code === 'request.csrf'
          ? 'csrf'
          : failure.status === 503 || failure.status === 0
            ? 'unavailable'
            : 'unknown');
  const values: Record<string, string | number> = {};
  if (failure.details?.max !== undefined) values['max'] = failure.details.max;
  if (failure.details?.retryAfterSeconds !== undefined) {
    values['seconds'] = failure.details.retryAfterSeconds;
  }
  return {
    key: `catalog.edit.error.${name}`,
    ...(Object.keys(values).length > 0 ? { values } : {}),
    details: lines,
    ...(topicIssues.length > 0 ? { topicIssues } : {}),
    ...(hasCategoryIssues ? { categoryIssues } : {}),
    ...(foodIssues.length > 0 ? { foodIssues } : {}),
    reload: RELOAD.has(name),
  };
}
