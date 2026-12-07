import { parsePlainText } from '@mondapac/shared-kernel';
import type { FieldProblem, Validated } from './rules';

// A shop's saved reply texts (reviews v2 phase 7, design section 4.5): a few ready answers the
// shop writes once and picks from when it replies to a review. A text is only a starting point:
// the shop sends it through the normal reply use case, which runs every check again.

/** How many saved texts one shop keeps. A constant for now (FE-20261207-reviews-reply-template-limit-setting). */
export const REPLY_TEMPLATE_MAX_PER_SELLER = 20;
export const REPLY_TEMPLATE_NAME_MAX = 60;

const lengthOf = (text: string): number => Array.from(text).length;

export interface ReplyTemplateInput {
  readonly name: string;
  readonly body: string;
}

/** A saved text as the shop sends it: a short name and the text, plain, within the reply length. */
export function validateReplyTemplateInput(
  input: unknown,
  limits: { readonly bodyMaxLength: number },
): Validated<ReplyTemplateInput> {
  const source =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const problems: FieldProblem[] = [];
  let name = '';
  let body = '';
  if (typeof source.name !== 'string') problems.push({ path: 'name', code: 'type' });
  else {
    name = source.name.trim();
    if (name === '') problems.push({ path: 'name', code: 'required' });
    else if (!parsePlainText(name).ok) problems.push({ path: 'name', code: 'invisible-character' });
    else if (lengthOf(name) > REPLY_TEMPLATE_NAME_MAX)
      problems.push({ path: 'name', code: 'length' });
  }
  if (typeof source.body !== 'string') problems.push({ path: 'body', code: 'type' });
  else {
    body = source.body.trim();
    if (body === '') problems.push({ path: 'body', code: 'required' });
    else if (!parsePlainText(body).ok) problems.push({ path: 'body', code: 'invisible-character' });
    else if (lengthOf(body) > limits.bodyMaxLength) problems.push({ path: 'body', code: 'length' });
  }
  return problems.length > 0 ? { ok: false, error: problems } : { ok: true, value: { name, body } };
}
